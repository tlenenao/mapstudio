import { randomUUID } from 'node:crypto';
import { newMapBlock } from '@mapstudio/core';
import { afterEach, expect, test, vi } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakeGrants, seriesOf } from '../testing/jobs.ts';
import { type Call, config, open, retitle, startService, titled } from '../testing/service.ts';
import type { JobRun } from './worker.ts';

const MINUTE = 60_000;

describeWithDatabase('the routes of the long jobs', () => {
  const context = useDatabase();
  const { pool, database } = context.open();
  const grants = fakeGrants();
  const never = () => new Promise<object>(() => {});
  const jobKinds = { series: never, atlas: never };
  const service = startService(database, { grants, jobKinds });
  const [amber, basil] = [service.as('amber'), service.as('basil')];
  const planOf = async (call: Call) => seriesOf((await open(call)).split('/').at(-1) as string);
  const ask = async (call: Call) => (await call('POST', '/api/jobs', await planOf(call))).body.id as string;
  const authorise = (id: string) =>
    pool.query("update jobs set state = 'queued', started_at = $2 where id = $1", [
      id,
      new Date(service.clock.now),
    ]);
  afterEach(() => pool.query('delete from jobs'));

  test('a job is prepared, and tells where to authorise it', async () => {
    const answer = await amber('POST', '/api/jobs', await planOf(amber));
    const { id } = answer.body;
    expect([answer.status, answer.body]).toEqual([201, { id, authorize: `/api/jobs/${id}/authorize` }]);
    expect(answer.headers['set-cookie']).toBe(
      `mapstudio-job-${id}=cookie; Path=/api/jobs; Max-Age=600; Secure; HttpOnly; SameSite=Lax`,
    );
    const view = {
      ...{ id, kind: 'series', state: 'prepared', title: 'Un', done: 0, total: 20, step: null },
      ...{ failure: null, createdAt: '2026-01-15T10:00:00.000Z', endedAt: null, result: null, series: null },
    };
    expect((await amber('GET', `/api/jobs/${id}`)).body).toEqual(view);
    expect((await amber('GET', '/api/jobs?active')).body).toEqual({ items: [view] });
    expect((await basil('GET', '/api/jobs')).body).toEqual({ items: [] });
  });
  test('of two requests at the same moment, one is refused', async () => {
    const plan = await planOf(amber);
    const answers = await Promise.all([1, 2].map(() => amber('POST', '/api/jobs', plan)));
    expect(answers.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    expect(answers.find(({ status }) => status === 409)?.body).toEqual({ error: 'job-running' });
    expect((await basil('POST', '/api/jobs', await planOf(basil))).status).toBe(201);
  });
  test('the job of someone else does not exist, even for an administrator', async () => {
    const id = await ask(amber);
    service.portal.groups.ada = [config.adminGroupId as string];
    for (const call of [basil, service.as('ada')])
      for (const method of ['GET', 'DELETE'] as const)
        expect(await call(method, `/api/jobs/${id}`)).toMatchObject({
          ...{ status: 404, body: { error: 'not-found' } },
        });
    expect((await amber('GET', `/api/jobs/${id}`)).body.state).toBe('prepared');
    expect((await amber('GET', '/api/jobs/1')).status).toBe(404);
  });
  test('only for an infographic that the person reaches, at a revision that exists', async () => {
    const plan = await planOf(amber);
    expect((await basil('POST', '/api/jobs', plan)).body).toEqual({ error: 'not-found' });
    expect((await amber('POST', '/api/jobs', { ...plan, revision: 2 })).body).toEqual({ error: 'invalid' });
    expect((await amber('POST', '/api/jobs', { ...plan, kind: 'other' })).body).toEqual({ error: 'invalid' });
    const print = { ...plan, kind: 'export', output: 'pdf', prints: [], codes: undefined, level: undefined };
    expect((await amber('POST', '/api/jobs', print)).body).toEqual({ error: 'unsupported' });
  });
  test('refuses a token in a plan, and never writes it', async () => {
    const plan = await planOf(amber);
    const prints = [{ block: 'map-1', template: '{"layers":[{"token":"hidden-value"}]}' }];
    expect(
      (
        await amber('POST', '/api/jobs', {
          ...plan,
          kind: 'export',
          output: 'pdf',
          codes: undefined,
          level: undefined,
          prints,
        })
      ).body,
    ).toEqual({ error: 'invalid' });
    expect((await pool.query('select 1 from jobs')).rows).toEqual([]);
    expect(service.log()).not.toContain('hidden-value');
  });
  test('takes four long templates, more than any other request', async () => {
    const template = JSON.stringify({ a: '"'.repeat(490_000) });
    const prints = [1, 2, 3, 4].map((i) => ({ block: `map-${i}`, template }));
    const { definition } = await planOf(amber);
    const plan = { kind: 'export', definition, revision: 1, output: 'pdf', prints };
    // Read whole and accepted: only its kind is not made here.
    expect((await amber('POST', '/api/jobs', plan)).body).toEqual({ error: 'unsupported' });
  });
  test('an atlas is asked for with each map of its page, and no other', async () => {
    const definition = titled('Carte');
    const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
    definition.pages[0]?.blocks.push(newMapBlock('map', placement, null));
    const made = await amber('POST', '/api/definitions', { definition, layout: null });
    const plan = {
      ...{
        kind: 'atlas',
        definition: made.body.id,
        revision: 1,
        level: 'zone',
        codes: ['Z1'],
        order: 'name',
      },
    };
    const printOf = (block: string) => ({
      ...{ block, template: '{"operationalLayers":[]}', seen: { layers: [], attributions: [], home: null } },
    });
    for (const prints of [undefined, [printOf('other')], [printOf('map'), printOf('other')]])
      expect((await amber('POST', '/api/jobs', { ...plan, prints })).body).toEqual({ error: 'invalid' });
    // Refused at once, not after a hundred pages.
    for (const prints of [undefined, [printOf('map')]])
      expect((await amber('POST', '/api/jobs', { ...plan, prints, pdf: 'pdf-accessible' })).body).toEqual({
        error: 'invalid',
      });
    const empty = { ...printOf('map'), template: '{}' };
    expect((await amber('POST', '/api/jobs', { ...plan, prints: [empty] })).status).toBe(422);
    expect((await amber('POST', '/api/jobs', { ...plan, prints: [printOf('map')] })).status).toBe(201);
  });
  test('not authorised in ten minutes, it is over and another one can start', async () => {
    const id = await ask(amber);
    service.clock.now += 10 * MINUTE;
    expect((await amber('POST', '/api/jobs', await planOf(amber))).status).toBe(409);
    service.clock.now += 1000;
    expect((await amber('POST', '/api/jobs', await planOf(amber))).status).toBe(201);
    expect((await amber('GET', `/api/jobs/${id}`)).body).toMatchObject({
      ...{ state: 'failed', failure: 'expired' },
    });
    expect(grants.destroyed).toContain(id);
  });
  test('cancelling works before and after the authorisation, and twice', async () => {
    for (const authorised of [false, true]) {
      const id = await ask(amber);
      if (authorised) await authorise(id);
      for (const _ of [1, 2]) expect((await amber('DELETE', `/api/jobs/${id}`)).status).toBe(204);
      expect((await amber('GET', `/api/jobs/${id}`)).body.state).toBe('cancelled');
      expect(grants.destroyed.filter((job) => job === id)).toHaveLength(1);
    }
    expect((await amber('GET', '/api/jobs?active')).body.items).toEqual([]);
    expect((await amber('GET', '/api/jobs')).body.items).toHaveLength(2);
  });
  test('the state and the token change together, or not at all', async () => {
    const id = await ask(amber);
    vi.spyOn(grants, 'destroy').mockRejectedValueOnce(new Error('cut'));
    expect((await amber('DELETE', `/api/jobs/${id}`)).status).toBe(503);
    expect((await amber('GET', `/api/jobs/${id}`)).body.state).toBe('prepared');
  });
  test('the title is that of the request, whatever happens to the infographic', async () => {
    const address = await open(amber, titled('Avant'));
    const plan = seriesOf(address.split('/').at(-1) as string);
    const tab = randomUUID();
    const { id } = (await amber('POST', '/api/jobs', plan)).body;
    await amber('PUT', `${address}/lock`, { takeOver: true }, { 'x-tab': tab });
    expect((await amber('PATCH', address, retitle('Après', 1), { 'x-tab': tab })).status).toBe(200);
    expect((await amber('GET', `/api/jobs/${id}`)).body.title).toBe('Avant');
  });
  test('without a key, the feature is off and says so', async () => {
    const off = startService(database, { jobKinds }).as('amber');
    expect((await off('GET', '/api/settings')).body.jobs).toBe(false);
    expect((await amber('GET', '/api/settings')).body.jobs).toBe(true);
    const id = randomUUID();
    for (const [method, url] of [
      ['POST', '/api/jobs'],
      ['GET', '/api/jobs?active'],
      ['GET', `/api/jobs/${id}`],
      ['DELETE', `/api/jobs/${id}`],
    ] as const)
      expect(await off(method, url), url).toMatchObject({ status: 501, body: { error: 'jobs-off' } });
  });
  test('the worker starts with the service, and leaves nothing running when it closes', async () => {
    const id = await ask(amber);
    await authorise(id);
    const runs: JobRun[] = [];
    const series = (run: JobRun) => new Promise<object>(() => runs.push(run));
    const { app } = startService(database, { grants, jobKinds: { series } });
    await app.listen({ host: '127.0.0.1', port: 0 });
    await vi.waitFor(() => expect(runs).toHaveLength(1), { timeout: 5000 });
    const start = performance.now();
    await app.close();
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(runs[0]?.signal.aborted).toBe(true);
    expect((await amber('GET', `/api/jobs/${id}`)).body.state).toBe('queued');
  });
});
