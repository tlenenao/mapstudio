import {
  DefinitionError,
  isDue,
  isRolling,
  parseDefinition,
  type Refresh,
  refreshSchema,
} from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import type { User } from '../identity.ts';

const MAX_ITEMS = 50;

export function createDue({ database, config, now }: Pick<Dependencies, 'database' | 'config' | 'now'>) {
  const dayOf = (moment: Date) =>
    Temporal.Instant.fromEpochMilliseconds(moment.getTime())
      .toZonedDateTimeISO(config.timeZone)
      .toPlainDate()
      .toString();

  /** Those of the person alone, even once infographics are shared: a refresh is its owner's. */
  return async (user: User, log: FastifyBaseLogger): Promise<Refresh[]> => {
    // Without the definitions: together, they would not fit in the memory.
    const rows = await database
      .selectFrom('definitions as d')
      .leftJoinLateral(
        (from) =>
          from
            .selectFrom('editions')
            .select(['id as edition', 'created_at as frozen_at'])
            .whereRef('definition_id', '=', 'd.id')
            .orderBy('created_at', 'desc')
            .limit(1)
            .as('last'),
        (join) => join.onTrue(),
      )
      .select(['d.id', 'd.title', 'd.created_at', 'last.edition', 'last.frozen_at'])
      .select(sql<string | null>`d.definition #>> '{refresh,every}'`.as('every'))
      .where('d.owner', '=', user.username)
      .where('d.deleted_at', 'is', null)
      // `null` in the JSON: never. Nothing at all: a definition that cannot be read, told below.
      .where(sql<boolean>`d.definition #> '{refresh,every}' is distinct from 'null'::jsonb`)
      .orderBy(sql`coalesce(last.frozen_at, d.created_at)`)
      .orderBy('d.id')
      .execute();
    const today = dayOf(now());
    const items: Refresh[] = [];
    for (const row of rows) {
      const { id, title, created_at, edition, frozen_at } = row;
      if (items.length === MAX_ITEMS) break;
      const last = dayOf(frozen_at ?? created_at);
      // Most are not due, and need no reading.
      const asked = refreshSchema.shape.every.safeParse(row.every);
      if (asked.success && !isDue(asked.data, last, today)) continue;
      const stored = await database
        .selectFrom('definitions')
        .select('definition')
        .where('id', '=', id)
        .executeTakeFirst();
      if (!stored) continue;
      try {
        const { refresh, parameters } = parseDefinition(stored.definition);
        const { every } = refresh;
        if (!every || !isDue(every, last, today)) continue;
        const lastEdition = edition && frozen_at ? { id: edition, createdAt: frozen_at.toISOString() } : null;
        items.push({ id, title, every, lastEdition, isRolling: isRolling(parameters.period) });
      } catch (error) {
        if (!(error instanceof DefinitionError)) throw error;
        log.error({ definition: id }, 'unreadable definition');
      }
    }
    return items;
  };
}
