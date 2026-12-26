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
export const TRANSFERRED = ['definitions', 'map_styles', 'files', 'assets'] as const;
/** Those that stay. An entry of the catalogue belongs to the organisation, whoever wrote it. */
export const LEFT = ['catalogue_entries'];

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

/** The bin counts, and so does each style once, whatever its versions. Not the files that nobody can take any more. */
async function countsOf(db: Kysely<Database>, owner: string, now: Date): Promise<TransferCounts> {
  const { rows } = await sql`select
      (select count(*)::int from definitions where owner = ${owner}) as definitions,
      (select count(distinct id)::int from map_styles where owner = ${owner}) as styles,
      (select count(*)::int from assets where owner = ${owner}) as assets,
      (select count(*)::int from files where owner = ${owner} and sha256 is not null
        and (expires_at is null or expires_at > ${now}::timestamptz)) as files`.execute(db);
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
    const { from, to } = parse(transferRequestSchema, body);
    if (from === to) throw new ApiFailure('invalid', { path: '/to' });
    return database.transaction().execute(async (trx) => {
      await requireKnown(trx, from, '/from');
      await requireKnown(trx, to, '/to');
      // As for an image that is sent: see `assets/store.ts`. In one order, so that two transfers do not hold each other.
      for (const owner of [from, to].sort())
        await sql`select pg_advisory_xact_lock(hashtextextended(${`assets/${owner}`}, 0))`.execute(trx);
      // It writes for `from`, with their token.
      await jobs.cancelAll(trx, from);
      const at = now();
      const counts = await countsOf(trx, from, at);
      await trx.deleteFrom('edit_locks').where('holder', '=', from).execute();
      // An image that both have stays twice: its identifier is in versions, patches and editions that never change. Its
      // own mark keeps the two apart, and the purge removes the one that is no longer used.
      await sql`update assets set owner = ${to}, sha256 = case
          when exists (select from assets as other where other.owner = ${to} and other.sha256 = assets.sha256)
          then sha256 || '/' || id else sha256 end
        where owner = ${from}`.execute(trx);
      for (const table of TRANSFERRED)
        await trx.updateTable(table).set({ owner: to }).where('owner', '=', from).execute();
      const { definitions } = counts;
      const told = { target: null, at };
      await notify(trx, {
        ...told,
        id: newId(),
        person: to,
        kind: 'transferred-to-you',
        detail: { definitions },
      });
      await notify(trx, { ...told, id: newId(), person: from, kind: 'transferred-from-you', detail: { to } });
      await audit(trx, { at, actor: user.username, action: 'transfer', target: null, detail: { from, to } });
      return counts;
    });
  });
}
