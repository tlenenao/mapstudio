import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { beforeEach, expect, test } from 'vitest';
import { addEdition } from './testing/bin.ts';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { jobsFor } from './testing/jobs.ts';
import { config, open, startService, titled, withImages } from './testing/service.ts';
import { LEFT, TRANSFERRED } from './transfer.ts';

const idOf = (url: string) => url.split('/').at(-1) as string;

describeWithDatabase('the transfer of contents', () => {
  const { database } = useDatabase().open();
  const service = startService(database);
  const groups = [config.adminGroupId as string];
  service.portal.groups.jade = groups;
  service.portal.groups.dana = [config.dataGroupId as string];
  const [amber, basil, jade] = [service.as('amber'), service.as('basil'), service.as('jade')];
  const ask = (from = 'amber', to = 'basil') => jade('POST', '/api/transfer', { from, to });
  const countOf = async (from: string) =>
    (await jade('GET', `/api/transfer?from=${encodeURIComponent(from)}`)).body;
  const none = { definitions: 0, styles: 0, assets: 0, files: 0 };

  const addAsset = async (owner: string, sha256: string) => {
    const id = randomUUID();
    await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
      values (${id}::uuid, ${owner}, 'image/png', 1, 1, 'x', ${sha256}, now())`.execute(database);
    return id;
  };
  const addFile = async (owner: string, definition: string | null, days = 1) => {
    const id = randomUUID();
    await sql`insert into files (id, owner, definition_id, output, type, size, sha256, created_at, expires_at)
      values (${id}::uuid, ${owner}, ${definition}::uuid, 'pdf', 'application/pdf', 1, 'x', now(),
        ${new Date(service.clock.now + days * 86_400_000)}::timestamptz)`.execute(database);
    return id;
  };
  const addStyle = (owner: string, id: string, version = 1) =>
    sql`insert into map_styles values (${id}, ${version}, ${owner}, 'layer', '{}', '{}', false, now())`.execute(
      database,
    );
  beforeEach(async () => {
    await sql`truncate definitions, assets, files, map_styles, jobs, job_grants, notifications, audit, people
      cascade`.execute(database);
    for (const call of [amber, basil, jade]) await call('GET', '/api/settings');
  });

  test('knows every table where a row belongs to someone', async () => {
    const { rows } = await sql<{ name: string }>`select table_name as name from information_schema.columns
      where table_schema = 'public' and column_name = 'owner'`.execute(database);
    expect(rows.map(({ name }) => name).sort()).toEqual([...TRANSFERRED, ...LEFT].sort());
  });
  test('gives all of it, the bin too, counted before and after', async () => {
    const urls: string[] = [];
    for (let i = 0; i < 12; i++) urls.push(await open(amber, titled(`Fiche ${i}`)));
    const [first, binned] = [urls[0] as string, urls[1] as string];
    for (const url of urls.slice(1, 3)) await amber('DELETE', url);
    await amber('POST', `${first}/versions`, { name: 'V' });
    for (const id of ['a', 'b', 'c']) await addStyle('amber', id);
    await addStyle('amber', 'a', 2);
    await addAsset('amber', 'one');
    await addFile('amber', idOf(first));
    await addFile('amber', idOf(first), -1);
    const other = await open(basil, titled('À basil'));
    const counts = { definitions: 12, styles: 3, assets: 1, files: 1 };
    expect(await countOf('amber')).toEqual(counts);
    expect(await ask()).toMatchObject({ status: 200, body: counts });
    expect(await countOf('amber')).toEqual(none);
    expect(await countOf('basil')).toEqual({ ...counts, definitions: 13 });
    expect((await amber('GET', first)).status).toBe(404);
    expect((await basil('GET', first)).body).toMatchObject({ owner: 'basil', access: 'own' });
    expect((await basil('GET', other)).status).toBe(200);
    expect((await basil('GET', '/api/bin')).body.items).toHaveLength(2);
    expect((await basil('POST', `/api/bin/${idOf(binned)}/restore`)).status).toBe(204);
    // Who made it is not rewritten.
    expect((await basil('GET', `${first}/versions`)).body.items).toMatchObject([{ author: 'amber' }]);
    // Nothing keeps the new owner from writing at once.
    expect((await basil('PUT', `${first}/lock`, {})).body).toMatchObject({ holder: 'you' });
  });

  test('tells who receives and who gives, and leaves one line in the audit', async () => {
    await open(amber);
    await ask();
    expect((await basil('GET', '/api/notifications')).body.items).toMatchObject([
      { kind: 'transferred-to-you', target: null, detail: { definitions: 1 }, read: false, result: null },
    ]);
    // Who gives learns it too: what they had is no longer in their library.
    expect((await amber('GET', '/api/notifications')).body.items).toMatchObject([
      { kind: 'transferred-from-you', target: null, detail: { to: 'basil' }, read: false },
    ]);
    expect(await database.selectFrom('audit').selectAll().execute()).toMatchObject([
      { actor: 'jade', action: 'transfer', target: null, detail: { from: 'amber', to: 'basil' } },
    ]);
    // Neither name in the log.
    expect(service.log()).not.toMatch(/"(amber|basil)"/);
  });

  test('breaks no image that both have: page, version and edition', async () => {
    const [theirs, mine] = [await addAsset('amber', 'same'), await addAsset('basil', 'same')];
    const alone = await addAsset('amber', 'alone');
    const definition = withImages('Photos', [theirs, alone]);
    const url = await open(amber, definition);
    await amber('POST', `${url}/versions`, { name: 'V' });
    await addEdition(database, idOf(url), definition);
    const before = (await amber('GET', url)).body.definition;
    expect((await ask()).status).toBe(200);
    expect((await basil('GET', url)).body.definition).toEqual(before);
    for (const id of [theirs, mine, alone]) {
      const { statusCode: status } = await service.app.inject({
        method: 'GET',
        url: `/api/assets/${id}`,
        headers: { 'x-esri-authorization': 'Bearer token-basil' },
      });
      expect([id, status]).toEqual([id, 200]);
    }
    // There and back: still nothing lost.
    await addAsset('amber', 'same');
    expect((await ask('basil', 'amber')).body).toMatchObject({ assets: 3 });
    expect(await countOf('amber')).toMatchObject({ assets: 4 });
  });

  test('ends the job in progress, and its token goes with it', async () => {
    const { queued } = jobsFor(database, () => new Date(service.clock.now));
    const id = await queued('amber');
    await sql`insert into job_grants (job_id, cookie_hash, expires_at) values (${id}::uuid, 'x', now())`.execute(
      database,
    );
    await ask();
    const job = await database.selectFrom('jobs').selectAll().executeTakeFirstOrThrow();
    expect(job).toMatchObject({ author: 'amber', state: 'cancelled' });
    expect(await database.selectFrom('job_grants').selectAll().execute()).toEqual([]);
  });

  test('refuses who never opened MapStudio, and a transfer to oneself', async () => {
    const url = await open(amber);
    const refused = (path: string) => ({ status: 400, body: { error: 'invalid', path } });
    expect(await ask('amber', 'nobody')).toMatchObject(refused('/to'));
    // As the service itself: another case is another person.
    expect(await ask('amber', 'Basil')).toMatchObject(refused('/to'));
    expect(await ask('nobody', 'basil')).toMatchObject(refused('/from'));
    expect(await ask('amber', 'amber')).toMatchObject(refused('/to'));
    expect(await jade('GET', '/api/transfer?from=nobody')).toMatchObject(refused('/from'));
    for (const body of [{}, { from: 'amber' }, { from: 'amber', to: '' }, { from: 'amber', to: 'a\u0000' }])
      expect((await jade('POST', '/api/transfer', body)).status).toBe(400);
    expect((await amber('GET', url)).status).toBe(200);
    // Having opened it is enough.
    await service.as('nobody')('GET', '/api/settings');
    expect((await ask('amber', 'nobody')).status).toBe(200);
  });

  test('is closed to everyone else', async () => {
    const url = await open(amber);
    for (const call of [amber, service.as('dana')]) {
      expect(await call('GET', '/api/transfer?from=amber')).toMatchObject({ status: 403 });
      expect(await call('POST', '/api/transfer', { from: 'amber', to: 'dana' })).toMatchObject({
        ...{ status: 403, body: { error: 'forbidden' } },
      });
    }
    expect((await amber('GET', url)).status).toBe(200);
  });

  test('that fails midway has changed nothing', async () => {
    const url = await open(amber);
    await addAsset('amber', 'one');
    // The last step: the notice has no identifier.
    const broken = startService(database, { newId: () => 'x' });
    broken.portal.groups.jade = groups;
    const { status } = await broken.as('jade')('POST', '/api/transfer', { from: 'amber', to: 'basil' });
    expect(status).toBeGreaterThanOrEqual(500);
    expect((await amber('GET', url)).body).toMatchObject({ owner: 'amber' });
    expect(await countOf('amber')).toEqual({ ...none, definitions: 1, assets: 1 });
    expect(await countOf('basil')).toEqual(none);
    expect(await database.selectFrom('audit').selectAll().execute()).toEqual([]);
  });

  test('two at once, one each way, both end', async () => {
    await open(amber);
    await open(basil);
    const answers = await Promise.all([ask(), ask('basil', 'amber')]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const [one, two] = [await countOf('amber'), await countOf('basil')];
    expect(one.definitions + two.definitions).toBe(2);
  });
});
