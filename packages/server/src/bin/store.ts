import { BIN_DAYS, type BinPage } from '@mapstudio/core';
import type { Kysely, Transaction } from 'kysely';
import type { Dependencies } from '../app.ts';
import { audit } from '../audit.ts';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import { removeFiles } from '../files/store.ts';
import type { User } from '../identity.ts';

export const DAY_MS = 86_400_000;

/** How many frozen editions each of these infographics has. Those without any are missing. */
export async function editionsOf(db: Kysely<Database>, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('editions')
    .select(({ fn }) => ['definition_id as id', fn.countAll<number>().as('count')])
    .where('definition_id', 'in', ids)
    .groupBy('definition_id')
    .execute();
  return new Map(rows.map(({ id, count }) => [id, Number(count)]));
}

/**
 * An infographic whose row the transaction holds, with all that goes with it. Its files first, a few at a time: all of
 * them in one statement could take longer than a statement may.
 */
export async function erase(trx: Transaction<Database>, id: string): Promise<void> {
  while ((await removeFiles(trx, (files) => files.where('definition_id', '=', id))) > 0);
  await trx.deleteFrom('editions').where('definition_id', '=', id).execute();
  await trx.deleteFrom('definitions').where('id', '=', id).execute();
}

export function createBin({ database, now }: Pick<Dependencies, 'database' | 'now'>) {
  return {
    async list(
      user: User,
      { limit, before }: { limit: number; before?: Date | undefined },
    ): Promise<BinPage> {
      let query = database
        .selectFrom('definitions')
        .select(['id', 'title', 'format', 'deleted_at'])
        .where('owner', '=', user.username)
        .where('deleted_at', 'is not', null)
        .$narrowType<{ deleted_at: Date }>()
        .orderBy('deleted_at', 'desc')
        // As in the library: the next page starts strictly before the last date.
        .fetch(limit, 'with ties');
      if (before) query = query.where('deleted_at', '<', before);
      const rows = await query.execute();
      const editions = await editionsOf(
        database,
        rows.map(({ id }) => id),
      );
      return {
        items: rows.map(({ deleted_at, ...row }) => {
          const count = editions.get(row.id) ?? 0;
          const purgedAt = new Date(deleted_at.getTime() + BIN_DAYS * DAY_MS).toISOString();
          return {
            ...row,
            deletedAt: deleted_at.toISOString(),
            editions: count,
            purgedAt: count > 0 ? null : purgedAt,
          };
        }),
      };
    },

    async restore(user: User, id: string): Promise<void> {
      const { numUpdatedRows } = await database
        .updateTable('definitions')
        .set({ deleted_at: null })
        .where('id', '=', id)
        .where('owner', '=', user.username)
        .where('deleted_at', 'is not', null)
        .executeTakeFirst();
      if (numUpdatedRows === 0n) throw new ApiFailure('not-found');
    },

    /** For good. `told`: how many editions the person agreed to lose. Nothing else deletes one: another count, others. */
    deleteForever: (user: User, id: string, told: number): Promise<void> =>
      database.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('definitions')
          .select('id')
          .where('id', '=', id)
          .where('owner', '=', user.username)
          .where('deleted_at', 'is not', null)
          .forUpdate()
          .executeTakeFirst();
        if (!row) throw new ApiFailure('not-found');
        const editions = (await editionsOf(trx, [id])).get(id) ?? 0;
        if (editions !== told) throw new ApiFailure('in-use');
        await erase(trx, id);
        const detail = { editions };
        await audit(trx, { at: now(), actor: user.username, action: 'delete-forever', target: id, detail });
      }),
  };
}
