import { createHash } from 'node:crypto';
import type { AssetResponse } from '@mapstudio/core';
import { type Kysely, sql } from 'kysely';
import type { AssetType, Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import type { QuotaStore } from '../quotas/store.ts';

const MAX_ASSETS = 200;
const MB = 1024 * 1024;
// The driver receives bytes as a text twice as long: a page of 20 images, each in one piece, would not fit in the
// memory of the service. Nor would 20 pieces of 512 KB beside two exports: scripts/pdf-checks/run.mjs measures it.
const PIECE = 64 * 1024;

/** Already clean: see `routes.ts`. */
export type NewAsset = { type: AssetType; width: number; height: number; bytes: Buffer };

export function createAssets({
  database,
  now,
  newId,
  quotas,
}: {
  database: Kysely<Database>;
  now: () => Date;
  newId: () => string;
  quotas: QuotaStore;
}) {
  /** Refuses one more image of this size. */
  async function requireRoom(user: User, size: number, db: Kysely<Database>): Promise<void> {
    const { count, total } = await db
      .selectFrom('assets')
      .select([
        sql<number>`count(*)::int`.as('count'),
        sql<number>`coalesce(sum(octet_length(bytes)), 0)::float8`.as('total'),
      ])
      .where('owner', '=', user.username)
      .executeTakeFirstOrThrow();
    const room = (await quotas.of(user.username, 'storage-mb', db)) * MB;
    if (count >= MAX_ASSETS) throw new ApiFailure('asset-count');
    if (total + size > room) throw new ApiFailure('asset-quota');
  }

  return {
    /** The same image gives the same identifier. */
    add: (user: User, { type, width, height, bytes }: NewAsset): Promise<AssetResponse> =>
      database.transaction().execute(async (trx) => {
        // One at a time for each person: two sent together would both take the last place.
        await sql`select pg_advisory_xact_lock(hashtextextended(${`assets/${user.username}`}, 0))`.execute(
          trx,
        );
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const known = await trx
          // Used again: from here on, the purge can no longer delete it.
          .updateTable('assets')
          .set({ unused_since: null })
          .where('owner', '=', user.username)
          .where('sha256', '=', sha256)
          .returning(['id', 'width', 'height'])
          .executeTakeFirst();
        if (known) return known;
        await requireRoom(user, bytes.length, trx);
        const id = newId();
        await trx
          .insertInto('assets')
          .values({ id, owner: user.username, type, width, height, bytes, sha256, created_at: now() })
          .execute();
        return { id, width, height };
      }),

    /** That of another person does not exist, unless it is the logo of a skin of the organisation. */
    async find(user: User, id: string): Promise<{ type: AssetType; size: number }> {
      const row = await database
        .selectFrom('assets')
        .select(['type', 'unused_since', sql<number>`octet_length(bytes)`.as('size')])
        .where('id', '=', id)
        .where(
          sql<boolean>`(owner = ${user.username} or exists (select from catalogue_entries as skin
            where skin.kind = 'skin' and skin.owner is null and skin.content ->> 'logo' = ${id}::text))`,
        )
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      const { unused_since, ...asset } = row;
      // Someone looks at it: perhaps in a draft that has not reached the service yet.
      if (unused_since)
        await database.updateTable('assets').set({ unused_since: null }).where('id', '=', id).execute();
      return asset;
    },

    /** After `find`, which checks the person. Its bytes never change. */
    async *pieces(id: string, size: number): AsyncGenerator<Buffer> {
      for (let start = 1; start <= size; start += PIECE) {
        const { piece } = await database
          .selectFrom('assets')
          .select(sql<Buffer>`substring(bytes from ${start}::int for ${PIECE}::int)`.as('piece'))
          .where('id', '=', id)
          .executeTakeFirstOrThrow();
        yield piece;
      }
    },
  };
}
