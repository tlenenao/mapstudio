import { QUOTAS, type QuotaKind, type Quotas } from '@mapstudio/core';
import type { Kysely } from 'kysely';
import { audit } from '../audit.ts';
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
    /** `line`: who sets it, and when, for the audit. Without its line there, or if nothing moves, nothing is written. */
    set: (
      line: { actor: string; at: Date },
      username: string,
      kind: QuotaKind,
      value: number | null,
    ): Promise<void> =>
      database.transaction().execute(async (trx) => {
        if (value === null) {
          const { numDeletedRows } = await trx
            .deleteFrom('quotas')
            .where('username', '=', username)
            .where('kind', '=', kind)
            .executeTakeFirst();
          if (numDeletedRows > 0n)
            await audit(trx, { ...line, action: 'quota-remove', target: null, detail: { kind, username } });
          return;
        }
        const { numInsertedOrUpdatedRows } = await trx
          .insertInto('quotas')
          .values({ username, kind, value })
          .onConflict((conflict) =>
            conflict.columns(['username', 'kind']).doUpdateSet({ value }).where('quotas.value', '<>', value),
          )
          .executeTakeFirstOrThrow();
        if (numInsertedOrUpdatedRows)
          await audit(trx, { ...line, action: 'quota', target: null, detail: { kind, username, value } });
      }),
  };
}
