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
    return {
      field: parent.field,
      codes: holders ? holders.map(({ code }) => code).filter(Boolean) : [within.code],
    };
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

/** How far a contour may be moved, in the unit of the answer. Null without a usable extent. */
function offsetOf({ xmin, ymin, xmax, ymax }: Json): number | null {
  const offset = Math.max(Number(xmax) - Number(xmin), Number(ymax) - Number(ymin)) / STEPS;
  return offset > 0 && offset < Number.POSITIVE_INFINITY ? offset : null;
}
function detailOf(offset: number | null): PlannedQuery['params'] {
  if (offset === null) return {};
  const digits = Math.min(15, Math.max(0, 1 - Math.floor(Math.log10(offset))));
  return { maxAllowableOffset: String(offset), geometryPrecision: String(digits) };
}

/** On a grid of this step. Unlike `maxAllowableOffset`, no server ignores it. */
const gridOf = (tolerance: number, extent: Json): PlannedQuery['params'] => ({
  quantizationParameters: JSON.stringify({ mode: 'view', originPosition: 'upperLeft', tolerance, extent }),
});
/** From steps of the grid, each one from the point before it, without those that a straight line goes through. */
function fromGrid(geometry: Json, transform: Json): Json {
  const { scale, translate } = transform as { scale?: number[]; translate?: number[] };
  if (!Array.isArray(geometry.rings) || !Array.isArray(scale) || !Array.isArray(translate)) return geometry;
  const [[width = Number.NaN, height = Number.NaN], [left = Number.NaN, top = Number.NaN]] = [
    scale,
    translate,
  ];
  const rings = (geometry.rings as number[][][]).map((steps) => {
    let [x, y] = [0, 0];
    return steps.flatMap(([dx = Number.NaN, dy = Number.NaN], i) => {
      [x, y] = [x + dx, y + dy];
      const next = steps[i + 1];
      if (i > 0 && next?.[0] === dx && next[1] === dy) return [];
      return [[left + x * width, top - y * height]];
    });
  });
  // The others are smaller than a step.
  return { ...geometry, rings: rings.filter((ring) => ring.length >= 4) };
}

/** The only reading of contours: in the layer of a zoning, never in that of the data. */
export async function readShapes(
  { zoning, aim, projection }: { zoning: Zoning; aim: Aim | null; projection: number | null },
  layer: LayerCapabilities,
  common: PlannedQuery['params'],
  ask: (params: PlannedQuery['params'], room: Room) => ReturnType<Send>,
): Promise<ZoneShapes> {
  const { codeField, nameField } = zoning;
  const { fields } = layer;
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

  const extent = objectOf(found.extent);
  const offset = offsetOf(extent);
  const answer = { zoning, layer, params, expected, send };
  const zones = await zonesOf({ ...answer, detail: detailOf(offset) }).catch((error) => {
    // Too heavy: some layers are given whole, whatever the detail asked for.
    if (room.left >= 0 || offset === null) throw error;
    room.left = MAX_BYTES;
    return zonesOf({ ...answer, detail: gridOf(offset, extent) });
  });
  return { zoning: zoning.id, zones };
}

async function zonesOf({
  zoning: { codeField, nameField },
  layer,
  params,
  detail,
  expected,
  send,
}: {
  zoning: Zoning;
  layer: LayerCapabilities;
  params: PlannedQuery['params'];
  detail: PlannedQuery['params'];
  expected: number;
  send: (params: PlannedQuery['params']) => ReturnType<Send>;
}): Promise<Zone[]> {
  const { objectIdField } = layer;
  const zones: Zone[] = [];
  const ids = new Set<unknown>();
  for (let more = true; more; ) {
    const page = await send({
      ...params,
      ...detail,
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
        rings: ringsOf(fromGrid(objectOf(geometry), objectOf(page.transform))) ?? [],
      });
    }
    more = isCut(page);
    if (more && !layer.pagination) throw new DataError('refused', 'no-pagination');
    if (more && page.features.length === 0) throw new DataError('unexpected');
    if (ids.size < zones.length || zones.length > expected) throw new DataError('changed');
  }
  // Some layers cut a list without saying so.
  if (zones.length !== expected) throw new DataError('changed');
  return zones;
}
