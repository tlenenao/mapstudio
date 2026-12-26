import type Layer from '@arcgis/core/layers/Layer.js';
import type { LayerFacts, PrintFacts } from '@mapstudio/core';
import { cleanRenderer } from '@mapstudio/core';
import { plainAddress } from './state.ts';

type Picture = { loadStatus?: string; loadError?: unknown; load(): Promise<unknown> };
// What the layers of the SDK may have, and that `Layer` does not say.
export type AnyLayer = Layer & {
  url?: string | null;
  layerId?: number | null;
  geometryType?: string | null;
  displayField?: string | null;
  fields?: { name: string; alias: string | null; type: string }[] | null;
  definitionExpression?: string | null;
  renderer?: { type: string; toJSON(): unknown } | null;
  minScale?: number;
  maxScale?: number;
  // Of what is cut in tiles.
  tileInfo?: { spatialReference?: { wkid?: number | null; latestWkid?: number | null } | null } | null;
  layers?: Iterable<AnyLayer>;
  allSublayers?: Iterable<{ id: number; url: string | null; source?: { type: string; mapLayerId?: number } }>;
  sourceJSON?: { layers?: { id: number; type?: string; subLayerIds?: number[] | null }[] } | null;
  currentStyleInfo?: { serviceUrl?: string | null; styleUrl?: string | null } | null;
  blendMode?: string;
  effect?: unknown;
  featureEffect?: unknown;
  featureReduction?: { type: string; renderer?: { type: string } | null } | null;
  pixelFilter?: unknown;
  // Of a kind that the SDK does not know: as the web map gives it.
  resourceInfo?: { id?: unknown; title?: unknown } | null;
  // The pictures of a layer that has no other content.
  effectiveSource?: { elements?: Iterable<Picture> } | null;
  trackInfo?: { enabled?: boolean } | null;
  labelingInfo?: unknown[] | null;
  labelsVisible?: boolean;
};
/** Of a layer before any setting. */
export type Original = {
  visible: boolean;
  opacity: number;
  minScale: number;
  maxScale: number;
  filter: string | null;
  renderer: AnyLayer['renderer'];
  labels: Pick<AnyLayer, 'labelingInfo' | 'labelsVisible'>;
  place: number;
};

export const GEOMETRIES: Record<string, LayerFacts['geometry']> = {
  ...{ point: 'point', multipoint: 'point', polyline: 'line', polygon: 'polygon' },
};
const NUMBERS = ['small-integer', 'integer', 'big-integer', 'long', 'single', 'double'];
// Those of days alone, or with their own time zone, are compared in another way: no filter for them.
const kindOf = (type: string) =>
  NUMBERS.includes(type) ? 'number' : type === 'string' ? 'text' : type === 'date' ? 'date' : 'other';

export const addressOf = (layer: AnyLayer): string | null => {
  const { serviceUrl, styleUrl } = layer.currentStyleInfo ?? {};
  // The `url` of vector tiles is perhaps that of their style.
  return plainAddress(serviceUrl ?? layer.url ?? styleUrl, layer.type === 'feature' ? layer.layerId : null);
};

/** A drawing without a symbol: the SDK reads what it can of one that is not valid, and draws nothing. */
export function isEmptyDrawing(json: unknown): boolean {
  const { type, ...own } = (json ?? {}) as { type?: string } & Record<string, unknown>;
  if (type === 'simple') return !own.symbol;
  // The SDK gives a drawing of the portal by its name only.
  const parts = [own.defaultSymbol, own.styleName, own.styleUrl];
  const lists = [own.uniqueValueInfos, own.uniqueValueGroups, own.classBreakInfos];
  const isClassed = type === 'uniqueValue' || type === 'classBreaks';
  return isClassed && !parts.some(Boolean) && !lists.some((list) => Array.isArray(list) && list.length > 0);
}

// Those that draw nothing but themselves.
const ALONE = ['feature', 'vector-tile', 'geojson', 'csv', 'graphics'];
function sublayersOf(layer: AnyLayer): LayerFacts['sublayers'] {
  if (ALONE.includes(layer.type)) return [];
  // Its layers have facts of their own, and so do those that the SDK could not read.
  if (layer.type === 'group' && [...(layer.layers ?? [])].length > 0) return [];
  const described = layer.sourceJSON?.layers;
  if (layer.type !== 'map-image' || !layer.allSublayers || !described) return null;
  const urls: string[] = [];
  for (const { id, url, source } of layer.allSublayers) {
    const number = source?.type === 'map-layer' ? source.mapLayerId : source ? undefined : id;
    const one = described.find((layer) => layer.id === number);
    const address = plainAddress(url, null);
    if (!one || !address) return null;
    if (one.type === 'Group Layer' || (one.subLayerIds ?? []).length > 0) continue;
    urls.push(plainAddress(layer.url, number) ?? address);
  }
  return urls.length > 0 ? urls : null;
}

/** `parents`: its groups, as they were in the web map. */
export function factsOf(
  layer: AnyLayer,
  key: string,
  original: Original | undefined,
  parents: readonly Original[],
  problem: LayerFacts['problem'],
): LayerFacts {
  const all = original ? [original, ...parents] : [];
  const opacityOf = (some: readonly Original[]) =>
    some.reduce((product, { opacity }) => product * opacity, 1);
  const closest = Math.max(0, ...all.map(({ maxScale }) => maxScale));
  const farthest = Math.min(...all.map(({ minScale }) => minScale || Number.POSITIVE_INFINITY));
  return {
    key,
    url: addressOf(layer),
    title: layer.title ?? '',
    geometry: GEOMETRIES[layer.geometryType ?? ''] ?? null,
    fields: (layer.fields ?? []).map(({ name, alias, type }) => ({
      ...{ name, alias: alias || name, kind: kindOf(type) },
    })),
    nameField: layer.displayField || null,
    // As `dress` does.
    isFiltered: layer.type === 'feature',
    sublayers: sublayersOf(layer),
    visible: all.every(({ visible }) => visible),
    opacity: opacityOf(all),
    above: opacityOf(parents),
    scales: { min: closest || null, max: Number.isFinite(farthest) ? farthest : null },
    problem,
  };
}

// A symbol turned by a number of its own, or by a field.
const isTurned = (json: unknown): boolean =>
  typeof json === 'object' &&
  json !== null &&
  Object.entries(json).some(
    ([name, value]) =>
      (name === 'angle' && typeof value === 'number' && value !== 0) ||
      (name === 'type' && value === 'rotationInfo') ||
      isTurned(value),
  );

/** Of what is drawn now, the settings included. */
export function printFactsOf(layer: AnyLayer, key: string): PrintFacts['layers'][number] {
  const json = layer.renderer?.toJSON();
  const cleaned = json === undefined ? null : cleanRenderer(json);
  const { featureReduction: reduction } = layer;
  const type = reduction?.type;
  return {
    key,
    kind: layer.type,
    renderer: layer.renderer?.type ?? null,
    themes: cleaned === null ? [] : cleaned.ok ? cleaned.themes : ['unknown'],
    blendMode: layer.blendMode ?? 'normal',
    effect: !!layer.effect || !!layer.featureEffect,
    reduction:
      type === 'cluster' && reduction?.renderer?.type === 'pie-chart'
        ? 'pie-cluster'
        : type === 'cluster' || type === 'binning'
          ? type
          : null,
    pixelFilter: !!layer.pixelFilter,
    tracks: !!layer.trackInfo && layer.trackInfo.enabled !== false,
    turned: (layer.labelsVisible !== false && (layer.labelingInfo ?? []).length > 0) || isTurned(json),
  };
}

// ponytail: 32 bits, so one change out of four billion is missed. A digest of the browser if that is too many.
export const fingerprint = (text: string): string => {
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum = (Math.imul(sum, 31) + text.charCodeAt(i)) | 0;
  return `${text.length} ${sum}`;
};
// As the SDK names a layer that has no name: the hour, then a count.
const INVENTED = /^[\da-f]+-layer-\d+$/;
/**
 * The names of the web map. A layer without one is known by what it is, wherever it is in the map: its kind and its
 * address, or its title. Gives those that nothing tells apart: their names may change places.
 */
export function nameLayers(
  layers: readonly AnyLayer[],
  written: readonly { id?: string | number }[],
): ReadonlySet<AnyLayer> {
  const names = new Set(written.flatMap(({ id }) => (id == null ? [] : [String(id)])));
  const unnamed = new Map<string, AnyLayer[]>();
  for (const layer of layers) {
    // The SDK gives another name to a layer whose kind it does not know, and may keep a number as it is.
    const { id: own, title } = (layer.type === 'unknown' && layer.resourceInfo) || {};
    const id = String(own ?? layer.id);
    Object.assign(layer, { id }, typeof title === 'string' && { title });
    if (!INVENTED.test(id) || names.has(id)) continue;
    // Short enough for a setting.
    const name = `~${layer.type} ${fingerprint(addressOf(layer) ?? `title ${layer.title}`)}`;
    unnamed.set(name, [...(unnamed.get(name) ?? []), layer]);
  }
  const twins = new Set<AnyLayer>();
  for (const [name, same] of unnamed)
    if (same.length === 1 && !names.has(name)) Object.assign(same[0] as AnyLayer, { id: name });
    else
      for (const [i, layer] of same.entries()) {
        let id = `${name} ${i}`;
        while (names.has(id)) id = `~${id}`;
        twins.add(Object.assign(layer, { id }));
      }
  return twins;
}
