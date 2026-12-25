import { QUOTAS, type QuotaKind, type Quotas } from '@mapstudio/core';
import type { Kysely } from 'kysely';
import type { Database } from '../database.ts';

const EVERYONE = '';

export type QuotaStore = ReturnType<typeof createQuotas>;
export function createQuotas(database: Kysely<Database>) {
  return {
    /** That of the person, or of everyone, or of the code. `db`: the transaction in progress, which holds a connection. */
    async of(username: string, kind: QuotaKind, db: Kysely<Database> = database): Promise<number> {
      const row = await db
        .selectFrom('quotas')
        .select('value')
        .where('kind', '=', kind)
        .where('username', 'in', [username, EVERYONE])
        // The empty name comes last.
        .orderBy('username', 'desc')
        .limit(1)
        .executeTakeFirst();
      return row?.value ?? QUOTAS[kind];
    },
    list: (): Promise<Quotas['quotas']> =>
      database.selectFrom('quotas').selectAll().orderBy('kind').orderBy('username').execute(),
    async set(username: string, kind: QuotaKind, value: number | null): Promise<void> {
      if (value === null)
        await database
          .deleteFrom('quotas')
          .where('username', '=', username)
          .where('kind', '=', kind)
          .execute();
      else
        await database
          .insertInto('quotas')
          .values({ username, kind, value })
          .onConflict((conflict) => conflict.columns(['username', 'kind']).doUpdateSet({ value }))
          .execute();
    },
  };
}
