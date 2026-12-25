import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { open, startService } from '../testing/service.ts';
import { createFiles, type NewFile } from './store.ts';

const DAY = 24 * 3_600_000;
const MB = 1024 * 1024;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describeWithDatabase('the kept files', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  const { clock } = service;
  const files = createFiles({ database, now: () => new Date(clock.now), newId: () => randomUUID() });
  const fileOf = (owner: string, changes: Partial<NewFile> = {}): NewFile => ({
    ...{ owner, output: 'pdf', type: 'application/pdf', definition: null, edition: null, job: null },
    expiresAt: null,
    ...changes,
  });
  const person = () => `person-${randomUUID()}`;
  // Parts that match no piece.
  async function* parts(bytes: Buffer, size = 50_001) {
    for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
  }
  /** Reads to the end, with what the generator returns. */
  async function drain<T>(given: AsyncGenerator<Uint8Array, T>) {
    const read: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await given.next();
      if (done) return { bytes: Buffer.concat(read), kept: value };
      read.push(value);
    }
  }
  const count = async (table: 'files' | 'file_pieces') =>
    (
      await database
        .selectFrom(table)
        .select(sql<number>`count(*)::int`.as('count'))
        .executeTakeFirstOrThrow()
    ).count;
  const counts = async () => [await count('files'), await count('file_pieces')];
  /** A file as heavy as asked, without its bytes. */
  const weigh = (owner: string, size: number, expiresAt: Date | null = null) =>
    database
      .insertInto('files')
      .values({
        ...{ id: randomUUID(), owner, definition_id: null, edition_id: null, job_id: null, output: 'pdf' },
        ...{ type: 'application/pdf', size, sha256: '', created_at: new Date(clock.now) },
        expires_at: expiresAt,
      })
      .execute();
  const get = (username: string, id: string) =>
    service.app.inject({
      method: 'GET',
      url: `/api/files/${id}`,
      headers: { 'x-esri-authorization': `Bearer token-${username}` },
    });
  const keep = async (owner: string, bytes = Buffer.from('%PDF-file'), changes: Partial<NewFile> = {}) =>
    (await drain(files.keep(fileOf(owner, changes), parts(bytes)))).kept.id;

  test('passes the parts on, and gives the same bytes back', async () => {
    const owner = person();
    const bytes = Buffer.alloc(300_000, 'abcdefg');
    const { bytes: passed, kept } = await drain(files.keep(fileOf(owner), parts(bytes)));
    expect(passed.equals(bytes)).toBe(true);
    expect(kept).toEqual({ id: expect.any(String), sha256: sha256(bytes), size: bytes.length });
    expect((await drain(files.pieces(kept.id))).bytes.equals(bytes)).toBe(true);
    expect(await files.used(owner)).toBe(bytes.length);
    expect(await files.find(kept.id)).toMatchObject({ owner, output: 'pdf', size: bytes.length });
    // By 64 KB, whatever the size of the parts.
    const { rows } = await sql`select octet_length(bytes) as size from file_pieces
      where file_id = ${kept.id}::uuid order by n`.execute(database);
    expect(rows).toEqual([65_536, 65_536, 65_536, 65_536, 37_856].map((size) => ({ size })));
  });
  test('nobody has the whole file before it is kept', async () => {
    const owner = person();
    const given = files.keep(fileOf(owner), parts(Buffer.alloc(100_000), 50_000));
    await given.next();
    expect(await files.used(owner)).toBe(0);
    await given.next();
    expect(await files.used(owner)).toBe(100_000);
    await given.return(undefined as never);
    expect(await files.used(owner)).toBe(100_000);
  });
  test('a file that stops midway leaves nothing', async () => {
    const before = await counts();
    async function* cut() {
      yield Buffer.alloc(200_000);
      throw new TypeError('cut');
    }
    await expect(drain(files.keep(fileOf(person()), cut()))).rejects.toThrow('cut');
    // Given up by the one who reads.
    const given = files.keep(fileOf(person()), parts(Buffer.alloc(300_000)));
    for (let i = 0; i < 3; i++) await given.next();
    expect(await counts()).not.toEqual(before);
    await given.return(undefined as never);
    expect(await counts()).toEqual(before);
    await expect(drain(files.keep(fileOf(person()), parts(Buffer.alloc(0))))).rejects.toThrow();
    expect(await counts()).toEqual(before);
  });
  test('a file of another size than the one told is not kept', async () => {
    const before = await counts();
    const copy = files.open(fileOf(person()), 10);
    await copy.add(Buffer.alloc(9));
    await expect(database.transaction().execute((trx) => copy.finish(trx))).rejects.toThrow();
    await copy.drop();
    expect(await counts()).toEqual(before);
  });
  test('while it is written, or after a service that died, it does not exist', async () => {
    const owner = person();
    const copy = files.open(fileOf(owner));
    await copy.add(Buffer.alloc(100_000));
    const { id } = copy;
    await expect(files.find(id)).rejects.toThrow('not-found');
    expect((await get(owner, id)).statusCode).toBe(404);
    expect(await files.used(owner)).toBe(0);
    clock.now += 3_600_000;
    expect(await files.removeExpired()).toBeGreaterThan(0);
    await expect(database.transaction().execute((trx) => copy.finish(trx))).rejects.toThrow();
    expect((await drain(files.keep(fileOf(owner), parts(Buffer.alloc(5))))).kept.size).toBe(5);
  });
  test('a file with a piece missing or changed is cut, never shown as whole', async () => {
    const owner = person();
    const id = await keep(owner, Buffer.alloc(200_000, 'a'));
    await expect(
      sql`update file_pieces set bytes = '' where file_id = ${id}::uuid`.execute(database),
    ).rejects.toThrow('never changes');
    await sql`delete from file_pieces where file_id = ${id}::uuid and n = 3`.execute(database);
    let read = 0;
    const reading = async () => {
      for await (const piece of files.pieces(id)) read += piece.length;
    };
    await expect(reading()).rejects.toThrow();
    expect(read).toBeLessThan(200_000 - 65_536);
  });

  test('2 GB for each person, checked with the write', async () => {
    const owner = person();
    await weigh(owner, 2 * 1024 * MB - 1 - 10);
    // Two at once: only one takes the last place.
    const both = await Promise.allSettled([1, 2].map(() => keep(owner, Buffer.alloc(10))));
    expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(both.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { code: 'storage-quota', status: 429 },
    });
    expect(await files.hasRoom(owner, 1)).toBe(true);
    expect(await files.hasRoom(owner, 2)).toBe(false);
    expect(await files.hasRoom(person(), 2)).toBe(true);
    // Nothing is left of the refused one.
    expect(await files.used(owner)).toBe(2 * 1024 * MB - 1);
  });
  test('an expired file no longer exists, and is removed with its pieces', async () => {
    const owner = person();
    const expiresAt = new Date(clock.now + 90 * DAY);
    const [gone, kept] = [await keep(owner, undefined, { expiresAt }), await keep(owner)];
    clock.now += 90 * DAY - 1000;
    await files.removeExpired();
    expect((await get(owner, gone)).statusCode).toBe(200);
    clock.now += 2000;
    expect((await get(owner, gone)).statusCode).toBe(404);
    expect(await files.used(owner)).toBe(9);
    // More than are removed in one statement.
    for (let i = 0; i < 25; i++) await weigh(owner, 1, new Date(clock.now - 1));
    expect(await files.removeExpired()).toBe(26);
    expect(await files.removeExpired()).toBe(0);
    const { rows } = await sql`select 1 from file_pieces where file_id = ${gone}::uuid`.execute(database);
    expect(rows).toEqual([]);
    expect((await get(owner, kept)).statusCode).toBe(200);
  });

  test('gives the file to its person, with headers that keep it out of the application and of the disk', async () => {
    const owner = person();
    const id = await keep(owner);
    const response = await get(owner, id);
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-length': '9',
      'content-disposition': 'attachment',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    });
    expect(response.rawPayload.toString()).toBe('%PDF-file');
  });
  test('that of another person does not exist, nor does one of the bin', async () => {
    const [owner, other] = [person(), person()];
    const url = await open(service.as(owner));
    const definition = url.split('/').at(-1) as string;
    const id = await keep(owner, undefined, { definition });
    const refused = await get(other, id);
    expect([refused.statusCode, refused.json()]).toEqual([404, { error: 'not-found' }]);
    // The same answer as for one that never was.
    expect((await get(other, randomUUID())).json()).toEqual(refused.json());
    expect((await get(owner, 'unknown')).statusCode).toBe(404);
    expect((await get(owner, id)).statusCode).toBe(200);
    await service.as(owner)('DELETE', url);
    expect((await get(owner, id)).statusCode).toBe(404);
    expect(service.log()).not.toContain(owner);
  });
  test('a file that lost all its pieces is a failure, not an empty file', async () => {
    const owner = person();
    const id = await keep(owner);
    await sql`delete from file_pieces where file_id = ${id}::uuid`.execute(database);
    const response = await get(owner, id);
    expect([response.statusCode, response.json()]).toEqual([503, { error: 'unavailable' }]);
  });
});
