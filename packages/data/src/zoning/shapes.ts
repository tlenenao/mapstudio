import type { Entity, ZoneShapes, Zoning } from '@mapstudio/core';
import { MAX_ZONES } from '@mapstudio/core/schema';
import type { LayerCapabilities } from '../planner/capabilities.ts';
import { DataError, entityCondition, type PlannedQuery } from '../planner/plan.ts';
import { cellOf, countOf, NONE, OTHERS } from '../runtime/compute.ts';
import { isCut, type Json, objectOf, type Room, type Send } from '../runtime/request.ts';
import { broader, inside, pathTo, type ZoningRows } from './reference.ts';

type Zone = ZoneShapes['zones'][number];
type Ring = Zone['rings'][number];

const MAX_BYTES = 5 * 2 ** 20;
// Under 0.1 mm on a map 200 mm wide.
const STEPS = 2000;

const tooDetailed = () => new DataError('refused', 'too-detailed');

/** The zones whose `field` holds one of the codes. */
export type Aim = { field: string; codes: readonly string[] };
/**
 * The zones to draw for an entity: those that it holds, or the one that it is or that holds it. `around`: this one
 * among its neighbours, to show where it is. Null: all of them.
 */
export async function aimOf(
  zoning: Zoning,
  within: Entity | null,
  around: boolean,
  zonings: readonly Zoning[],
  tablesOf: (path: readonly Zoning[]) => Promise<ZoningRows>,
): Promise<Aim | null> {
  if (!within) return null;
  const { codeField, parent } = zoning;
  const down = pathTo(zoning.id, within.level, zonings);
  if (down?.length && parent) {
    const above = down.slice(1);
    const holders = above.length > 0 && inside(within.code, above, await tablesOf(above));
    return { field: parent.field, codes: holders ? holders.map(({ code }) => code) : [within.code] };
  }
  const up = pathTo(within.level, zoning.id, zonings);
  if (!up) return null;
  const own = up.length > 0 ? broader(within, zoning.id, zonings, await tablesOf(up)) : within;
  if (!own) return null;
  if (!around) return { field: codeField, codes: [own.code] };
  const holder = parent && broader(own, parent.zoning, zonings, await tablesOf([zoning]));
  return parent && holder && { field: parent.field, codes: [holder.code] };
}

/** Null: one of its rings cannot be drawn. The rest of the zone alone would be a wrong contour. */
function ringsOf(geometry: Json): Ring[] | null {
  const { rings, curveRings } = geometry;
  if (!Array.isArray(rings) || curveRings !== undefined) return null;
  const read = rings.map((ring: unknown): Ring | null => {
    if (!Array.isArray(ring) || ring.length < 4) return null;
    const points = ring.map((point: unknown): Ring[number] =>
      Array.isArray(point) ? [point[0], point[1]] : [Number.NaN, 0],
    );
    const [first, last] = [points[0], points.at(-1)];
    const isClosed = first?.[0] === last?.[0] && first?.[1] === last?.[1];
    return isClosed && points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) ? points : null;
  });
  return read.every((ring) => ring !== null) ? read : null;
}

/** How far a contour may be moved, in the unit of the answer. Nothing without a usable extent. */
function detailOf(extent: Json): PlannedQuery['params'] {
  const { xmin, ymin, xmax, ymax } = extent;
  const offset = Math.max(Number(xmax) - Number(xmin), Number(ymax) - Number(ymin)) / STEPS;
  if (!(offset > 0 && offset < Number.POSITIVE_INFINITY)) return {};
  const digits = Math.min(15, Math.max(0, 1 - Math.floor(Math.log10(offset))));
  return { maxAllowableOffset: String(offset), geometryPrecision: String(digits) };
}

/** The only reading of contours: in the layer of a zoning, never in that of the data. */
export async function readShapes(
  { zoning, aim, projection }: { zoning: Zoning; aim: Aim | null; projection: number | null },
  layer: LayerCapabilities,
  common: PlannedQuery['params'],
  ask: (params: PlannedQuery['params'], room: Room) => ReturnType<Send>,
): Promise<ZoneShapes> {
  const { codeField, nameField } = zoning;
  const { fields, objectIdField } = layer;
  if (![codeField, nameField, aim?.field ?? codeField].every((field) => fields.has(field)))
    throw new DataError('refused', 'unknown-field');
  const none = { zoning: zoning.id, zones: [] };
  if (aim?.codes.length === 0) return none;
  const conditions = aim?.codes.map((code) => entityCondition(aim.field, fields.get(aim.field), code));
  if (conditions?.includes(null)) throw new DataError('refused', 'unknown-zoning');

  const room: Room = { left: MAX_BYTES };
  const send = (params: PlannedQuery['params']) =>
    ask(params, room).catch((error) => {
      throw room.left < 0 ? tooDetailed() : error;
    });
  const params = {
    ...common,
    ...(conditions && { where: `(${conditions.join(' OR ')})` }),
    ...(projection !== null && { outSR: String(projection) }),
  };
  const found = await send({ ...params, returnCountOnly: 'true', returnExtentOnly: 'true' });
  const expected = countOf({ count: found.count as number }, 'count');
  if (expected > MAX_ZONES) throw tooDetailed();
  if (expected === 0) return none;

  const zones: Zone[] = [];
  const ids = new Set<unknown>();
  for (let more = true; more; ) {
    const page = await send({
      ...params,
      ...detailOf(objectOf(found.extent)),
      ...{ returnGeometry: 'true', returnTrueCurves: 'false' },
      outFields: [...new Set([objectIdField, codeField, nameField])].join(','),
      ...(layer.orderBy && { orderByFields: objectIdField }),
      ...(zones.length > 0 && { resultOffset: String(zones.length) }),
    });
    if (!Array.isArray(page.features)) throw new DataError('unexpected');
    for (const feature of page.features) {
      const { attributes, geometry } = objectOf(feature);
      const row = objectOf(attributes) as Parameters<typeof cellOf>[0];
      const id = cellOf(row, objectIdField);
      ids.add(id);
      const code = String(cellOf(row, codeField) ?? '');
      // It has a place, but no data can be its own: these codes are those of the groups without a zone.
      const isNamed = code.trim() !== '' && code !== NONE && code !== OTHERS;
      zones.push({
        code: isNamed ? code : `__zone ${id}__`,
        name: String(cellOf(row, nameField) ?? '').trim() || code,
        // Without rings, a zone is told as one that cannot be drawn.
        rings: ringsOf(objectOf(geometry)) ?? [],
      });
    }
    more = isCut(page);
    if (more && !layer.pagination) throw new DataError('refused', 'no-pagination');
    if (more && page.features.length === 0) throw new DataError('unexpected');
    if (ids.size < zones.length || zones.length > expected) throw new DataError('changed');
  }
  // Some layers cut a list without saying so.
  if (zones.length !== expected) throw new DataError('changed');
  return { zoning: zoning.id, zones };
}
