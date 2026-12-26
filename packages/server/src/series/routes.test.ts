import { randomUUID } from 'node:crypto';
import { newMapBlock, seriesSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakeGrants, seriesOf } from '../testing/jobs.ts';
import { open, startService, titled } from '../testing/service.ts';

describeWithDatabase('the routes of a series', () => {
  const { pool, database } = useDatabase().open();
  const never = () => new Promise<object>(() => {});
  const service = startService(database, { grants: fakeGrants(), jobKinds: { series: never } });
  const [amber, basil] = [service.as('amber'), service.as('basil')];
  afterEach(() => pool.query('truncate jobs, series, definitions cascade'));
  const idOf = (url: string) => url.split('/').at(-1) as string;

  /** Two pages: one made, one that failed. */
  async function made(owner = 'amber', at = new Date(service.clock.now)) {
    const definition = idOf(await open(service.as(owner), titled('Vélos — Amber')));
    const [id, source, job] = [randomUUID(), randomUUID(), randomUUID()];
    await sql`insert into series values (${id}::uuid, ${owner}, 'Vélos', ${source}::uuid, 1, 'zone',
      ${JSON.stringify(titled('Vélos'))}::jsonb, ${at})`.execute(database);
    await sql`insert into series_items (series_id, n, code, name, state, job_id, definition_id, failure, thumbnail)
      values (${id}::uuid, 1, 'Z01', 'Amber', 'ready', ${job}::uuid, ${definition}::uuid, null, 'picture'),
        (${id}::uuid, 2, 'Z02', 'Basil', 'failed', ${job}::uuid, null, 'no-data', null)`.execute(database);
    return { id, source, definition };
  }

  test('the board of a series, for its owner alone', async () => {
    const { id, definition } = await made();
    const { status, body } = await amber('GET', `/api/series/${id}`);
    expect([status, seriesSchema.parse(body)]).toEqual([
      200,
      {
        ...{ id, title: 'Vélos', createdAt: '2026-01-15T10:00:00.000Z', exportsLeft: 30 },
        items: [
          {
            ...{ n: 1, name: 'Amber', state: 'ready', definition, failure: null, problems: [] },
            ...{ hasThumbnail: true, isChanged: false },
          },
          {
            ...{ n: 2, name: 'Basil', state: 'failed', definition: null, failure: 'no-data', problems: [] },
            ...{ hasThumbnail: false, isChanged: false },
          },
        ],
      },
    ]);
    const picture = `/api/series/${id}/items/1/thumbnail`;
    const { headers, payload } = await service.app.inject({
      url: picture,
      headers: { 'x-esri-authorization': 'Bearer token-amber' },
    });
    expect(payload).toBe('picture');
    expect(headers).toMatchObject({
      ...{ 'content-type': 'image/png', 'cache-control': 'no-store' },
      'content-security-policy': "default-src 'none'; sandbox",
    });
    const none = { status: 404, body: { error: 'not-found' } };
    for (const [method, url] of [
      ['GET', `/api/series/${id}`],
      ['GET', picture],
      ['POST', `/api/series/${id}/items/2/retry`],
      ['POST', `/api/series/${id}/retry`],
    ] as const)
      expect(await basil(method, url), url).toMatchObject(none);
    for (const n of ['2', '3', '0', 'x'])
      expect(await amber('GET', `/api/series/${id}/items/${n}/thumbnail`)).toMatchObject(none);
  });
  test('a page made again is a job of one page, that waits for an agreement', async () => {
    const { id, source, definition } = await made();
    const retry = (n: number) => amber('POST', `/api/series/${id}/items/${n}/retry`);
    // Not over an infographic that is there.
    expect(await retry(1)).toMatchObject({ status: 409, body: { error: 'in-use' } });
    expect((await retry(3)).status).toBe(404);
    const { status, body, headers } = await retry(2);
    expect([status, body.authorize]).toEqual([201, `/api/jobs/${body.id}/authorize`]);
    // It leads to the board, which is not its own.
    expect((await amber('GET', `/api/jobs/${body.id}`)).body).toMatchObject({ total: 1, series: id });
    expect(headers['set-cookie']).toContain(`mapstudio-job-${body.id}=`);
    const { rows } = await pool.query('select author, total, plan from jobs');
    expect(rows).toEqual([
      {
        ...{ author: 'amber', total: 1 },
        plan: {
          ...{ kind: 'series', definition: source, revision: 1, level: 'zone', codes: ['Z02'] },
          retry: { series: id },
        },
      },
    ]);
    expect(await retry(2)).toMatchObject({ status: 409, body: { error: 'job-running' } });
    // In the bin, it is no longer on the board, and can be made again.
    await pool.query('delete from jobs');
    await amber('DELETE', `/api/definitions/${definition}`);
    expect((await amber('GET', `/api/series/${id}`)).body.items[0]).toMatchObject({ definition: null });
    expect((await retry(1)).status).toBe(201);
  });
  test('a job that is over leaves the pages that it did not make: said with its reason, and made again together', async () => {
    const { id, definition } = await made();
    const job = randomUUID();
    await sql`insert into series_items (series_id, n, code, name, state, job_id, failure) values
      (${id}::uuid, 3, 'Z03', 'Cobalt', 'waiting', ${job}::uuid, null),
      (${id}::uuid, 4, 'Z04', 'Doré', 'waiting', ${job}::uuid, null),
      (${id}::uuid, 5, 'Z05', 'Émeraude', 'failed', ${job}::uuid, 'too-many-rows')`.execute(database);
    await sql`insert into jobs (id, author, kind, title, state, plan, total, run, beat_at, created_at, started_at)
      values (${job}::uuid, 'amber', 'series', 'Vélos', 'running', '{}', 5, ${job}::uuid, now(), now(), now())`.execute(
      database,
    );
    const items = async () => (await amber('GET', `/api/series/${id}`)).body.items;
    const told = async () => (await items())[2];
    expect(await told()).toMatchObject({ state: 'waiting', failure: null });
    const end = (state: string, failure: string | null) =>
      sql`update jobs set state = ${state}, failure = ${failure}, run = null, beat_at = null, ended_at = now()`.execute(
        database,
      );
    await end('cancelled', null);
    expect(await told()).toMatchObject({ state: 'stopped', failure: null });
    await end('failed', 'session');
    expect(await told()).toMatchObject({ state: 'stopped', failure: 'session' });
    // The infographic of the first page is in the bin: its author put it there.
    await amber('DELETE', `/api/definitions/${definition}`);
    // The last one would fail again in the same way.
    expect((await amber('POST', `/api/series/${id}/retry`)).status).toBe(201);
    const { rows } = await pool.query("select total, plan from jobs where state = 'prepared'");
    expect(rows).toMatchObject([{ total: 3, plan: { codes: ['Z02', 'Z03', 'Z04'], retry: { series: id } } }]);
    await pool.query('delete from jobs; delete from series_items where n between 2 and 4');
    expect(await amber('POST', `/api/series/${id}/retry`)).toMatchObject({
      status: 409,
      body: { error: 'in-use' },
    });
  });
  test('an infographic changed since its series says so', async () => {
    const { id, definition } = await made();
    await pool.query('update definitions set revision = 2 where id = $1', [definition]);
    expect((await amber('GET', `/api/series/${id}`)).body.items[0]).toMatchObject({ isChanged: true });
  });
  test('the exports that are left today are told', async () => {
    const { id, definition } = await made();
    const left = async () => (await amber('GET', `/api/series/${id}`)).body.exportsLeft;
    await sql`insert into quotas values ('amber', 'exports', 2)`.execute(database);
    for (const expected of [2, 1, 0, 0]) {
      expect(await left()).toBe(expected);
      await sql`insert into audit (at, actor, action, target, detail)
        values (${new Date(service.clock.now)}, 'amber', 'export', ${definition}::uuid, '{}')`.execute(
        database,
      );
    }
    await sql`delete from quotas`.execute(database);
  });
  test('what a job tells: its board once it is there, in its notice too', async () => {
    const source = idOf(await open(amber));
    const { id } = (await amber('POST', '/api/jobs', seriesOf(source))).body;
    const jobIs = async () => (await amber('GET', `/api/jobs/${id}`)).body.series;
    expect(await jobIs()).toBeNull();
    await sql`insert into series values (${id}::uuid, 'amber', 'Un', ${source}::uuid, 1, 'zone', '{}'::jsonb,
      now())`.execute(database);
    expect(await jobIs()).toBe(id);
    await sql`insert into notifications (id, person, kind, target, detail, created_at)
      values (${randomUUID()}::uuid, 'amber', 'job-done', ${id}::uuid, '{}', now())`.execute(database);
    const noticed = async () => (await amber('GET', '/api/notifications')).body.items[0].result;
    expect(await noticed()).toEqual({ title: 'Un', file: null, series: id });
    // Given away since: it is no longer the board of this person.
    await pool.query("update series set owner = 'basil'");
    expect(await noticed()).toMatchObject({ series: null });
    await pool.query('delete from notifications');
  });
  test('asking for a series: three a day, and never in the name of another one', async () => {
    const definition = idOf(await open(amber));
    const ask = (changes = {}) => amber('POST', '/api/jobs', { ...seriesOf(definition), ...changes });
    const { id } = await made('basil');
    expect(await ask({ retry: { series: id } })).toMatchObject({ status: 400 });
    for (let i = 0; i < 3; i++) await made('amber', new Date(service.clock.now - i));
    expect(await ask()).toMatchObject({ status: 429, body: { error: 'series-quota' } });
    // A page made again does not count.
    const [{ id: mine }] = (await pool.query("select id from series where owner = 'amber'")).rows;
    expect((await amber('POST', `/api/series/${mine}/items/2/retry`)).status).toBe(201);
    await pool.query("delete from jobs; delete from series where owner = 'amber'");
    expect((await ask()).status).toBe(201);
  });
  test('the maps of the original are judged before the agreement', async () => {
    const page = titled('Vélos');
    const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
    for (const id of ['a', 'b', 'c', 'd', 'e']) page.pages[0]?.blocks.push(newMapBlock(id, placement, null));
    const id = randomUUID();
    await sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at)
      values (${id}::uuid, 'amber', 1, 'Vélos', 'a4-portrait', ${JSON.stringify(page)}::jsonb, now(), now())`.execute(
      database,
    );
    expect((await amber('POST', '/api/jobs', seriesOf(id))).body).toMatchObject({
      ...{ error: 'style-refused', block: 'e', kind: 'too-many-maps' },
    });
  });
  test('a service that takes no job still shows what it made', async () => {
    const { id } = await made();
    const off = startService(database).as('amber');
    expect((await off('GET', `/api/series/${id}`)).status).toBe(200);
    expect((await off('POST', `/api/series/${id}/items/2/retry`)).body).toEqual({ error: 'jobs-off' });
  });
});
