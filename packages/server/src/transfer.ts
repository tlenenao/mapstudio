import {
  type TransferCounts,
  transferCountsSchema,
  transferQuerySchema,
  transferRequestSchema,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { type Kysely, sql } from 'kysely';
import type { Dependencies } from './app.ts';
import { audit } from './audit.ts';
import type { Database } from './database.ts';
import { ApiFailure, parse } from './failure.ts';
import type { User } from './identity.ts';
import { createJobs, type Grants } from './jobs/store.ts';
import { notify } from './notifications/store.ts';

/** Every table where a row belongs to a person goes with a transfer, and is named here: a test looks for the others. */
export const TRANSFERRED = ['definitions', 'series', 'models', 'map_styles', 'files', 'assets'] as const;
/** Those that stay. An entry of the catalogue belongs to the organisation, whoever wrote it. */
export const LEFT = ['catalogue_entries'];

const KINDS = ['definitions', 'styles', 'assets', 'files', 'models'] as const;

export async function remember(database: Kysely<Database>, { username }: User): Promise<void> {
  await database
    .insertInto('people')
    .values({ username })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}

/** The Portal is not asked: someone who never came here cannot receive anything. `path`: what names them. */
async function requireKnown(db: Kysely<Database>, username: string, path: string): Promise<void> {
  const known = await db
    .selectFrom('people')
    .select('username')
    .where('username', '=', username)
    .executeTakeFirst();
  if (!known) throw new ApiFailure('invalid', { path });
}

/** Neither expired, nor in the making, nor a page of an atlas, which goes once the whole file is made. */
const isKept = (at: Date) =>
  sql<boolean>`(sha256 is not null and (expires_at is null or expires_at > ${at}::timestamptz)
    and (job_id is null or edition_id is not null or exists (select from exports where file_id = files.id)))`;

/** The bin counts, and so does each style once, whatever its versions. */
async function countsOf(db: Kysely<Database>, owner: string, now: Date): Promise<TransferCounts> {
  const { rows } = await sql`select
      (select count(*)::int from definitions where owner = ${owner}) as definitions,
      (select count(distinct id)::int from map_styles where owner = ${owner}) as styles,
      (select count(*)::int from assets where owner = ${owner}) as assets,
      (select count(*)::int from files where owner = ${owner} and ${isKept(now)}) as files,
      (select count(*)::int from models where owner = ${owner}) as models`.execute(db);
  return transferCountsSchema.parse(rows[0]);
}

export function transferRoutes(
  app: FastifyInstance,
  { database, now, newId }: Pick<Dependencies, 'database' | 'now' | 'newId'>,
  destroy: Grants['destroy'],
): void {
  const jobs = createJobs({ database, now, newId, destroy });
  // Before the body is read.
  const onRequest = async ({ user }: FastifyRequest) => {
    if (!user.rights.includes('settings')) throw new ApiFailure('forbidden');
  };

  app.get('/transfer', { onRequest }, async ({ query }) => {
    const { from } = parse(transferQuerySchema, query);
    await requireKnown(database, from, '/from');
    return countsOf(database, from, now());
  });

  /**
   * All that a person has, to another one, or nothing. The history, the versions, the editions and the audit keep the
   * name of who made them. The quotas of who receives are not looked at: they only stop what comes next.
   */
  app.post('/transfer', { onRequest }, async ({ user, body }) => {
    const { from, to, counts: told } = parse(transferRequestSchema, body);
    if (from === to) throw new ApiFailure('invalid', { path: '/to' });
    return database.transaction().execute(async (trx) => {
      await requireKnown(trx, from, '/from');
      await requireKnown(trx, to, '/to');
      const at = now();
      // What is given is counted, not what was there just before.
      const given = new Map<string, Set<string>>();
      const hold = (table: (typeof TRANSFERRED)[number]) =>
        sql`select from ${sql.table(table)} where owner = ${from} order by id for update`.execute(trx);
      const give = async (table: (typeof TRANSFERRED)[number]): Promise<void> => {
        await hold(table);
        const kept = table === 'files' ? isKept(at) : sql`true`;
        const { rows } = await sql<{ id: string; kept: boolean }>`update ${sql.table(table)} set owner = ${to}
          where owner = ${from} returning id, ${kept} as kept`.execute(trx);
        given.set(table, new Set(rows.flatMap(({ id, kept }) => (kept ? [id] : []))));
      };
      // The infographics first, then what goes with them, by identifier: the order of everything else that writes.
      await give('definitions');
      // Not the locks of `from` on the infographics of other people.
      await sql`delete from edit_locks where holder = ${from}
        and definition_id = any(${[...(given.get('definitions') ?? [])]}::uuid[])`.execute(trx);
      // As for an image that is sent: see `assets/store.ts`. In one order, so that two transfers do not hold each other.
      for (const owner of [from, to].sort())
        await sql`select pg_advisory_xact_lock(hashtextextended(${`assets/${owner}`}, 0))`.execute(trx);
      // It writes for `from`, with their token.
      await jobs.cancelAll(trx, from);
      await hold('assets');
      // An image that both have stays twice: its identifier is in versions, patches and editions that never change. Its
      // own mark keeps the two apart, and the purge removes the one that is no longer used.
      await sql`update assets set sha256 = sha256 || '/' || id
        where owner = ${from} and exists (
          select from assets as other where other.owner = ${to} and other.sha256 = assets.sha256)`.execute(
        trx,
      );
      for (const table of TRANSFERRED) if (!given.has(table)) await give(table);
      const sizeOf = (table: (typeof TRANSFERRED)[number]) => given.get(table)?.size ?? 0;
      const counts: TransferCounts = {
        ...{ definitions: sizeOf('definitions'), styles: sizeOf('map_styles') },
        ...{ assets: sizeOf('assets'), files: sizeOf('files'), models: sizeOf('models') },
      };
      if (KINDS.some((kind) => counts[kind] !== told[kind])) throw new ApiFailure('conflict');
      if (KINDS.some((kind) => counts[kind] > 0)) {
        const notice = { target: null, at };
        const detail = { definitions: counts.definitions };
        await notify(trx, { ...notice, id: newId(), person: to, kind: 'transferred-to-you', detail });
        await notify(trx, {
          ...notice,
          id: newId(),
          person: from,
          kind: 'transferred-from-you',
          detail: { to },
        });
      }
      await audit(trx, { at, actor: user.username, action: 'transfer', target: null, detail: { from, to } });
      return counts;
    });
  });
}
