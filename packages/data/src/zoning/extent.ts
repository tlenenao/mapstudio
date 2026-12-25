import type { Entity, Zoning } from '@mapstudio/core';
import type { LayerCapabilities } from '../planner/capabilities.ts';
import { DataError, entityCondition, type PlannedQuery } from '../planner/plan.ts';
import { type Json, objectOf } from '../runtime/request.ts';

/** In the unit of the projection that was asked for. */
export type ZoneExtent = { xmin: number; ymin: number; xmax: number; ymax: number };

/** Where an entity is, without its contour. Refused: the layer of its zoning does not place it. */
export async function readExtent(
  { zoning, entity, wkid }: { zoning: Zoning; entity: Entity; wkid: number },
  { fields }: LayerCapabilities,
  common: PlannedQuery['params'],
  ask: (params: PlannedQuery['params']) => Promise<Json>,
): Promise<ZoneExtent> {
  const { codeField } = zoning;
  if (!fields.has(codeField)) throw new DataError('refused', 'unknown-field');
  const where = entityCondition(codeField, fields.get(codeField), entity.code);
  if (where === null) throw new DataError('refused', 'unknown-zoning');
  const returned = { returnExtentOnly: 'true', returnCountOnly: 'true' };
  const { xmin, ymin, xmax, ymax } = objectOf(
    (await ask({ ...common, ...returned, where: `(${where})`, outSR: String(wkid) })).extent ?? {},
  );
  const isPlaced = [xmin, ymin, xmax, ymax].every(
    (side) => typeof side === 'number' && Number.isFinite(side),
  );
  // Nobody has this code, or it has no contour: the layer answers « NaN ».
  if (!isPlaced) throw new DataError('refused', 'unknown-zoning');
  return { xmin, ymin, xmax, ymax } as ZoneExtent;
}
