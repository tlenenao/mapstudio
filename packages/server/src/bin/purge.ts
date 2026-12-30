import { randomUUID } from 'node:crypto';
import { BIN_DAYS, DefinitionError, parseDefinition, SERIES_DAYS } from '@mapstudio/core';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { Dependencies } from '../app.ts';
import type { Database } from '../database.ts';
import { reasonOf } from '../failure.ts';
import { createFiles, removeFiles } from '../files/store.ts';
import { DAY_MS, editionsOf, erase } from './store.ts';

// Deletes for good what nobody can want any more, and only from the tables of MapStudio. Each one is a
// short transaction on one infographic, a few files, one image or a hundred small rows: no save waits for the purge.

const BATCH = 100;
const READ_NOTICE_DAYS = 30;
const UNREAD_NOTICE_DAYS = 90;
const JOB_DAYS = 90;
const AUDIT_MONTHS = 12;
/** An image goes when nothing has referred to it for this long. So one just sent is kept for at least as long. */
const UNUSED_DAYS = 30;
/** « Annuler », or a draft on another device, can bring back what a recent patch holds. */
const RECENT_PATCH_DAYS = 30;
/** How far the purge follows the clock from one run to the next. */
const MAX_STEP_MS = 2 * DAY_MS;
/** A clock set right by less is not worth a line. */
const CLOCK_TOLERANCE_MS = 3_600_000;

/** How many were deleted. `kept`: past their date, but still referred to. `marked`, `unmarked`: images. */
export type PurgeCount = {
  infographics: number;
  kept: number;
  models: number;
  series: number;
  files: number;
  jobs: number;
  notifications: number;
  audit: number;
  exports: number;
  images: number;
  marked: number;
  unmarked: number;
};
type Log = Record<'info' | 'warn' | 'error', (line: object, text: string) => void>;
export type PurgeDeps = Pick<Dependencies, 'database' | 'now'> & { log: Log; signal?: AbortSignal };

const daysBefore = (date: Date, days: number) => new Date(date.getTime() - days * DAY_MS);

/**
 * The dates that the purge goes by: that of the clock, but never more than two days after the run before, nor more than
 * twice the time gone by since. A clock that jumps ahead, even over many restarts, leaves days to see it. After a long
 * stop, things are kept longer. When the clock goes back:
 *
 * `trusted` stays, for the bin and the images, which are dated by it: they wait until the clock has caught up. If it
 * came down, what is deleted while the clock is late would go after 15 days instead of 30, once the clock is right.
 * `date` comes down with it, for what the clock itself has dated: after a first start far in the future, the files and
 * the lines of today are not old, and a new jump ahead is held back like the first.
 */
type Dates = { trusted: Date; date: Date };
async function datesOf(db: Kysely<Database>, clock: Date, log: Log): Promise<Dates> {
  const last = await db.selectFrom('purge_clock').selectAll().executeTakeFirst();
  let [trusted, date] = [clock, clock];
  if (last) {
    const back = last.seen_at.getTime() - clock.getTime();
    const step = Math.min(2 * Math.max(0, -back), MAX_STEP_MS);
    const follow = (from: Date) => new Date(Math.min(clock.getTime(), from.getTime() + step));
    date = follow(last.date);
    trusted = new Date(Math.max(last.trusted_at.getTime(), follow(last.trusted_at).getTime()));
    if (back > CLOCK_TOLERANCE_MS)
      log.warn(
        { days: Math.ceil(back / DAY_MS) },
        'the clock went back: the bin and the unused images wait until it has caught up',
      );
  }
  if (date < clock)
    log.warn(
      { days: Math.ceil((clock.getTime() - date.getTime()) / DAY_MS) },
      'purge behind the clock: it jumped ahead, or the service was stopped for long',
    );
  const dates = { trusted_at: trusted, date, seen_at: clock };
  await db
    .insertInto('purge_clock')
    .values(dates)
    .onConflict((conflict) => conflict.column('single').doUpdateSet(dates))
    .execute();
  return { trusted, date };
}

// Still referred to, or held by someone for longer than a request may wait: for another day.
const FOR_LATER = new Set(['23001', '23503', '55P03', '57014']);
type Statement = {
  executeTakeFirst(): Promise<{ numDeletedRows: bigint } | { numUpdatedRows: bigint }>;
};
async function unlessHeld(work: () => Promise<number>): Promise<number> {
  try {
    return await work();
  } catch (error) {
    if (FOR_LATER.has(reasonOf(error))) return 0;
    throw error;
  }
}
/** How many rows it changed. */
const changed = (statement: Statement): Promise<number> =>
  unlessHeld(async () => {
    const result = await statement.executeTakeFirst();
    return Number('numDeletedRows' in result ? result.numDeletedRows : result.numUpdatedRows);
  });

/** Every identifier, by batches. Those of a batch may be deleted before the next one is read. */
async function* batches<T extends { id: string }>(
  read: (after: string) => Promise<T[]>,
  signal: AbortSignal | undefined,
): AsyncGenerator<T[]> {
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    signal?.throwIfAborted();
    const rows = await read(after);
    const last = rows.at(-1);
    if (!last) return;
    yield rows;
    after = last.id;
  }
}

/** Of a jsonb column: every one of the base, so that a new table is safe before anybody thinks of it. */
type Column = { table: string; column: string; named: boolean };

class UnreadableDefinition extends Error {}

/** What the whole base refers to, at one moment. Rejects if a definition cannot be read: who knows what it uses. */
const usedImages = (
  db: Kysely<Database>,
  since: Date,
  signal: AbortSignal | undefined,
): Promise<Set<string>> =>
  db
    .transaction()
    .setIsolationLevel('repeatable read')
    .setAccessMode('read only')
    .execute(async (trx) => {
      const used = new Set<string>();
      // Neither the lines of a text nor the detail of a notice or of the audit can hold an image.
      const { rows: columns } = await sql<Column>`
        select c.table_name as table, c.column_name as column, exists (
          select from information_schema.columns i
          where i.table_schema = c.table_schema and i.table_name = c.table_name and i.column_name = 'id'
        ) as named
        from information_schema.columns c
        where c.table_schema = current_schema() and c.data_type = 'jsonb' and c.column_name not in ('layout', 'detail')
      `.execute(trx);
      for (const column of columns) await readColumn(trx, column, since, used, signal);
      return used;
    });

async function readColumn(
  trx: Transaction<Database>,
  { table, column, named }: Column,
  since: Date,
  used: Set<string>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const isDefinition = column === 'definition';
  // A cursor takes no parameter: this date is our own.
  const recent =
    table === 'definition_changes' ? sql`where created_at > ${sql.lit(since.toISOString())}` : sql``;
  await sql`
    declare purge_images no scroll cursor for
    select array(select images_in(${sql.ref(column)}))::text[] as images,
      ${isDefinition ? sql.ref(column) : sql`null`} as definition,
      ${named ? sql`id::text` : sql`null`} as id
    from ${sql.table(table)} ${recent}`.execute(trx);
  // A definition may weigh 2 MB, and much more once read: one at a time.
  const next = sql<{ images: string[]; definition: unknown; id: string | null }>`
    fetch ${sql.lit(isDefinition ? 1 : 10)} from purge_images`;
  for (;;) {
    signal?.throwIfAborted();
    const { rows } = await next.execute(trx);
    if (rows.length === 0) break;
    for (const { images, definition, id } of rows) {
      for (const image of images) used.add(image);
      if (!isDefinition) continue;
      try {
        parseDefinition(definition);
      } catch (error) {
        if (!(error instanceof DefinitionError)) throw error;
        throw new UnreadableDefinition(`${table} ${id ?? ''}`.trim());
      }
    }
  }
  await sql`close purge_images`.execute(trx);
}

/** Null: another purge is at work. Never two at once, even from two services. */
export const purge = ({ database, now, log, signal }: PurgeDeps): Promise<PurgeCount | null> =>
  // One connection for it all: if it is cut, the lock goes, and so does the purge.
  database.connection().execute(async (db) => {
    const lock = sql`hashtextextended('mapstudio/purge', 0)`;
    const { rows } = await sql<{ taken: boolean }>`select pg_try_advisory_lock(${lock}) as taken`.execute(db);
    if (!rows[0]?.taken) return null;
    try {
      signal?.throwIfAborted();
      const count = await purgeAt(db, await datesOf(db, now(), log), log, signal);
      log.info(count, 'purge done');
      return count;
    } finally {
      await sql`select pg_advisory_unlock(${lock})`.execute(db);
    }
  });

async function purgeAt(
  db: Kysely<Database>,
  { trusted, date }: Dates,
  log: Log,
  signal: AbortSignal | undefined,
): Promise<PurgeCount> {
  const count: PurgeCount = {
    ...{ infographics: 0, kept: 0, models: 0, series: 0, files: 0, jobs: 0, notifications: 0, audit: 0 },
    ...{ exports: 0, images: 0, marked: 0, unmarked: 0 },
  };

  // Its versions, its history, its lock and the trace of its exports go with it.
  async function infographics() {
    const limit = daysBefore(trusted, BIN_DAYS);
    const read = (after: string) =>
      db
        .selectFrom('definitions')
        .select('id')
        .where('deleted_at', '<=', limit)
        .where('id', '>', after)
        .orderBy('id')
        .limit(BATCH)
        .execute();
    for await (const batch of batches(read, signal)) {
      const editions = await editionsOf(
        db,
        batch.map(({ id }) => id),
      );
      for (const { id } of batch) {
        signal?.throwIfAborted();
        // The date again: its owner may be taking it back at this moment.
        if (!editions.has(id) && (await eraseOld(id, limit))) count.infographics++;
        else if (await stillInBin(id, limit).executeTakeFirst()) count.kept++;
      }
    }
  }
  /** False: taken back, or held by something else for now. */
  const eraseOld = (id: string, limit: Date) =>
    unlessHeld(() =>
      db.transaction().execute(async (trx) => {
        const row = await stillInBin(id, limit, trx).forUpdate().executeTakeFirst();
        if (!row) return 0;
        // Frozen since the batch was read. No other can be now: it needs this row.
        if ((await editionsOf(trx, [id])).size > 0) return 0;
        await erase(trx, id);
        return 1;
      }),
    );
  const stillInBin = (id: string, limit: Date, from: Kysely<Database> = db) =>
    from.selectFrom('definitions').select('id').where('id', '=', id).where('deleted_at', '<=', limit);

  // The infographics made from it stay.
  async function models() {
    const limit = daysBefore(trusted, BIN_DAYS);
    const old = db.selectFrom('models').select('id').where('deleted_at', '<=', limit).limit(BATCH);
    for (let gone = BATCH; gone > 0; count.models += gone) {
      signal?.throwIfAborted();
      gone = await changed(db.deleteFrom('models').where('id', 'in', old).where('deleted_at', '<=', limit));
    }
  }

  // With the pictures of their pages, which show figures. The infographics made with them stay.
  async function series() {
    const old = db.selectFrom('series').select('id').where('created_at', '<=', daysBefore(date, SERIES_DAYS));
    for (let gone = BATCH; gone > 0; count.series += gone) {
      signal?.throwIfAborted();
      gone = await changed(db.deleteFrom('series').where('id', 'in', old.limit(BATCH)));
    }
  }

  // The copies of exports after their 90 days, and what a stopped service left unfinished.
  async function files() {
    count.files += await createFiles({ database: db, now: () => date, newId: randomUUID }).removeExpired(
      signal,
    );
  }

  // Those that ended, with the files that they made. An edition stays, whatever made it.
  async function jobs() {
    const old = db.selectFrom('jobs').select('id').where('ended_at', '<=', daysBefore(date, JOB_DAYS));
    for (let gone = 1; gone > 0; count.files += gone) {
      signal?.throwIfAborted();
      gone = await unlessHeld(() =>
        removeFiles(db, (files) => files.where('job_id', 'in', old).where('edition_id', 'is', null)),
      );
    }
    for (let gone = BATCH; gone > 0; count.jobs += gone) {
      signal?.throwIfAborted();
      gone = await changed(db.deleteFrom('jobs').where('id', 'in', old.limit(BATCH)));
    }
  }

  async function notifications() {
    const old = db
      .selectFrom('notifications')
      .select('id')
      .where((where) =>
        where.or([
          where('read_at', '<=', daysBefore(date, READ_NOTICE_DAYS)),
          where('created_at', '<=', daysBefore(date, UNREAD_NOTICE_DAYS)),
        ]),
      )
      .limit(BATCH);
    for (let gone = BATCH; gone > 0; count.notifications += gone) {
      signal?.throwIfAborted();
      gone = await changed(db.deleteFrom('notifications').where('id', 'in', old));
    }
  }

  // Both say who did what. Nothing reads a trace of an export this old: its copy went after 90 days, those of today are
  // counted in the audit, and an edition has its own row.
  const yearAgo = new Date(date);
  yearAgo.setUTCMonth(yearAgo.getUTCMonth() - AUDIT_MONTHS);
  async function audit() {
    const old = db.selectFrom('audit').select('id').where('at', '<=', yearAgo).orderBy('id').limit(BATCH);
    for (let gone = BATCH; gone > 0; count.audit += gone) {
      signal?.throwIfAborted();
      gone = await changed(db.deleteFrom('audit').where('id', 'in', old));
    }
  }
  async function exports() {
    const old = db.selectFrom('exports').select('id').where('created_at', '<=', yearAgo).limit(BATCH);
    for (let gone = BATCH; gone > 0; count.exports += gone) {
      signal?.throwIfAborted();
      gone = await changed(db.deleteFrom('exports').where('id', 'in', old));
    }
  }

  // Never on one look: the first one marks an unused image, another one deletes it 30 days later. Between the two, a
  // save, an upload or a reading that needs it takes the mark off, in its own transaction.
  async function images() {
    const used = await usedImages(db, daysBefore(date, RECENT_PATCH_DAYS), signal);
    const limit = daysBefore(trusted, UNUSED_DAYS);
    const mark = (id: string, unused_since: Date | null) =>
      changed(db.updateTable('assets').set({ unused_since }).where('id', '=', id));
    const read = (after: string) =>
      db
        .selectFrom('assets')
        .select(['id', 'unused_since'])
        .where('id', '>', after)
        .orderBy('id')
        .limit(BATCH)
        .execute();
    for await (const batch of batches(read, signal))
      for (const { id, unused_since } of batch) {
        signal?.throwIfAborted();
        if (used.has(id)) {
          if (unused_since) count.unmarked += await mark(id, null);
        } else if (!unused_since) count.marked += await mark(id, trusted);
        else if (unused_since <= limit)
          // The mark again: PostgreSQL waits for a save that holds this row, then reads it anew.
          count.images += await changed(
            db.deleteFrom('assets').where('id', '=', id).where('unused_since', '<=', limit),
          );
      }
  }

  // What holds a definition first: their images are then unused. A part that fails does not stop the others.
  for (const [part, run] of Object.entries({
    infographics,
    models,
    series,
    files,
    jobs,
    notifications,
    audit,
    exports,
    images,
  })) {
    try {
      await run();
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof UnreadableDefinition)
        // A table and an identifier, nothing that the definition holds.
        log.warn({ definition: error.message }, 'images not cleaned: a definition cannot be read');
      else log.error({ part, reason: reasonOf(error) }, 'part of the purge failed');
    }
  }
  return count;
}

/** Now, then every day. */
export function startPurge(deps: Omit<PurgeDeps, 'signal'>): { stop(): void } {
  const stopping = new AbortController();
  const { signal } = stopping;
  const run = () =>
    void purge({ ...deps, signal }).catch((error) => {
      if (!signal.aborted) deps.log.error({ reason: reasonOf(error) }, 'purge failed');
    });
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return {
    // Between two statements: what was being deleted is whole, or gone.
    stop() {
      clearInterval(timer);
      stopping.abort();
    },
  };
}
