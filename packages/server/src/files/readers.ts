import { sameLayer, thresholdsOf } from '@mapstudio/core';
import type { FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import type { createCatalogue } from '../catalogue/store.ts';
import { accessOf } from '../definitions/access.ts';
import { ApiFailure } from '../failure.ts';

type Asking = Pick<FastifyRequest, 'user' | 'log' | 'readLayers'>;
export type Readers = ReturnType<typeof createReaders>;

/**
 * Who opens the editions of an infographic, and their files (ADR-46). Its owner, always. A person it is shared with,
 * when they read each layer of the edition themselves and none is protected today: the figures were computed with the
 * rights of its owner.
 */
export function createReaders(
  { database }: Pick<Dependencies, 'database'>,
  catalogue: Pick<ReturnType<typeof createCatalogue>, 'protection'>,
) {
  async function isOwner({ user }: Asking, definition: string): Promise<boolean> {
    const access = await accessOf(database, user, definition);
    if (!access) throw new ApiFailure('not-found');
    return access === 'own';
  }

  /** Whether each edition opens, or `only` this one. `not-found` for a person who does not reach the infographic. */
  return async (
    request: Asking,
    definition: string,
    only?: string,
  ): Promise<(edition: string) => boolean> => {
    if (await isOwner(request, definition)) return () => true;
    let asking = database
      .selectFrom('editions')
      .select(['id', 'sources'])
      .where('definition_id', '=', definition)
      // Nobody can say which layers the picture of a map shows: `sources` does not name them.
      .where(sql<boolean>`not jsonb_path_exists(definition, '$.pages[*].blocks[*] ? (@.type == "map")')`);
    if (only) asking = asking.where('id', '=', only);
    const [rows, { indicators, isWhole }] = await Promise.all([
      asking.execute(),
      catalogue.protection(new Set(), request.log),
    ]);
    const closed = thresholdsOf(indicators);
    const editions = rows.filter(
      ({ sources }) =>
        sources.length === 0 ||
        (isWhole && !sources.some((source) => closed.some(({ layer }) => sameLayer(layer, source)))),
    );
    const readable = await request.readLayers(editions.flatMap(({ sources }) => sources));
    const open = new Set(
      editions.filter(({ sources }) => sources.every((source) => readable.has(source))).map(({ id }) => id),
    );
    // The layers took their time: the infographic may have been withdrawn since, or given to this person.
    if (await isOwner(request, definition)) return () => true;
    return (edition) => open.has(edition);
  };
}
