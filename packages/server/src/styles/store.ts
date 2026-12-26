import { type MapStyle, mapStyleSchema, type StyleList, sameExactAddress } from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';

// The newest ones, for one layer and one person.
const MAX_LISTED = 100;

export function createStyles({ database, now }: { database: Kysely<Database>; now: () => Date }) {
  // Named in the log once, not at each request.
  const unreadable = new Set<string>();

  // One writer at a time, as for the catalogue.
  const writing = <T>(write: (trx: Transaction<Database>) => Promise<T>) =>
    database.transaction().execute(async (trx) => {
      await sql`lock table map_styles in share row exclusive mode`.execute(trx);
      return write(trx);
    });
  const lastOf = (trx: Transaction<Database>, id: string) =>
    trx
      .selectFrom('map_styles')
      .select(['version', 'owner', 'retired'])
      .where('id', '=', id)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
  /** Refuses a style of someone else, or retired, as if it did not exist. */
  async function requireLast(trx: Transaction<Database>, user: User, id: string, base: number) {
    const last = await lastOf(trx, id);
    if (!last || last.owner !== user.username || last.retired) throw new ApiFailure('not-found');
    if (last.version !== base) throw new ApiFailure('conflict', { revision: last.version });
  }

  return {
    /** Those of the person, and those shared with one of their groups. */
    async list(user: User, layer: string, log: FastifyBaseLogger): Promise<StyleList> {
      // The last version first: a style that is shared no more does not come back by an older one.
      const latest = database
        .selectFrom('map_styles')
        .distinctOn('id')
        .select(['id', 'version', 'owner', 'layer', 'groups', 'retired', 'created_at'])
        .orderBy('id')
        .orderBy('version', 'desc')
        .as('latest');
      // ponytail: reads the address of every style that the person sees. A column with one form of it if they are many.
      const seen = await database
        .selectFrom(latest)
        .select(['id', 'version', 'owner', 'layer'])
        .where('retired', '=', false)
        .where((where) =>
          where.or([where('owner', '=', user.username), sql<boolean>`groups && ${user.groups}::text[]`]),
        )
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      const wanted = seen.filter((row) => sameExactAddress(row.layer, layer)).slice(0, MAX_LISTED);
      if (wanted.length === 0) return { items: [] };
      const rows = await database
        .selectFrom('map_styles')
        .select(['id', 'version', 'content'])
        .where(
          sql<boolean>`(id, version) in (select * from unnest(
            ${wanted.map(({ id }) => id)}::text[], ${wanted.map(({ version }) => version)}::int[]))`,
        )
        .execute();
      const contents = new Map(rows.map(({ id, content }) => [id, content]));
      return {
        items: wanted.flatMap(({ id, version, owner }) => {
          const { data: style } = mapStyleSchema.safeParse(contents.get(id));
          if (style?.id !== id || style.version !== version) {
            const key = `${id}/${version}`;
            if (!unreadable.has(key)) log.error({ id, version }, 'unreadable style');
            unreadable.add(key);
            return [];
          }
          const mine = owner === user.username;
          // The other groups of its author are not to be told.
          const groups = style.groups.filter((group) => mine || user.groups.includes(group));
          return [{ style: { ...style, groups }, mine, owner }];
        }),
      };
    },

    publish: (user: User, base: number | null, content: MapStyle): Promise<void> =>
      writing(async (trx) => {
        const { id, version, layer, groups } = content;
        if (base !== null) await requireLast(trx, user, id, base);
        else {
          const last = await lastOf(trx, id);
          if (last?.owner === user.username) throw new ApiFailure('conflict', { revision: last.version });
          if (last) throw new ApiFailure('invalid', { path: '/content/id' });
        }
        await trx
          .insertInto('map_styles')
          .values({
            ...{ id, version, owner: user.username, layer, groups, content: JSON.stringify(content) },
            ...{ retired: false, created_at: now() },
          })
          .execute();
      }),

    /** Of the whole style. An infographic keeps its own copy of what it took. */
    retire: (user: User, id: string, base: number): Promise<void> =>
      writing(async (trx) => {
        await requireLast(trx, user, id, base);
        await trx.updateTable('map_styles').set({ retired: true }).where('id', '=', id).execute();
      }),
  };
}
