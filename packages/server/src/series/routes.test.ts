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
        ...{ id, title: 'Vélos', createdAt: '2026-01-15T10:00:00.000Z' },
        items: [
          {
            ...{ n: 1, name: 'Amber', state: 'ready', definition, failure: null, problems: [] },
            hasThumbnail: true,
          },
          {
            ...{ n: 2, name: 'Basil', state: 'failed', definition: null, failure: 'no-data', problems: [] },
            hasThumbnail: false,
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
    expect(headers['set-cookie']).toContain(`mapstudio-job-${body.id}=`);
    const { rows } = await pool.query('select author, total, plan from jobs');
    expect(rows).toEqual([
      {
        ...{ author: 'amber', total: 1 },
        plan: {
          ...{ kind: 'series', definition: source, revision: 1, level: 'zone', codes: ['Z02'] },
          retry: { series: id, n: 2 },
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
  test('asking for a series: three a day, and never in the name of another one', async () => {
    const definition = idOf(await open(amber));
    const ask = (changes = {}) => amber('POST', '/api/jobs', { ...seriesOf(definition), ...changes });
    const { id } = await made('basil');
    expect(await ask({ retry: { series: id, n: 1 } })).toMatchObject({ status: 400 });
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
