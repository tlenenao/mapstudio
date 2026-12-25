import type { Entity } from '@mapstudio/core';
import { DataError } from '@mapstudio/data';
import type { EntityPlace } from '../page/maps.ts';
import type { MapSession } from './open.ts';

// Web Mercator, that every web map knows how to go to.
const WKID = 3857;
// Its layer cannot answer: asking again would change nothing.
const refused = (error: unknown): null => {
  if (error instanceof DataError && error.code === 'refused') return null;
  throw error;
};
/** Where the entity of a page is, for its maps: they are framed on it, and show it among its neighbours. */
export async function placeOf(
  { data, settings: { zonings, projection } }: MapSession,
  entity: Entity,
  signal: AbortSignal,
): Promise<EntityPlace> {
  const zoning = zonings.find(({ id }) => id === entity.level);
  if (!zoning?.hasShapes) return { entity, status: 'ready', area: null, shapes: null };
  try {
    const [area, shapes] = await Promise.all([
      data.extent(zoning, entity, WKID, signal).catch(refused),
      data.shapes(zoning, entity, projection ?? WKID, signal, true).catch(refused),
    ]);
    return { entity, status: 'ready', area: area && { ...area, wkid: WKID }, shapes };
  } catch {
    return { entity, status: 'failed' };
  }
}
