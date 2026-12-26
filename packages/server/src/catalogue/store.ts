import {
  type CatalogueContent,
  type CatalogueEntry,
  type CatalogueKind,
  CHARTER_SKIN,
  type Charter,
  catalogueContentSchemas,
  type Indicator,
  type LayerPolicy,
  OWN_SKIN,
  protectedLayers,
  readersOf,
  type Skin,
  sameExactAddress,
  thresholdsOf,
} from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { type Kysely, type Selectable, sql, type Transaction } from 'kysely';
import type { z } from 'zod';
import { ConfigurationError } from '../config.ts';
import type { Database } from '../database.ts';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { User } from '../identity.ts';

type Row = Omit<Selectable<Database['catalogue_entries']>, 'owner' | 'created_by'>;
const OWN_SKINS = 20;
// With those that the person took away: the infographics made with them still read them.
const ALL_OWN_SKINS = 200;
// Instead of the name that a person gave to their skin, which may tell something of their work.
const UNNAMED = 'Habillage personnel';
const COLUMNS = ['kind', 'id', 'version', 'content', 'retired', 'created_at'] as const;

export function createCatalogue({ database, now }: { database: Kysely<Database>; now: () => Date }) {
  // Named in the log once, not at each request.
  const unreadable = new Set<string>();
  /** Its content is null when another version of the service wrote it, or a person by hand. */
  function entryOf<K extends CatalogueKind>(
    kind: K,
    { id, version, retired, created_at, content }: Row,
    log: FastifyBaseLogger,
  ): CatalogueEntry<CatalogueContent[K]> {
    const entry = { kind, id, version, retired, createdAt: created_at.toISOString() };
    // TypeScript does not relate a schema chosen by a generic kind to the content of that kind.
    const schema = catalogueContentSchemas[kind] as unknown as z.ZodType<CatalogueContent[K]>;
    const { data } = schema.safeParse(content);
    if (data?.id === id && data.version === version) return { ...entry, content: data };
    const key = `${kind}/${id}/${version}`;
    if (!unreadable.has(key)) log.error({ kind, id, version }, 'unreadable entry of the catalogue');
    unreadable.add(key);
    return { ...entry, content: null };
  }
  /** The last version of each entry of the organisation. */
  async function latest(kind?: CatalogueKind, db: Kysely<Database> = database) {
    let query = db
      .selectFrom('catalogue_entries')
      .distinctOn(['kind', 'id'])
      .select(COLUMNS)
      .where('owner', 'is', null);
    if (kind) query = query.where('kind', '=', kind);
    // The primary key, read backwards.
    const rows = await query
      .orderBy('kind', 'desc')
      .orderBy('id', 'desc')
      .orderBy('version', 'desc')
      .execute();
    return rows.reverse();
  }
  /** Of every version of every indicator, only what `readersOf` reads: a history may be long. */
  async function published(): Promise<unknown[]> {
    const rows = await database
      .selectFrom('catalogue_entries')
      .select(
        sql<unknown>`jsonb_build_object('id', id, 'name', content->'name', 'source', content->'source', 'references',
          coalesce(content->'references', '[]')) || case when content ? 'disclosureThreshold'
          then jsonb_build_object('disclosureThreshold', content->'disclosureThreshold') else '{}' end`.as(
          'content',
        ),
      )
      .distinct()
      .where('kind', '=', 'indicator')
      .where('owner', 'is', null)
      .execute();
    return rows.map(({ content }) => content);
  }
  // One writer at a time for the whole catalogue: publications are rare, and readers do not wait.
  const writing = <T>(write: (trx: Transaction<Database>) => Promise<T>) =>
    database.transaction().execute(async (trx) => {
      await sql`lock table catalogue_entries in share row exclusive mode`.execute(trx);
      return write(trx);
    });
  /** The last version: that of the base, or a refusal. */
  async function lastOf(trx: Transaction<Database>, kind: CatalogueKind, id: string, base: number | null) {
    const last = await trx
      .selectFrom('catalogue_entries')
      .select(['version', 'retired'])
      .where('kind', '=', kind)
      .where('id', '=', id)
      .where('owner', 'is', null)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (last && last.version !== base) throw new ApiFailure('conflict', { revision: last.version });
    if (!last && base !== null) throw new ApiFailure('not-found');
    return last;
  }

  /** One offered policy for each address: of two, nobody could say which one counts. */
  async function refuseTwin(trx: Transaction<Database>, id: string, layer?: string) {
    const offered = (await latest('layer-policy', trx)).map((row) => ({
      ...row,
      layer: String((row.content as { layer?: unknown } | null)?.layer),
    }));
    const address = layer ?? offered.find((row) => row.id === id)?.layer ?? '';
    if (offered.some((row) => row.id !== id && !row.retired && sameExactAddress(row.layer, address)))
      throw new ApiFailure('invalid', { path: '/content/layer' });
  }

  const skinsOf = (db: Kysely<Database>, { username }: User) =>
    db.selectFrom('catalogue_entries').where('kind', '=', 'skin').where('owner', '=', username);
  const insertSkin = (trx: Transaction<Database>, { username }: User, skin: Skin, owner: string | null) =>
    trx.insertInto('catalogue_entries').values({
      ...{ kind: 'skin', id: skin.id, version: skin.version, content: JSON.stringify(skin), retired: false },
      ...{ owner, created_by: username, created_at: now() },
    });
  /** The name of a skin is only for its owner. */
  async function withoutName<T extends CatalogueEntry<CatalogueContent[CatalogueKind]>>(
    user: User,
    entry: T,
  ) {
    if (entry.kind !== 'skin' || !entry.id.startsWith(OWN_SKIN)) return entry;
    const own = await skinsOf(database, user).select('id').where('id', '=', entry.id).executeTakeFirst();
    return own ? entry : { ...entry, content: { ...entry.content, name: UNNAMED } };
  }

  /** As it was published: `thresholds` says what applies since. */
  async function read(kind: CatalogueKind, id: string, version: number, log: FastifyBaseLogger) {
    const row = await database
      .selectFrom('catalogue_entries')
      .select(COLUMNS)
      .where('kind', '=', kind)
      .where('id', '=', id)
      .where('version', '=', version)
      .executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    const entry = entryOf(kind, row, log);
    // A page that waits for its skin must know that this one will not come.
    if (!entry.content)
      throw new ApiFailure(kind === 'skin' ? 'unreadable' : 'unavailable', { reason: 'CATALOGUE_CONTENT' });
    return entry;
  }

  return {
    withoutName,
    /** Those that this person imported and still offers to themselves, the oldest first. */
    async ownSkins(user: User, log: FastifyBaseLogger): Promise<Skin[]> {
      const rows = await skinsOf(database, user)
        .select(COLUMNS)
        .where('retired', '=', false)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.flatMap((row) => entryOf('skin', row, log).content ?? []);
    },
    addOwn: (user: User, skin: Skin): Promise<void> =>
      writing(async (trx) => {
        const { offered, all } = await skinsOf(trx, user)
          .select([
            sql<number>`count(*) filter (where not retired)::int`.as('offered'),
            sql<number>`count(*)::int`.as('all'),
          ])
          .executeTakeFirstOrThrow();
        if (offered >= OWN_SKINS || all >= ALL_OWN_SKINS) throw new ApiFailure('quota');
        await insertSkin(trx, user, skin, user.username).execute();
      }),
    /** The infographics that have it keep it. */
    async retireOwn({ username }: User, id: string): Promise<void> {
      const { numUpdatedRows } = await database
        .updateTable('catalogue_entries')
        .set({ retired: true })
        .where('kind', '=', 'skin')
        .where('id', '=', id)
        .where('owner', '=', username)
        .executeTakeFirst();
      if (numUpdatedRows === 0n) throw new ApiFailure('not-found');
    },
    /** Writes a copy for the whole organisation, or offers it again once retired. Offered already: a conflict. */
    async promote(user: User, id: string, log: FastifyBaseLogger): Promise<Skin> {
      if (!id.startsWith(OWN_SKIN)) throw new ApiFailure('not-found');
      const { content } = await withoutName(user, await read('skin', id, 1, log));
      const skin = { ...(content as Skin), id: `skin-${id.slice(OWN_SKIN.length)}` };
      await writing(async (trx) => {
        const { numInsertedOrUpdatedRows } = await insertSkin(trx, user, skin, null)
          .onConflict((conflict) => conflict.doNothing())
          .executeTakeFirstOrThrow();
        if (numInsertedOrUpdatedRows === 1n) return;
        const { numUpdatedRows } = await trx
          .updateTable('catalogue_entries')
          .set({ retired: false })
          .where('kind', '=', 'skin')
          .where('id', '=', skin.id)
          .where('retired', '=', true)
          .executeTakeFirst();
        if (numUpdatedRows === 0n) throw new ApiFailure('conflict');
      });
      return skin;
    },
    /** That of the deployment, until a person publishes one. A change in the file is a new version. */
    seedCharter: (charter: Charter): Promise<void> =>
      writing(async (trx) => {
        const last = await trx
          .selectFrom('catalogue_entries')
          .select([
            ...(['version', 'retired', 'created_by'] as const),
            sql<boolean>`content -> 'charter' = ${JSON.stringify(charter)}::jsonb`.as('same'),
          ])
          .where('kind', '=', 'skin')
          .where('id', '=', CHARTER_SKIN)
          .orderBy('version', 'desc')
          .limit(1)
          .executeTakeFirst();
        if (last && (last.same || last.created_by !== null)) return;
        const version = (last?.version ?? 0) + 1;
        const skin: Skin = {
          ...{ id: CHARTER_SKIN, version, name: 'Charte de l’organisation', base: 'institutional', charter },
        };
        await trx
          .insertInto('catalogue_entries')
          .values({
            ...{ kind: 'skin', id: skin.id, version, content: JSON.stringify(skin) },
            ...{ retired: last?.retired ?? false, created_at: now() },
          })
          .execute();
      }).catch((error) => {
        throw new Error(`Writing the charter failed: ${reasonOf(error)}`);
      }),

    list: async (kind: CatalogueKind, log: FastifyBaseLogger) =>
      (await latest(kind)).map((row) => entryOf(kind, row, log)),

    /** What the settings offer: neither retired nor unreadable. */
    async offered(log: FastifyBaseLogger) {
      const [rows, versions] = await Promise.all([latest(), published()]);
      const of = <K extends CatalogueKind>(kind: K): CatalogueContent[K][] =>
        rows.flatMap((row) => {
          if (row.kind !== kind || row.retired) return [];
          const { content } = entryOf(kind, row, log);
          return content ? [content] : [];
        });
      return {
        subjects: of('subject'),
        indicators: of('indicator'),
        skins: of('skin'),
        policies: of('layer-policy'),
        thresholds: thresholdsOf(versions),
        protectedLayers: protectedLayers(readersOf(versions)),
      };
    },

    read,

    /**
     * What decides the layers that a map may draw. `indicators`: every version, retired or not, as for the figures:
     * neither retiring one nor publishing another says anything of its small numbers. `isWhole`: false when the last
     * version of one, or one of `refs` (`repairs@3`), is missing or cannot be read: nobody can say what it protects.
     * An unreadable policy signs nothing: its layer is closed. `offered`: the indicators of the settings. `used`: those
     * of `refs` that can be read.
     */
    async protection(refs: ReadonlySet<string>, log: FastifyBaseLogger) {
      const pairs = [...refs].map((ref) => ref.split('@'));
      const [rows, versions, used] = await Promise.all([
        latest(),
        published(),
        database
          .selectFrom('catalogue_entries')
          .select(COLUMNS)
          .where('kind', '=', 'indicator')
          .where(
            sql<boolean>`(id, version) in (select * from unnest(
              ${pairs.map(([id]) => id)}::text[], ${pairs.map(([, version]) => Number(version))}::int[]))`,
          )
          .execute(),
      ]);
      const read = [...rows.filter(({ kind }) => kind === 'indicator'), ...used];
      const isRead = read.every((row) => entryOf('indicator', row, log).content);
      const policies = rows
        .filter(({ kind, retired }) => kind === 'layer-policy' && !retired)
        .flatMap((row) => entryOf('layer-policy', row, log).content ?? []);
      const offered = rows
        .filter(({ kind, retired }) => kind === 'indicator' && !retired)
        .flatMap((row) => entryOf('indicator', row, log).content ?? []);
      const named = new Map(
        used.flatMap((row) => {
          const { content } = entryOf('indicator', row, log);
          return content ? [[`${row.id}@${row.version}` as string, content] as const] : [];
        }),
      );
      const isWhole = used.length === refs.size && isRead;
      return { indicators: readersOf(versions), policies, isWhole, offered, used: named };
    },

    /** Whether the entry is retired: publishing does not bring it back. */
    publish: (
      user: User,
      kind: CatalogueKind,
      base: number | null,
      content: CatalogueContent[CatalogueKind],
    ): Promise<boolean> =>
      writing(async (trx) => {
        const { id, version } = content;
        const retired = (await lastOf(trx, kind, id, base))?.retired ?? false;
        if (kind === 'layer-policy' && !retired) await refuseTwin(trx, id, (content as LayerPolicy).layer);
        await trx
          .insertInto('catalogue_entries')
          .values({
            ...{ kind, id, version, content: JSON.stringify(content), retired },
            ...{ created_by: user.username, created_at: now() },
          })
          .execute();
        return retired;
      }),

    /** Of the whole entry. Its versions stay readable. */
    retire: (kind: CatalogueKind, id: string, base: number, retired: boolean): Promise<void> =>
      writing(async (trx) => {
        await lastOf(trx, kind, id, base);
        if (kind === 'layer-policy' && !retired) await refuseTwin(trx, id);
        await trx
          .updateTable('catalogue_entries')
          .set({ retired })
          .where('kind', '=', kind)
          .where('id', '=', id)
          .where('owner', 'is', null)
          .execute();
      }),

    /** `read`: only called when the catalogue has no entry but skins. */
    seed: (read: () => Indicator[]): Promise<void> =>
      writing(async (trx) => {
        // Skins may come first: the charter of the deployment, and those of the persons.
        const known = trx.selectFrom('catalogue_entries').select('id').where('kind', '<>', 'skin').limit(1);
        if (await known.executeTakeFirst()) return;
        const indicators = read();
        if (indicators.length === 0) return;
        await trx
          .insertInto('catalogue_entries')
          .values(
            indicators.map((content) => ({
              ...{ kind: 'indicator', id: content.id, version: content.version, retired: false },
              ...{ content: JSON.stringify(content), created_at: now() },
            })),
          )
          // The same reference twice in the file: the first one counts, as it always did.
          .onConflict((conflict) => conflict.doNothing())
          .execute();
      }).catch((error) => {
        // Its message says what is wrong with the file, without a value. That of PostgreSQL could hold anything.
        if (error instanceof ConfigurationError) throw error;
        throw new Error(`Filling the catalogue failed: ${reasonOf(error)}`);
      }),
  };
}
