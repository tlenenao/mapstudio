import { sameLayer, thresholdsOf } from '@mapstudio/core';
import type { FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import type { createCatalogue } from '../catalogue/store.ts';
import { accessOf } from '../definitions/access.ts';
import { ApiFailure } from '../failure.ts';
import type { Reading } from './sources.ts';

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

  /**
   * What each edition is to this person, or `only` this one: `refused` if one of its layers is, `unknown` if one did
   * not answer. `not-found` for a person who does not reach the infographic.
   */
  return async (
    request: Asking,
    definition: string,
    only?: string,
  ): Promise<(edition: string) => Reading> => {
    if (await isOwner(request, definition)) return () => 'read';
    let asking = database
      .selectFrom('editions')
      .select(['id', 'sources'])
      .where('definition_id', '=', definition)
      // Nobody can say which layers the picture of a map shows: `sources` does not name them.
      .where(sql<boolean>`not jsonb_path_exists(definition, '$.pages[*].blocks[*] ? (@.type == "map")')`);
    if (only) asking = asking.where('id', '=', only);
    const rows = await asking.execute();
    const found = await request.readLayers(rows.flatMap(({ sources }) => sources));
    // The layers took their time: since then, one may be protected, and the infographic withdrawn, or given to this
    // person.
    const { indicators, isWhole } = await catalogue.protection(new Set(), request.log);
    if (await isOwner(request, definition)) return () => 'read';
    const closed = thresholdsOf(indicators);
    const readingOf = (source: string): Reading =>
      isWhole && !closed.some(({ layer }) => sameLayer(layer, source))
        ? (found.get(source) ?? 'refused')
        : 'refused';
    const readings = new Map(
      rows.map(({ id, sources }): [string, Reading] => {
        const all = sources.map(readingOf);
        return [id, all.find((one) => one === 'refused') ?? all.find((one) => one === 'unknown') ?? 'read'];
      }),
    );
    return (edition) => readings.get(edition) ?? 'refused';
  };
}

/** Throws unless the edition opens. */
export function requireRead(reading: Reading): void {
  if (reading === 'refused') throw new ApiFailure('no-source-access');
  if (reading === 'unknown') throw new ApiFailure('unavailable', { reason: 'LAYERS_UNKNOWN' });
}
