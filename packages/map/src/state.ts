import {
  type LayerSetting,
  type MapContent,
  type MapExtent,
  neutralLayer,
  type Renderer,
} from '@mapstudio/core';

/** What a map shows. */
export type MapState = Pick<MapContent, 'webmap' | 'rotation' | 'basemap' | 'layers'> & {
  /** Null: that of the web map. */
  extent: MapExtent | null;
  /** The projection. Null: that of the web map. */
  wkid: number | null;
  /** Of the frame, on paper. */
  widthMm: number;
  /** SQL of the filters, by key of layer: `whereOf`. A layer whose filters are not here yet shows nothing. */
  where: Readonly<Record<string, string>>;
};
export type Change =
  // Another web map or projection: everything is made again.
  | { kind: 'map' }
  // Extent, rotation, width of the frame.
  | { kind: 'place' }
  | { kind: 'basemap' }
  // Its opacity and its grey.
  | { kind: 'look' }
  // Which ones, and their order.
  | { kind: 'layers' }
  // Null: the original one.
  | { kind: 'renderer'; key: string; renderer: Renderer | null }
  // Its visibility, its opacity, its filter, its range of scales.
  | { kind: 'layer'; key: string };

// The order of the properties counts: at worst, something is drawn again for nothing.
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
export const whereIn = ({ where }: MapState, { key, filters }: LayerSetting): string | null => {
  if (Object.hasOwn(where, key)) return where[key] ?? null;
  return filters.length > 0 ? null : '';
};
const dressOf = (state: MapState, setting: LayerSetting) => [
  setting.visible,
  setting.opacity,
  setting.style?.spec?.scales,
  whereIn(state, setting),
];

/** What to do to a map for it to go from one state to the other, and no more. */
export function differences(before: MapState, after: MapState): Change[] {
  if (before.webmap !== after.webmap || before.wkid !== after.wkid) return [{ kind: 'map' }];
  const changes: Change[] = [];
  const placeOf = ({ extent, rotation, widthMm }: MapState) => [extent, rotation, widthMm];
  if (!same(placeOf(before), placeOf(after))) changes.push({ kind: 'place' });
  if (!same(before.basemap.source, after.basemap.source)) changes.push({ kind: 'basemap' });
  else if (!same(before.basemap, after.basemap)) changes.push({ kind: 'look' });

  const listOf = ({ layers }: MapState) => layers.map(({ key, url, added }) => [key, url, added]);
  if (!same(listOf(before), listOf(after))) changes.push({ kind: 'layers' });
  const removed = before.layers.filter(
    ({ key, added }) => !added && !after.layers.some((l) => l.key === key),
  );
  for (const setting of [...after.layers, ...removed.map(({ key, url }) => neutralLayer(key, url))]) {
    const { key, url, added, style } = setting;
    const old = before.layers.find((layer) => layer.key === key);
    const known = old && old.url === url && old.added === added;
    const was = known ? old : neutralLayer(key, url);
    const renderer = style?.renderer ?? null;
    // Under another address, it was perhaps not drawn as asked.
    const again = old !== undefined && !known;
    if (again || !same(was.style?.renderer ?? null, renderer))
      changes.push({ kind: 'renderer', key, renderer });
    if (again || !same(dressOf(before, was), dressOf(after, setting))) changes.push({ kind: 'layer', key });
  }
  return changes;
}

type Size = { width: number; height: number };
/** The nominal scale at which an extent, in metres of map, is whole in a frame, in millimetres. */
export const fittingScale = (extent: Size, frame: Size): number =>
  Math.max(extent.width / frame.width, extent.height / frame.height) * 1000;

type Projection = { wkid: number | null; isGeographic: boolean; metersPerUnit: number };
const WORLD = [3395, 3410, 3832, 3973, 3974, 3975, 3976, 6931, 6932, 6933, 8857, 8858, 8859];
/** Whether a scale has a meaning there: local projections in metres, and Web Mercator, that `groundFactor` corrects. */
export const isTrueToScale = ({ wkid, isGeographic, metersPerUnit }: Projection): boolean =>
  wkid !== null &&
  !isGeographic &&
  metersPerUnit === 1 &&
  !WORLD.includes(wkid) &&
  // All those of ArcGIS for the world, on a sphere then on the ellipsoid.
  !(wkid >= 53_000 && wkid < 54_100);

type Place = { x: number; y: number } | null | undefined;
/**
 * Whether a projection shows the whole world in one image: its scale is then true on a line or two only. `equator`:
 * four places on it, as far from each other. There, and there only, it is a straight line, divided evenly.
 */
export function isWholeWorld(equator: readonly Place[]): boolean {
  const steps = equator.slice(1).map((place, i) => {
    const before = equator[i];
    return place && before ? { x: place.x - before.x, y: place.y - before.y } : { x: Number.NaN, y: 0 };
  });
  const [first = Number.NaN] = steps.map(({ x }) => Math.abs(x));
  return (
    first > 0 &&
    steps.every(({ x, y }) => Math.abs(Math.abs(x) / first - 1) < 0.01 && Math.abs(y) < first / 100)
  );
}

const FIELD = /^(field[123]?|normalizationField)$/;
/** The fields that a renderer reads, in any JSON. Not those of its expressions. */
export function fieldsOf(renderer: unknown): string[] {
  if (typeof renderer !== 'object' || renderer === null) return [];
  const { visualVariables, attributes, ...own } = renderer as Record<string, unknown>;
  const lists = [visualVariables, attributes].flatMap((list) => (Array.isArray(list) ? list : []));
  const named = Object.entries(own).flatMap(([name, value]) =>
    FIELD.test(name) && typeof value === 'string' && value !== '' ? [value] : [],
  );
  return [...new Set([...named, ...lists.flatMap(fieldsOf)])];
}

/** An address as `LayerFacts` gives it: https, without user, query or final slash, with the number of the layer. */
export function plainAddress(
  url: string | null | undefined,
  layer: number | null | undefined,
): string | null {
  const read = URL.parse(url ?? '');
  if (!read || !/^https?:$/.test(read.protocol)) return null;
  const path = `${read.host}${read.pathname}`.replace(/\/+$/, '');
  return `https://${path}${layer == null ? '' : `/${layer}`}`;
}
