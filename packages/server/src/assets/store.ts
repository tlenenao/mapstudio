import { createHash } from 'node:crypto';
import type { AssetResponse } from '@mapstudio/core';
import { type Kysely, sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { AssetType, Database } from '../database.ts';
import { reachable } from '../definitions/access.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import { readable } from '../models/access.ts';
import type { QuotaStore } from '../quotas/store.ts';

const MAX_ASSETS = 200;
const MB = 1024 * 1024;
// The driver receives bytes as a text twice as long: a page of 20 images, each in one piece, would not fit in the
// memory of the service. Nor would 20 pieces of 512 KB beside two exports: scripts/pdf-checks/run.mjs measures it.
const PIECE = 64 * 1024;

/** What names images: whoever reaches it sees those that their own owner put in it. */
export type Place = { in: 'definition' | 'model'; id: string };
const PLACES = {
  definition: { table: 'definition_assets', key: 'definition_id' },
  model: { table: 'model_assets', key: 'model_id' },
} as const;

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

  // One at a time for each person: two sent together would both take the last place.
  const holdImages = ({ username }: User, trx: Kysely<Database>) =>
    sql`select pg_advisory_xact_lock(hashtextextended(${`assets/${username}`}, 0))`.execute(trx);
  const knownAs = ({ username }: User, sha256: string, trx: Kysely<Database>) =>
    trx
      // Used again: from here on, the purge can no longer delete it.
      .updateTable('assets')
      .set({ unused_since: null })
      .where('owner', '=', username)
      .where('sha256', '=', sha256)
      .returning(['id', 'width', 'height'])
      .executeTakeFirst();

  /** Its own owner put it there. */
  const attached = ({ in: kind, id }: Place) => {
    const { table, key } = PLACES[kind];
    return sql<boolean>`exists (select from ${sql.table(table)}
      where ${sql.ref(key)} = ${id}::uuid and asset_id = assets.id)`;
  };
  /**
   * Those of this person, and those that their own owner put in the infographic. Without this, naming the image of
   * someone else in an infographic would open it. The same for a model.
   */
  const imagesFor = (db: Kysely<Database>, user: User, { in: kind, id }: Place) => {
    const reached =
      kind === 'definition'
        ? reachable(db, user, id, 'read').select('definitions.id')
        : readable(db, user, id).select('models.id');
    return db
      .selectFrom('assets')
      .where(sql<boolean>`exists (${reached})`)
      .where(sql<boolean>`(assets.owner = ${user.username} or ${attached({ in: kind, id })})`);
  };

  return {
    /** This person puts these images there: whoever reads it may see those that are theirs. */
    async give(
      db: Kysely<Database>,
      user: User,
      { in: kind, id: place }: Place,
      named: readonly string[],
    ): Promise<void> {
      const ids = named.filter((id) => z.uuid().safeParse(id).success);
      if (ids.length === 0) return;
      const { table, key } = PLACES[kind];
      await sql`insert into ${sql.table(table)} (${sql.ref(key)}, asset_id)
        select ${place}::uuid, id from assets where owner = ${user.username} and id = any(${ids}::uuid[])
        order by id on conflict do nothing`.execute(db);
    },

    /** The same image gives the same identifier. */
    add: (user: User, { type, width, height, bytes }: NewAsset): Promise<AssetResponse> =>
      database.transaction().execute(async (trx) => {
        await holdImages(user, trx);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const known = await knownAs(user, sha256, trx);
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

    /** One that an infographic names, or a version of it, for whoever reads them. */
    async findIn(user: User, definition: string, id: string): Promise<{ type: AssetType; size: number }> {
      const row = await imagesFor(database, user, { in: 'definition', id: definition })
        .where('assets.id', '=', id)
        .where(
          sql<boolean>`exists (select from (select definition from definitions where id = ${definition}::uuid union all
              select definition from definition_versions where definition_id = ${definition}::uuid) as named
            where jsonb_path_exists(named.definition,
              '$.pages[*].blocks[*] ? (@.type == "image" && @.asset == $id)', jsonb_build_object('id', ${id}::text)))`,
        )
        .select(['assets.type', sql<number>`octet_length(bytes)`.as('size')])
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return row;
    },

    /** One that the last version of a model names, for whoever reads it: no other version is given. */
    async findInModel(user: User, model: string, id: string): Promise<{ type: AssetType; size: number }> {
      const row = await imagesFor(database, user, { in: 'model', id: model })
        .where('assets.id', '=', id)
        .where(
          sql<boolean>`${attached({ in: 'model', id: model })} and jsonb_path_exists(
              (select definition from model_versions where model_id = ${model}::uuid order by version desc limit 1),
              '$.pages[*].blocks[*] ? (@.type == "image" && @.asset == $id)', jsonb_build_object('id', ${id}::text))`,
        )
        .select(['assets.type', sql<number>`octet_length(bytes)`.as('size')])
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return row;
    },

    /**
     * Gives this person their own copy of the images of an infographic or a model, and tells the new identifier of each:
     * the same one when it is theirs. Those that it may not show are left out, those of this person too: someone else
     * named them there, and the copy would open them to its readers.
     */
    async copyTo(
      trx: Transaction<Database>,
      user: User,
      place: Place,
      named: readonly string[],
    ): Promise<Map<string, string>> {
      const copies = new Map<string, string>();
      const ids = named.filter((id) => z.uuid().safeParse(id).success);
      if (ids.length === 0) return copies;
      const images = await imagesFor(trx, user, place)
        .where('assets.id', 'in', ids)
        .where(attached(place))
        .select(['assets.id', 'assets.owner', 'assets.sha256'])
        .select(sql<number>`octet_length(bytes)`.as('size'))
        .execute();
      if (images.some(({ owner }) => owner !== user.username)) await holdImages(user, trx);
      for (const { id, owner, sha256, size } of images) {
        if (owner === user.username) {
          copies.set(id, id);
          continue;
        }
        const known = await knownAs(user, sha256, trx);
        if (!known) await requireRoom(user, size, trx);
        const copy = known?.id ?? newId();
        // Inside the database: the bytes do not go through the service.
        if (!known)
          await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
            select ${copy}::uuid, ${user.username}, type, width, height, bytes, sha256, ${now()}::timestamptz
            from assets where id = ${id}::uuid`.execute(trx);
        copies.set(id, copy);
      }
      return copies;
    },

    /** After `find` or `findIn`, which check the person. Its bytes never change. */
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
