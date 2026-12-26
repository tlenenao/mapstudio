import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { beforeEach, expect, test } from 'vitest';
import { createFiles } from './files/store.ts';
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
  const none = { definitions: 0, styles: 0, assets: 0, files: 0, models: 0 };
  const countOf = async (from: string) =>
    (await jade('GET', `/api/transfer?from=${encodeURIComponent(from)}`)).body;
  /** As the screen does: counted first. */
  const ask = async (from = 'amber', to = 'basil') => {
    const counted = await countOf(from);
    return jade('POST', '/api/transfer', { from, to, counts: counted.error ? none : counted });
  };

  const addAsset = async (owner: string, sha256: string) => {
    const id = randomUUID();
    await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
      values (${id}::uuid, ${owner}, 'image/png', 1, 1, 'x', ${sha256}, now())`.execute(database);
    return id;
  };
  const addFile = async (owner: string, definition: string | null, days = 1, job: string | null = null) => {
    const id = randomUUID();
    await sql`insert into files (id, owner, definition_id, job_id, output, type, size, sha256, created_at, expires_at)
      values (${id}::uuid, ${owner}, ${definition}::uuid, ${job}::uuid, 'pdf', 'application/pdf', 1, 'x', now(),
        ${new Date(service.clock.now + days * 86_400_000)}::timestamptz)`.execute(database);
    return id;
  };
  const addStyle = (owner: string, id: string, version = 1) =>
    sql`insert into map_styles values (${id}, ${version}, ${owner}, 'layer', '{}', '{}', false, now())`.execute(
      database,
    );
  /** Until so many requests wait for a lock. */
  const waiting = (count: number) =>
    expect
      .poll(async () => {
        const { rows } = await sql<{ n: number }>`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`.execute(database);
        return rows[0]?.n;
      })
      .toBe(count);
  beforeEach(async () => {
    await sql`truncate definitions, models, assets, files, map_styles, jobs, job_grants, notifications, audit, people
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
    const model = { definition: idOf(first), revision: 1, name: 'Fiche', description: '', asks: [] };
    const { id } = (await amber('POST', '/api/models', model)).body;
    const other = await open(basil, titled('À basil'));
    const counts = { definitions: 12, styles: 3, assets: 1, files: 1, models: 1 };
    expect(await countOf('amber')).toEqual(counts);
    expect(await ask()).toMatchObject({ status: 200, body: counts });
    expect(await countOf('amber')).toEqual(none);
    expect(await countOf('basil')).toEqual({ ...counts, definitions: 13 });
    expect((await amber('GET', first)).status).toBe(404);
    expect((await basil('GET', first)).body).toMatchObject({ owner: 'basil', access: 'own' });
    expect((await basil('GET', other)).status).toBe(200);
    expect((await basil('GET', `/api/models/${id}`)).body).toMatchObject({ owner: 'basil', canEdit: true });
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
    const names = [{}, { from: 'amber' }, { from: 'amber', to: '' }, { from: 'amber', to: 'a\u0000' }];
    for (const body of [...names.map((some) => ({ ...some, counts: none })), { from: 'amber', to: 'basil' }])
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
      expect(await call('POST', '/api/transfer', { from: 'amber', to: 'dana', counts: none })).toMatchObject({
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
    const { status } = await broken.as('jade')('POST', '/api/transfer', {
      ...{ from: 'amber', to: 'basil', counts: await countOf('amber') },
    });
    expect(status).toBeGreaterThanOrEqual(500);
    expect((await amber('GET', url)).body).toMatchObject({ owner: 'amber' });
    expect(await countOf('amber')).toEqual({ ...none, definitions: 1, assets: 1 });
    expect(await countOf('basil')).toEqual(none);
    expect(await database.selectFrom('audit').selectAll().execute()).toEqual([]);
  });

  test('is refused when what was announced has changed, and nothing moves', async () => {
    const url = await open(amber);
    const add: [string, () => Promise<unknown>][] = [
      ['definitions', () => open(amber)],
      ['styles', () => addStyle('amber', 'a')],
      ['assets', () => addAsset('amber', 'one')],
      ['files', () => addFile('amber', idOf(url))],
    ];
    const send = (counts: object) => jade('POST', '/api/transfer', { from: 'amber', to: 'basil', counts });
    for (const [kind, more] of add) {
      const told = await countOf('amber');
      await more();
      expect(await send(told)).toMatchObject({ status: 409, body: { error: 'conflict' } });
      expect(await countOf('amber')).toEqual({ ...told, [kind]: told[kind] + 1 });
    }
    // Fewer than announced is another thing too.
    const now = await countOf('amber');
    expect((await send({ ...now, assets: 2 })).status).toBe(409);
    expect(await countOf('basil')).toEqual(none);
    expect(await database.selectFrom('audit').selectAll().execute()).toEqual([]);
    expect(await send(now)).toMatchObject({ status: 200, body: now });
  });

  test('with nothing to give, tells nobody', async () => {
    expect(await ask()).toMatchObject({ status: 200, body: none });
    expect(await database.selectFrom('notifications').selectAll().execute()).toEqual([]);
  });

  test('does not count the pages of an atlas in the making', async () => {
    const url = await open(amber);
    const job = randomUUID();
    await addFile('amber', idOf(url), 1, job);
    const atlas = await addFile('amber', idOf(url), 1, job);
    await sql`insert into exports (id, definition_id, output, author, revision, sha256, created_at, file_id)
      values (${randomUUID()}::uuid, ${idOf(url)}::uuid, 'pdf', 'amber', 1, 'x', now(), ${atlas}::uuid)`.execute(
      database,
    );
    expect(await countOf('amber')).toEqual({ ...none, definitions: 1, files: 1 });
    expect((await ask()).body).toMatchObject({ files: 1 });
  });

  test('leaves who gives at work on the pages of other people', async () => {
    const [own, other] = [await open(amber), await open(basil)];
    expect(own).not.toBe(other);
    await sql`update edit_locks set holder = 'amber'`.execute(database);
    expect((await ask()).status).toBe(200);
    expect(await database.selectFrom('edit_locks').select('definition_id').execute()).toEqual([
      { definition_id: idOf(other) },
    ]);
  });

  test('waits for a change on its way, which ends', async () => {
    const url = await open(amber);
    await amber('PUT', `${url}/lock`, {});
    const counts = await countOf('amber');
    let answer: ReturnType<typeof ask> | undefined;
    // As a change does: the row of the infographic, then the lock of its tab.
    await database.transaction().execute(async (trx) => {
      await trx.selectFrom('definitions').select('id').where('id', '=', idOf(url)).forUpdate().execute();
      answer = jade('POST', '/api/transfer', { from: 'amber', to: 'basil', counts });
      await waiting(1);
      await trx.updateTable('edit_locks').set({ expires_at: new Date() }).execute();
    });
    expect((await answer)?.status).toBe(200);
    expect(await database.selectFrom('edit_locks').selectAll().execute()).toEqual([]);
  });

  test('a file that ends meanwhile goes with its infographic', async () => {
    const id = idOf(await open(amber));
    const files = createFiles({
      database,
      now: () => new Date(service.clock.now),
      newId: () => randomUUID(),
    });
    const made = files.open({
      ...{ owner: 'amber', output: 'pdf', type: 'application/pdf', definition: id, edition: null, job: null },
      expiresAt: null,
    });
    let kept: Promise<unknown> | undefined;
    await made.add(Buffer.from('%PDF'));
    await database.transaction().execute(async (trx) => {
      // As a transfer does, which is not over yet when the file is.
      await trx.selectFrom('definitions').select('id').where('id', '=', id).forUpdate().execute();
      kept = database.transaction().execute((other) => made.finish(other));
      await waiting(1);
      await trx.updateTable('definitions').set({ owner: 'basil' }).where('id', '=', id).execute();
    });
    await kept;
    expect(await files.find(made.id)).toMatchObject({ owner: 'basil' });
  });

  test('two at once, one each way, both end', async () => {
    await open(amber);
    await open(basil);
    const answers = await Promise.all([ask(), ask('basil', 'amber')]);
    // Refused if it meets what the other one has just given: it was not announced. Neither waits for the other.
    for (const { status } of answers) expect([200, 409]).toContain(status);
    expect(answers.map(({ status }) => status)).toContain(200);
    const [one, two] = [await countOf('amber'), await countOf('basil')];
    expect(one.definitions + two.definitions).toBe(2);
  });
});
