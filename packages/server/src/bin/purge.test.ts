import { randomUUID } from 'node:crypto';
import { type Definition, type JsonPatch, pageOf } from '@mapstudio/core';
import { sql } from 'kysely';
import { beforeEach, expect, test, vi } from 'vitest';
import { createAssets } from '../assets/store.ts';
import { audit } from '../audit.ts';
import type { User } from '../identity.ts';
import { notify } from '../notifications/store.ts';
import { createQuotas } from '../quotas/store.ts';
import { addEdition } from '../testing/bin.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { open, retitle, startService, titled } from '../testing/service.ts';
import { purge, startPurge } from './purge.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-01-15T10:00:00Z');
const idOf = (url: string) => url.split('/').at(-1) as string;
const NOTHING = {
  infographics: 0,
  kept: 0,
  models: 0,
  series: 0,
  files: 0,
  jobs: 0,
  notifications: 0,
  audit: 0,
  exports: 0,
  images: 0,
  marked: 0,
  unmarked: 0,
};

const imageBlock = (asset: string, id = 'image-1') => ({
  ...{
    id,
    type: 'image' as const,
    mode: 'locked' as const,
    alt: null,
    group: null,
    asset,
    tone: 'original' as const,
  },
  placement: { mode: 'grid' as const, slot: 'main' as const, order: 0, span: null },
  crop: { x: 0, y: 0, width: 1, height: 1 },
});
const withImages = (...assets: string[]): Definition => {
  const definition = titled('Un');
  pageOf(definition).blocks = assets.map((asset, i) => imageBlock(asset, `image-${i}`));
  return definition;
};
const change = (baseRevision: number, ...patches: JsonPatch[]) => retitle('', baseRevision, { patches });
const removeImage: JsonPatch = { op: 'remove', path: '/pages/0/blocks/0' };

describeWithDatabase('the purge', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  const { clock } = service;
  const amber = service.as('amber');
  const written: { level: string; line: object; text: string }[] = [];
  const at = (level: string) => (line: object, text: string) => void written.push({ level, line, text });
  const log = { info: at('info'), warn: at('warn'), error: at('error') };
  const now = () => new Date(clock.now);
  const run = () => purge({ database, now, log });
  /** As the service does: once a day. `step`: for a long time, one run every so many days. */
  async function days(count: number, step = 1) {
    const total = { ...NOTHING };
    for (let i = 0; i < count; i += step) {
      clock.now += step * DAY;
      const counted = (await run()) ?? NOTHING;
      for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += counted[key];
    }
    return total;
  }
  let sent = 0;
  const sendImage = (owner: string, bytes: string) =>
    createAssets({ database, now, newId: randomUUID, quotas: createQuotas(database) }).add(
      { username: owner } as User,
      {
        ...{ type: 'image/png', width: 1, height: 1, bytes: Buffer.from(bytes) },
      },
    );
  const newImage = async (owner = 'amber') => (await sendImage(owner, `image ${sent++}`)).id;
  const imageOf = (id: string) =>
    database.selectFrom('assets').select('unused_since').where('id', '=', id).executeTakeFirst();
  const infographics = async () =>
    (await database.selectFrom('definitions').select('id').execute()).map(({ id }) => id);
  const makeDeleted = async (definition?: Definition) => {
    const url = await open(amber, definition);
    await amber('DELETE', url);
    return idOf(url);
  };
  /** Marked for longer than it takes: the next purge deletes it, if nothing holds it back. */
  const doomedImage = async (owner?: string) => {
    const id = await newImage(owner);
    await run();
    await database
      .updateTable('assets')
      .set({ unused_since: new Date(clock.now - 31 * DAY) })
      .where('id', '=', id)
      .execute();
    return id;
  };

  beforeEach(async () => {
    clock.now = START;
    written.length = 0;
    await sql`truncate definitions, series, files, jobs, assets, audit, notifications, purge_clock cascade`.execute(
      database,
    );
  });

  test('keeps an infographic of the bin for 30 days, not one minute less', async () => {
    const id = await makeDeleted();
    clock.now = START + 30 * DAY - HOUR;
    expect(await run()).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
    clock.now = START + 30 * DAY + MINUTE;
    expect(await run()).toEqual({ ...NOTHING, infographics: 1 });
    expect(await infographics()).toEqual([]);
  });
  test('never touches what is not in the bin, however old, nor what came back', async () => {
    const old = idOf(await open(amber));
    const back = await makeDeleted();
    await days(29);
    expect((await amber('POST', `/api/bin/${back}/restore`)).status).toBe(204);
    expect(await days(40)).toEqual(NOTHING);
    expect((await infographics()).sort()).toEqual([old, back].sort());
  });
  test('keeps an infographic that has an edition', async () => {
    const id = await makeDeleted();
    await addEdition(database, id, titled('Un'));
    clock.now = START + 60 * DAY;
    expect(await run()).toEqual({ ...NOTHING, kept: 1 });
    expect(await infographics()).toEqual([id]);
  });
  test('the copies of exports go after their time, or with their infographic; those of an edition stay', async () => {
    const [deleted, frozen] = [await makeDeleted(), await makeDeleted()];
    const edition = await addEdition(database, frozen, titled('Un'));
    const add = (definition: string, edition: string | null, expires: number | null, count = 1) =>
      sql`with added as (
        insert into files (id, owner, definition_id, edition_id, output, type, size, sha256, created_at, expires_at)
        select gen_random_uuid(), 'amber', ${definition}::uuid, ${edition}::uuid, 'pdf', 'application/pdf', 1, 'x',
          ${now()}::timestamptz, ${expires === null ? null : new Date(expires)}::timestamptz
        from generate_series(1, ${count}::int) returning id
      ) insert into file_pieces (file_id, n, bytes) select id, 0, 'a' from added`.execute(database);
    await add(deleted, null, START + 90 * DAY, 12);
    await add(frozen, null, START + DAY, 12);
    await add(frozen, edition, null);
    clock.now = START + DAY - MINUTE;
    expect(await run()).toEqual(NOTHING);
    clock.now = START + DAY + MINUTE;
    expect(await run()).toEqual({ ...NOTHING, files: 12 });
    expect(await days(30)).toMatchObject({ infographics: 1, files: 0 });
    expect(await database.selectFrom('files').select(['definition_id', 'edition_id']).execute()).toEqual([
      { definition_id: frozen, edition_id: edition },
    ]);
    expect(await database.selectFrom('file_pieces').select('n').execute()).toHaveLength(1);
  });
  test('keeps what a table still to come refers to, and goes on with the others', async () => {
    const [first, second] = [await makeDeleted(), await makeDeleted()];
    await sql`create table later (definition_id uuid references definitions on delete restrict)`.execute(
      database,
    );
    await sql`insert into later values (${first})`.execute(database);
    clock.now = START + 31 * DAY;
    const count = await run();
    await sql`drop table later`.execute(database);
    expect(count).toEqual({ ...NOTHING, kept: 1, infographics: 1 });
    expect(await infographics()).toEqual([first]);
    expect(second).not.toBe(first);
  });
  test('more than one batch, and the lines of the audit stay', async () => {
    await sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at, deleted_at)
      select gen_random_uuid(), 'amber', 1, 'Un', 'square', ${JSON.stringify(titled('Un'))}::jsonb, d, d, d
      from generate_series(1, 230), (select ${now()}::timestamptz as d) t`.execute(database);
    await sql`insert into audit (at, actor, action, target, detail)
      select ${now()}::timestamptz, 'amber', 'edition', id, '{}' from definitions`.execute(database);
    clock.now += 31 * DAY;
    expect(await run()).toEqual({ ...NOTHING, infographics: 230 });
    expect(await database.selectFrom('audit').select('id').execute()).toHaveLength(230);
  });
  test('a restoration and a purge at the same moment: what is given back stays', async () => {
    const id = await makeDeleted();
    clock.now += 31 * DAY;
    let running: ReturnType<typeof run> | undefined;
    await database.transaction().execute(async (trx) => {
      await trx.updateTable('definitions').set({ deleted_at: null }).where('id', '=', id).execute();
      running = run();
      await vi.waitFor(async () => expect(await context.transactions()).toBeGreaterThan(1));
      await new Promise((wait) => setTimeout(wait, 100));
    });
    expect(await running).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
  });

  test('old notifications go: 30 days once read, 90 unread', async () => {
    const give = async (read: boolean) => {
      const id = randomUUID();
      await notify(database, { id, person: 'amber', kind: 'job-done', target: null, at: now() });
      if (read)
        await database.updateTable('notifications').set({ read_at: now() }).where('id', '=', id).execute();
    };
    await give(true);
    await give(false);
    expect(await days(29)).toEqual(NOTHING);
    expect(await days(1)).toEqual({ ...NOTHING, notifications: 1 });
    expect(await days(59)).toEqual(NOTHING);
    expect(await days(1)).toEqual({ ...NOTHING, notifications: 1 });
  });
  test('the audit is kept for 12 months, and goes by batches', async () => {
    const add = (count: number, date: string) =>
      sql`insert into audit (at, actor, action, target, detail)
        select ${date}::timestamptz, 'amber', 'edition', null, '{}' from generate_series(1, ${count}::int)`.execute(
        database,
      );
    await add(250, '2025-01-15T09:59:00Z');
    await add(3, '2025-01-15T10:01:00Z');
    expect(await run()).toEqual({ ...NOTHING, audit: 250 });
    expect(await database.selectFrom('audit').select('id').execute()).toHaveLength(3);
  });

  test('the trace of the exports, which names who made them, goes after 12 months too', async () => {
    const id = idOf(await open(amber));
    const add = (count: number, date: string) =>
      sql`insert into exports (id, definition_id, output, author, revision, sha256, created_at)
        select gen_random_uuid(), ${id}::uuid, 'pdf', 'amber', 1, '', ${date}::timestamptz
        from generate_series(1, ${count}::int)`.execute(database);
    await add(250, '2024-12-15T10:00:00Z');
    await add(3, '2025-01-15T10:01:00Z');
    expect(await run()).toEqual({ ...NOTHING, exports: 250 });
    expect(await database.selectFrom('exports').select('id').execute()).toHaveLength(3);
  });

  test('an image just sent is kept for 30 days, even if nothing refers to it', async () => {
    const id = await newImage();
    expect(await run()).toEqual({ ...NOTHING, marked: 1 });
    expect(await days(29)).toEqual(NOTHING);
    expect(await imageOf(id)).toBeDefined();
    expect(await days(1)).toEqual({ ...NOTHING, images: 1 });
    expect(await imageOf(id)).toBeUndefined();
  });
  const drawn = { status: 200 };
  test('an image taken off a block is kept while its patch is recent, then 30 days more', async () => {
    const id = await newImage();
    const url = await open(amber);
    const add: JsonPatch = { op: 'add', path: '/pages/0/blocks/0', value: imageBlock(id) };
    expect(await amber('PATCH', url, change(1, add))).toMatchObject(drawn);
    expect(await amber('PATCH', url, change(2, removeImage))).toMatchObject(drawn);
    expect(await days(29)).toEqual(NOTHING);
    expect(await days(2)).toEqual({ ...NOTHING, marked: 1 });
    expect(await days(28)).toEqual(NOTHING);
    expect(await days(1)).toEqual({ ...NOTHING, images: 1 });
  });
  test('the identifier alone in a recent patch is enough', async () => {
    const [first, second] = [await newImage(), await newImage()];
    const url = await open(amber, withImages(first));
    const asset = (value: string): JsonPatch => ({ op: 'replace', path: '/pages/0/blocks/0/asset', value });
    expect(await amber('PATCH', url, change(1, asset(second)))).toMatchObject(drawn);
    expect(await amber('PATCH', url, change(2, asset(first)))).toMatchObject(drawn);
    expect(await days(29)).toEqual(NOTHING);
    expect((await imageOf(second))?.unused_since).toBeNull();
  });
  test('whatever still names an image keeps it for good', async () => {
    const images: Record<string, string> = {};
    for (const place of ['page', 'bin', 'version', 'edition', 'copy', 'results', 'catalogue'])
      images[place] = await newImage();
    const image = (place: string) => images[place] as string;
    await open(amber, withImages(image('page')));
    const deleted = await makeDeleted(withImages(image('bin')));
    // Kept in the bin by its edition.
    await addEdition(database, deleted, withImages(image('edition')), { a: [image('results')] });
    const url = await open(amber, withImages(image('version')));
    await amber('POST', `${url}/versions`, { name: 'V' });
    await amber('PATCH', url, change(1, removeImage));
    // The infographic of another person, with an image that is not theirs.
    await open(service.as('jade'), withImages(image('copy')));
    await sql`insert into catalogue_entries (kind, id, version, content, retired, created_at) values
      ('skin', 'skin', 1, ${JSON.stringify({ logo: image('catalogue') })}::jsonb, false, now())`.execute(
      database,
    );
    const count = await days(70);
    await sql`delete from catalogue_entries`.execute(database);
    expect(count).toEqual({ ...NOTHING, kept: 41 });
    for (const place of Object.keys(images))
      expect([place, await imageOf(image(place))]).toEqual([place, { unused_since: null }]);
  });
  test('a marked image that is used again, sent again or looked at is kept', async () => {
    const [used, sentAgain, seen] = [
      await newImage(),
      (await sendImage('amber', 'same')).id,
      await newImage(),
    ];
    await run();
    expect(await days(29)).toEqual(NOTHING);
    await open(amber, withImages(used));
    expect((await sendImage('amber', 'same')).id).toBe(sentAgain);
    expect(
      (
        await service.app.inject({
          url: `/api/assets/${seen}`,
          headers: { 'x-esri-authorization': 'Bearer token-amber' },
        })
      ).statusCode,
    ).toBe(200);
    for (const id of [used, sentAgain, seen]) expect(await imageOf(id)).toEqual({ unused_since: null });
    // Nobody uses the last two: their 30 days start again.
    expect(await days(30)).toEqual({ ...NOTHING, marked: 2 });
    expect(await days(1)).toEqual({ ...NOTHING, images: 2 });
    expect(await imageOf(used)).toEqual({ unused_since: null });
  });
  test('a mark that no save took off is taken off by the purge', async () => {
    const id = await doomedImage();
    await sql`alter table definitions disable trigger user`.execute(database);
    await open(amber, withImages(id));
    await sql`alter table definitions enable trigger user`.execute(database);
    expect(await run()).toEqual({ ...NOTHING, unmarked: 1 });
    expect(await imageOf(id)).toEqual({ unused_since: null });
  });

  test.each([
    [
      'of a page',
      (id: string) => sql`update definitions set definition = '{"schemaVersion":1}' where id = ${id}`,
    ],
    [
      'of a more recent service',
      (id: string) => sql`update definitions set definition = '{"schemaVersion":999}' where id = ${id}`,
    ],
    [
      'of a version',
      (id: string) => sql`update definition_versions set definition = '{}' where definition_id = ${id}`,
    ],
    [
      'of the bin',
      (id: string) => sql`update definitions set definition = '{}', deleted_at = ${now()} where id = ${id}`,
    ],
  ])('a definition %s that cannot be read stops the cleaning of images, not the rest', async (_, spoil) => {
    const doomed = await doomedImage();
    await makeOld();
    const url = await open(amber);
    await amber('POST', `${url}/versions`, { name: 'V' });
    await spoil(idOf(url)).execute(database);
    await expectStopped(doomed);
  });
  test('nor does one of an edition', async () => {
    const doomed = await doomedImage();
    await addEdition(database, idOf(await open(amber)), {});
    await makeOld();
    await expectStopped(doomed);
  });
  async function expectStopped(doomed: string) {
    written.length = 0;
    expect(await run()).toEqual({ ...NOTHING, infographics: 1 });
    expect(await imageOf(doomed)).toBeDefined();
    expect(written).toContainEqual(
      expect.objectContaining({ level: 'warn', text: 'images not cleaned: a definition cannot be read' }),
    );
  }
  async function makeOld() {
    const id = await makeDeleted();
    const deleted_at = new Date(START - 31 * DAY);
    await database.updateTable('definitions').set({ deleted_at }).where('id', '=', id).execute();
  }

  test('two at once: only one works', async () => {
    for (let i = 0; i < 20; i++) await makeDeleted();
    clock.now += 31 * DAY;
    const counts = await Promise.all([run(), run(), run()]);
    expect(counts.filter((count) => count !== null)).toEqual([{ ...NOTHING, infographics: 20 }]);
    // The lock is given back.
    expect(await run()).toEqual(NOTHING);
  });
  test('a save on its way keeps the image that it brings back', async () => {
    const id = await doomedImage();
    const url = await open(amber);
    let running: ReturnType<typeof run> | undefined;
    await database.transaction().execute(async (trx) => {
      const definition = JSON.stringify(withImages(id));
      await trx.updateTable('definitions').set({ definition }).where('id', '=', idOf(url)).execute();
      // Sees neither the new definition nor the image unmarked: only its row tells.
      running = run();
      await vi.waitFor(async () => expect(await context.transactions()).toBeGreaterThan(1));
      await new Promise((wait) => setTimeout(wait, 300));
    });
    expect((await running)?.images).toBe(0);
    expect(await imageOf(id)).toEqual({ unused_since: null });
  });
  test('saves, uploads and purges together: every image of a page is there at the end', async () => {
    const images = [];
    for (let i = 0; i < 12; i++) images.push(await newImage());
    await run();
    await database
      .updateTable('assets')
      .set({ unused_since: new Date(clock.now - 31 * DAY) })
      .execute();
    const definitions = [images.slice(0, 6), images.slice(0, 6).reverse(), images.slice(3, 8)];
    const [saved] = await Promise.all([
      Promise.allSettled(definitions.map((some, i) => open(service.as(`person-${i}`), withImages(...some)))),
      run(),
      run(),
    ]);
    // No save failed, and what was still there when it was written stays.
    expect(saved.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    const left = async () =>
      (await database.selectFrom('assets').select('id').orderBy('id').execute()).filter(({ id }) =>
        definitions.flat().includes(id),
      );
    const before = await left();
    await days(40);
    expect(await left()).toEqual(before);
  });

  test('a clock that jumps ahead does not empty the bin, even over many restarts', async () => {
    const id = await makeDeleted();
    const image = await doomedImage();
    await database.updateTable('assets').set({ unused_since: now() }).execute();
    await run();
    clock.now += 3650 * DAY;
    for (let i = 0; i < 50; i++) {
      clock.now += MINUTE;
      expect(await run()).toEqual(NOTHING);
    }
    // A week goes by before someone sees it.
    expect(await days(7)).toEqual(NOTHING);
    expect(written).toContainEqual(
      expect.objectContaining({ level: 'warn', text: expect.stringMatching(/^purge behind the clock/) }),
    );
    // Set right again, the bin still counts its thirty days.
    clock.now = START + 8 * DAY;
    expect(await days(10)).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
    expect(await imageOf(image)).toBeDefined();
    expect(await days(13)).toMatchObject({ infographics: 1, images: 1 });
  });
  /** What the clock itself dates: a file, a finished job, a notice and a line of the audit. */
  async function makeDated(at = now()) {
    const detail = { output: 'pdf' as const, revision: 1 };
    await audit(database, { at, actor: 'amber', action: 'export', target: null, detail });
    await notify(database, { id: randomUUID(), person: 'amber', kind: 'job-done', target: null, at });
    await sql`insert into files (id, owner, output, type, size, sha256, created_at, expires_at)
      values (gen_random_uuid(), 'amber', 'pdf', 'application/pdf', 1, 'a', ${at}, ${new Date(at.getTime() + 90 * DAY)})`.execute(
      database,
    );
    await sql`insert into jobs (id, author, kind, title, state, plan, total, created_at, ended_at)
      values (gen_random_uuid(), 'amber', 'series', 'a', 'done', '{}', 1, ${at}, ${at})`.execute(database);
  }
  test('a first start far in the future, then set right: nothing of today is lost, and the purge goes on', async () => {
    clock.now = START + 500 * DAY;
    await run();
    clock.now = START;
    await makeDated();
    await makeDated(new Date(START - 400 * DAY));
    const id = await makeDeleted();
    // What is really old goes at once.
    clock.now += HOUR;
    const one = { ...NOTHING, files: 1, jobs: 1, notifications: 1, audit: 1 };
    expect(await run()).toEqual(one);
    expect(written).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        line: { days: 500 },
        text: expect.stringMatching(/^the clock went back/),
      }),
    );
    expect(await days(89)).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
    // Then what is of today, on its own day.
    expect(await days(1)).toEqual({ ...one, audit: 0 });
    expect(await days(276, 2)).toEqual({ ...NOTHING, audit: 1 });
    // Not one day behind the others: the bin counted from the wrong date.
    expect(await infographics()).toEqual([id]);
  });
  const warnings = () => written.filter(({ level }) => level === 'warn').map(({ text }) => text.slice(0, 20));
  const [BACK, AHEAD] = ['the clock went back:', 'purge behind the clo'];

  test('ahead, back, then ahead again: the second jump is held back like the first', async () => {
    clock.now = START + 500 * DAY;
    await run();
    clock.now = START;
    await run();
    await makeDated();
    const id = await makeDeleted();
    clock.now = START + 450 * DAY;
    for (let i = 0; i < 20; i++) {
      clock.now += MINUTE;
      expect(await run()).toEqual(NOTHING);
    }
    expect(await days(7)).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
    expect(warnings()).toEqual([BACK, ...Array(27).fill(AHEAD)]);
  });
  test('behind, then back: what was made meanwhile is not old at once', async () => {
    await run();
    clock.now = START - 450 * DAY;
    await run();
    await makeDated();
    clock.now = START;
    expect(await run()).toEqual(NOTHING);
    // It catches up two days at a time.
    expect(await days(40)).toEqual(NOTHING);
    expect(warnings()[0]).toBe(BACK);
  });
  test('a clock set back a little says nothing, and one set back by more says it once', async () => {
    await run();
    clock.now += DAY - 1000;
    await run();
    clock.now -= 1000;
    await run();
    clock.now -= HOUR;
    await run();
    expect(warnings()).toEqual([]);
    clock.now -= HOUR + 1000;
    await run();
    await days(3);
    expect(warnings()).toEqual([BACK]);
  });
  test('an infographic deleted while the clock was far in the past keeps its thirty days', async () => {
    await run();
    clock.now = Date.parse('2020-01-01T00:00:00Z');
    await run();
    const id = await makeDeleted();
    clock.now = START + HOUR;
    expect(await run()).toEqual(NOTHING);
    expect(await days(29)).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
    expect(await days(1)).toEqual({ ...NOTHING, infographics: 1 });
  });
  test('after a long stop, catches up little by little', async () => {
    await run();
    const id = await makeDeleted();
    clock.now += 100 * DAY;
    expect(await run()).toEqual(NOTHING);
    expect(await infographics()).toEqual([id]);
    expect(await days(28)).toMatchObject({ infographics: 1 });
  });

  test('5,000 images and 600 infographics, without a query longer than those of a request', async () => {
    const body = JSON.stringify(titled('Un'));
    await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
      select gen_random_uuid(), 'amber', 'image/png', 1, 1, convert_to(repeat(md5(i::text), 200), 'utf8'), i::text, ${now()}::timestamptz
      from generate_series(1, 5000) i`.execute(database);
    // Each names one, in a place where no block is.
    await sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at)
      select gen_random_uuid(), 'amber', 1, 'Un', 'square',
        jsonb_set(${body}::jsonb, '{mentions,note}', to_jsonb(id::text)), ${now()}::timestamptz, ${now()}::timestamptz
      from (select id from assets order by id limit 600) a`.execute(database);
    expect(await run()).toEqual({ ...NOTHING, marked: 4400 });
    await database
      .updateTable('assets')
      .set({ unused_since: new Date(clock.now - 31 * DAY) })
      .where('unused_since', 'is not', null)
      .execute();
    expect(await run()).toEqual({ ...NOTHING, images: 4400 });
    // The limit of 4 s of the service was on: nothing was given up.
    expect(written.filter(({ level }) => level !== 'info')).toEqual([]);
  }, 120_000);
  test('the largest definition does not slow its save by much', async () => {
    const id = await doomedImage();
    const definition = withImages(id);
    definition.tables = Array.from({ length: 10 }, (_, t) => ({
      ...{ id: `t-${t}`, name: 'T', source: 'S', date: '2026-01-01' },
      columns: Array.from({ length: 8 }, (_, c) => ({ name: `c${c}`, kind: 'number' as const })),
      rows: Array.from({ length: 200 }, () => Array.from({ length: 8 }, () => 1)),
    }));
    const start = performance.now();
    await open(amber, definition);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(await imageOf(id)).toEqual({ unused_since: null });
  });

  test('a job goes 90 days after its end with its files, but neither an edition nor a job in progress', async () => {
    const edition = await addEdition(database, await makeDeleted(), titled('Un'));
    const [old, active] = [randomUUID(), randomUUID()];
    const add = (id: string, author: string, state: string, ended: Date | null) =>
      sql`insert into jobs (id, author, kind, title, state, plan, total, created_at, started_at, ended_at)
        values (${id}, ${author}, 'export', 'Un', ${state}, '{}', 1, ${now()}, ${now()}, ${ended})`.execute(
        database,
      );
    await add(old, 'amber', 'done', now());
    await add(active, 'basil', 'queued', null);
    const file = (job: string, of: string | null) =>
      sql`insert into files (id, owner, edition_id, job_id, output, type, size, sha256, created_at)
        values (gen_random_uuid(), 'amber', ${of}, ${job}, 'pdf', 'application/pdf', 1, 'a', ${now()})`.execute(
        database,
      );
    for (const [job, of] of [
      [old, null],
      [old, edition],
      [active, null],
    ] as const)
      await file(job, of);
    expect(await days(89)).toMatchObject({ jobs: 0, files: 0 });
    expect(await days(1)).toMatchObject({ jobs: 1, files: 1 });
    expect((await sql`select id from jobs`.execute(database)).rows).toEqual([{ id: active }]);
    expect((await sql`select edition_id from files where job_id = ${old}`.execute(database)).rows).toEqual([
      { edition_id: edition },
    ]);
  });

  test('a series goes after 90 days with its pictures: its infographics stay, and its images are kept until then', async () => {
    clock.now = START;
    const made = idOf(await open(amber));
    const id = randomUUID();
    await sql`insert into series values (${id}::uuid, 'amber', 'Un', ${id}::uuid, 1, 'zone',
      ${JSON.stringify(withImages(randomUUID()))}::jsonb, ${now()})`.execute(database);
    await sql`insert into series_items (series_id, n, code, name, state, job_id, definition_id, thumbnail)
      values (${id}::uuid, 1, 'Z01', 'Amber', 'ready', ${id}::uuid, ${made}::uuid, 'picture')`.execute(
      database,
    );
    const left = async () =>
      (await sql<{ n: number }>`select count(*)::int as n from series_items`.execute(database)).rows[0]?.n;
    expect(await days(89)).toMatchObject({ series: 0 });
    expect(await left()).toBe(1);
    expect(await days(1)).toMatchObject({ series: 1 });
    expect(await left()).toBe(0);
    expect(await infographics()).toContain(made);
  });
  test('its log counts, and names nothing', async () => {
    const id = await makeDeleted(titled('Secret'));
    await newImage();
    clock.now += 31 * DAY;
    await run();
    expect(written).toEqual([
      { level: 'info', line: { ...NOTHING, infographics: 1, marked: 1 }, text: 'purge done' },
    ]);
    for (const word of [id, 'Secret', 'amber']) expect(JSON.stringify(written)).not.toContain(word);
  });
  test('one part that fails does not stop the others', async () => {
    await doomedImage();
    written.length = 0;
    await sql`alter table notifications rename to away`.execute(database);
    const count = await run();
    await sql`alter table away rename to notifications`.execute(database);
    expect(count).toEqual({ ...NOTHING, images: 1 });
    expect(written[0]).toEqual({
      level: 'error',
      line: { part: 'notifications', reason: '42P01' },
      text: 'part of the purge failed',
    });
  });
  test('starts with the service, comes back every day, and stops at once', async () => {
    const id = await makeDeleted();
    const intervals = vi.spyOn(globalThis, 'setInterval');
    clock.now += 31 * DAY;
    const started = startPurge({ database, now, log });
    try {
      await vi.waitFor(async () => expect(await infographics()).not.toContain(id));
      const [again, every] = intervals.mock.calls[0] as unknown as [() => void, number];
      expect(every).toBe(DAY);
      await vi.waitFor(() => expect(written).toHaveLength(1));
      again();
      await vi.waitFor(() => expect(written).toHaveLength(2));
    } finally {
      started.stop();
      intervals.mockRestore();
    }
    for (let i = 0; i < 300; i++) await makeStopped();
    clock.now += 31 * DAY;
    written.length = 0;
    startPurge({ database, now, log }).stop();
    await vi.waitFor(async () => expect(await context.transactions()).toBe(0));
    expect(await infographics()).not.toHaveLength(0);
    expect(written).toEqual([]);
  }, 60_000);
  const makeStopped = () =>
    sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at, deleted_at)
      values (gen_random_uuid(), 'amber', 1, 'Un', 'square', '{}', ${now()}, ${now()}, ${now()})`.execute(
      database,
    );
});
