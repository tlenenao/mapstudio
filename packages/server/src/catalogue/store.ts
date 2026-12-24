import {
  type CatalogueContent,
  type CatalogueEntry,
  type CatalogueKind,
  catalogueContentSchemas,
  type Indicator,
} from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { type Kysely, type Selectable, sql, type Transaction } from 'kysely';
import type { z } from 'zod';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';

type Row = Omit<Selectable<Database['catalogue_entries']>, 'owner' | 'created_by'>;
const COLUMNS = ['kind', 'id', 'version', 'content', 'retired', 'created_at'] as const;

/** Null: written by another version of the service, or by hand. */
function entryOf<K extends CatalogueKind>(
  kind: K,
  { id, version, retired, created_at, content }: Row,
  log: FastifyBaseLogger,
): CatalogueEntry<CatalogueContent[K]> | null {
  // TypeScript does not relate a schema chosen by a generic kind to the content of that kind.
  const schema = catalogueContentSchemas[kind] as unknown as z.ZodType<CatalogueContent[K]>;
  const result = schema.safeParse(content);
  if (result.success)
    return { kind, id, version, retired, createdAt: created_at.toISOString(), content: result.data };
  log.error({ kind, id, version }, 'unreadable entry of the catalogue');
  return null;
}

export function createCatalogue({ database, now }: { database: Kysely<Database>; now: () => Date }) {
  // One writer at a time for the whole catalogue: publications are rare, and readers do not wait.
  const writing = <T>(write: (trx: Transaction<Database>) => Promise<T>) =>
    database.transaction().execute(async (trx) => {
      await sql`lock table catalogue_entries in share row exclusive mode`.execute(trx);
      return write(trx);
    });
  /** The last version. That of the base, or a conflict. */
  async function lastOf(trx: Transaction<Database>, kind: CatalogueKind, id: string, base: number | null) {
    const last = await trx
      .selectFrom('catalogue_entries')
      .select(['version', 'retired'])
      .where('kind', '=', kind)
      .where('id', '=', id)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (last && last.version !== base) throw new ApiFailure('conflict', { revision: last.version });
    return last;
  }

  return {
    /** The last version of each entry of the organisation. */
    async list<K extends CatalogueKind>(kind: K, log: FastifyBaseLogger) {
      const rows = await database
        .selectFrom('catalogue_entries')
        .distinctOn('id')
        .select(COLUMNS)
        .where('kind', '=', kind)
        .where('owner', 'is', null)
        .orderBy('id')
        .orderBy('version', 'desc')
        .execute();
      return rows.flatMap((row) => entryOf(kind, row, log) ?? []);
    },

    async read(kind: CatalogueKind, id: string, version: number, log: FastifyBaseLogger) {
      const row = await database
        .selectFrom('catalogue_entries')
        .select(COLUMNS)
        .where('kind', '=', kind)
        .where('id', '=', id)
        .where('version', '=', version)
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      const entry = entryOf(kind, row, log);
      if (!entry) throw new ApiFailure('unavailable', { reason: 'CATALOGUE_CONTENT' });
      return entry;
    },

    publish: (
      user: User,
      kind: CatalogueKind,
      base: number | null,
      content: CatalogueContent[CatalogueKind],
    ): Promise<void> =>
      writing(async (trx) => {
        const { id, version } = content;
        const last = await lastOf(trx, kind, id, base);
        // Nothing is ever deleted: the person changed the identifier of an entry.
        if (!last && base !== null) throw new ApiFailure('invalid', { path: '/content/id' });
        await trx
          .insertInto('catalogue_entries')
          .values({
            ...{ kind, id, version, content: JSON.stringify(content), retired: last?.retired ?? false },
            ...{ created_by: user.username, created_at: now() },
          })
          .execute();
      }),

    /** Of the whole entry. Its versions stay readable. */
    retire: (kind: CatalogueKind, id: string, base: number, retired: boolean): Promise<void> =>
      writing(async (trx) => {
        if (!(await lastOf(trx, kind, id, base))) throw new ApiFailure('not-found');
        await trx
          .updateTable('catalogue_entries')
          .set({ retired })
          .where('kind', '=', kind)
          .where('id', '=', id)
          .execute();
      }),

    /** `read`: only called when the catalogue is empty. */
    seed: (read: () => Indicator[]): Promise<void> =>
      writing(async (trx) => {
        if (await trx.selectFrom('catalogue_entries').select('id').limit(1).executeTakeFirst()) return;
        for (const content of read())
          await trx
            .insertInto('catalogue_entries')
            .values({
              ...{ kind: 'indicator', id: content.id, version: content.version, retired: false },
              ...{ content: JSON.stringify(content), created_at: now() },
            })
            // The same reference twice in the file: the first one counts, as it always did.
            .onConflict((conflict) => conflict.doNothing())
            .execute();
      }),
  };
}
