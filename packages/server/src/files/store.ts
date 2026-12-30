import { createHash } from 'node:crypto';
import type { KeptOutput, TracedOutput } from '@mapstudio/core';
import { type Kysely, type SelectQueryBuilder, sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import type { Database } from '../database.ts';
import { type Person, reachable } from '../definitions/access.ts';
import { ApiFailure } from '../failure.ts';

// Of all the files of a person, in bytes.
const MAX_TOTAL_BYTES = 2 * 1024 ** 3;
// As for the images: see `assets/store.ts`.
const PIECE = 64 * 1024;
// Longer than any file takes to be written.
const UNFINISHED_MS = 3_600_000;
// Removed in one statement, which has 4 seconds: two of 64 MB take about one.
const REMOVED_AT_ONCE = 2;

export type FileTables = {
  files: {
    id: string;
    owner: string;
    definition_id: string | null;
    edition_id: string | null;
    job_id: string | null;
    output: string;
    type: string;
    size: number;
    /** In hexadecimal. Null: not whole yet, seen by nobody. */
    sha256: string | null;
    created_at: Date;
    /** Null: never. */
    expires_at: Date | null;
  };
  file_pieces: { file_id: string; n: number; bytes: Buffer };
};

export type NewFile = {
  owner: string;
  output: KeptOutput | TracedOutput;
  type: string;
  definition: string | null;
  edition: string | null;
  job: string | null;
  expiresAt: Date | null;
};
export type StoredFile = Pick<NewFile, 'owner' | 'definition' | 'edition' | 'type'> & {
  id: string;
  output: string;
  size: number;
  sha256: string;
};
export type KeptFile = { id: string; sha256: string; size: number };

type Files = SelectQueryBuilder<Database, 'files', { id: string }>;
/** A few of those that `which` keeps. Returns their number: to ask again until there are none. */
export async function removeFiles(db: Kysely<Database>, which: (files: Files) => Files): Promise<number> {
  // In one order, as a transfer takes them: neither then waits for the other for ever.
  const some = which(db.selectFrom('files').select('id')).orderBy('id').limit(REMOVED_AT_ONCE).forUpdate();
  const { numDeletedRows } = await db.deleteFrom('files').where('id', 'in', some).executeTakeFirstOrThrow();
  return Number(numDeletedRows);
}

export function createFiles({ database, now, newId }: Pick<Dependencies, 'database' | 'now' | 'newId'>) {
  /** Neither unfinished nor expired. */
  const whole = (db: Kysely<Database>) =>
    db
      .selectFrom('files')
      .where('sha256', 'is not', null)
      .where((where) => where.or([where('expires_at', 'is', null), where('expires_at', '>', now())]));

  async function used(owner: string, db: Kysely<Database> = database): Promise<number> {
    const { total } = await whole(db)
      .select(sql<number>`coalesce(sum(size), 0)::float8`.as('total'))
      .where('owner', '=', owner)
      .executeTakeFirstOrThrow();
    return total;
  }

  /**
   * A file written piece by piece, which nobody sees before the transaction of `finish`. `size`: the one it must have.
   * Always followed by `drop`, which does nothing to a file that is whole.
   */
  function open(file: NewFile, size?: number) {
    const id = newId();
    const hash = createHash('sha256');
    const piece = Buffer.allocUnsafeSlow(PIECE);
    let [filled, count, total, isBegun] = [0, 0, 0, false];
    let failure: unknown = null;

    /** Since it was begun, its infographic may have been given to someone else: the file goes with it. */
    async function ownerNow(trx: Kysely<Database>): Promise<string> {
      if (file.definition === null) return file.owner;
      const row = await trx
        .selectFrom('definitions')
        .select('owner')
        .where('id', '=', file.definition)
        // Held until the end: a transfer waits for this file, and takes it.
        .forShare()
        .executeTakeFirst();
      if (!row) throw new ApiFailure('unavailable', { reason: 'FILE_LOST' });
      return row.owner;
    }
    async function store(db: Kysely<Database>): Promise<void> {
      if (filled === 0) return;
      const bytes = piece.subarray(0, filled);
      await db.insertInto('file_pieces').values({ file_id: id, n: count, bytes }).execute();
      count++;
      filled = 0;
    }
    async function begin(): Promise<void> {
      isBegun = true;
      const at = now();
      await database
        .insertInto('files')
        .values({
          ...{ id, owner: file.owner, definition_id: file.definition, edition_id: null, job_id: file.job },
          ...{ output: file.output, type: file.type, size: 0, sha256: null, created_at: at },
          expires_at: new Date(at.getTime() + UNFINISHED_MS),
        })
        .execute();
    }

    return {
      id,
      /** Never throws: the one who sends the file on may go on without a copy. `finish` tells the failure. */
      async add(part: Uint8Array): Promise<void> {
        if (failure) return;
        try {
          if (!isBegun) await begin();
          hash.update(part);
          total += part.length;
          for (let at = 0; at < part.length; ) {
            const some = part.subarray(at, at + PIECE - filled);
            piece.set(some, filled);
            filled += some.length;
            at += some.length;
            if (filled === PIECE) await store(database);
          }
        } catch (error) {
          failure = error;
        }
      },
      /** In a transaction, with what goes with the file: all of it, or nothing. Once. */
      async finish(trx: Kysely<Database>): Promise<KeptFile> {
        if (failure) throw failure;
        if (total === 0 || (size !== undefined && total !== size))
          throw new ApiFailure('unavailable', { reason: 'FILE_SIZE' });
        const owner = await ownerNow(trx);
        await store(trx);
        // One at a time for each person: two sent together would both take the last place.
        await sql`select pg_advisory_xact_lock(hashtextextended(${`files/${owner}`}, 0))`.execute(trx);
        const sha256 = hash.digest('hex');
        const { numUpdatedRows } = await trx
          .updateTable('files')
          .set({ owner, sha256, size: total, edition_id: file.edition, expires_at: file.expiresAt })
          .where('id', '=', id)
          .executeTakeFirstOrThrow();
        if (numUpdatedRows !== 1n) throw new ApiFailure('unavailable', { reason: 'FILE_LOST' });
        if ((await used(owner, trx)) > MAX_TOTAL_BYTES) throw new ApiFailure('storage-quota');
        return { id, sha256, size: total };
      },
      async drop(): Promise<void> {
        if (!isBegun) return;
        // If the database is gone, `removeExpired` does it later.
        await database
          .deleteFrom('files')
          .where('id', '=', id)
          .where('sha256', 'is', null)
          .execute()
          .catch(() => {});
      },
    };
  }

  /**
   * For `user`: their own, or one of an edition of an infographic that they reach. In one statement, so that the time
   * tells nobody that a file exists. The caller checks the rest: see `routes.ts`.
   */
  async function find(id: string, user?: Person): Promise<StoredFile> {
    let files = whole(database);
    if (user)
      files = files.where((where) =>
        where.or([
          where('owner', '=', user.username),
          where.and([
            where('edition_id', 'is not', null),
            where.exists(reachable(database, user, sql.ref('files.definition_id'), 'read')),
          ]),
        ]),
      );
    const row = await files
      .select([
        'id',
        'owner',
        'definition_id as definition',
        'edition_id as edition',
        'output',
        'type',
        'size',
        'sha256',
      ])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    return row as StoredFile;
  }

  return {
    open,
    find,
    used,

    /** Whether so many bytes more would fit now. `finish` alone decides. */
    hasRoom: async (owner: string, size: number): Promise<boolean> =>
      (await used(owner)) + size <= MAX_TOTAL_BYTES,

    /** The bytes, the last ones once all are checked: a damaged file is cut, never whole. */
    async *pieces(id: string): AsyncGenerator<Buffer> {
      const { sha256 } = await find(id);
      const hash = createHash('sha256');
      let last: Buffer | null = null;
      for (let n = 0; ; n++) {
        const row = await database
          .selectFrom('file_pieces')
          .select('bytes')
          .where('file_id', '=', id)
          .where('n', '=', n)
          .executeTakeFirst();
        if (!row) break;
        hash.update(row.bytes);
        if (last) yield last;
        last = row.bytes;
      }
      if (!last || hash.digest('hex') !== sha256)
        throw new ApiFailure('unavailable', { reason: 'FILE_DAMAGED' });
      yield last;
    },

    /** Those that a stopped service left unfinished too. Returns their number. */
    async removeExpired(signal?: AbortSignal): Promise<number> {
      const at = now();
      for (let total = 0; ; ) {
        signal?.throwIfAborted();
        const removed = await removeFiles(database, (files) => files.where('expires_at', '<=', at));
        if (removed === 0) return total;
        total += removed;
      }
    },
  };
}
export type OpenFile = ReturnType<ReturnType<typeof createFiles>['open']>;
