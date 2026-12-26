import Basemap from '@arcgis/core/Basemap.js';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer.js';
import LabelClass from '@arcgis/core/layers/support/LabelClass.js';
import SdkMap from '@arcgis/core/Map.js';
import Portal from '@arcgis/core/portal/Portal.js';
import { fromJSON } from '@arcgis/core/renderers/support/jsonUtils.js';
import WebMap from '@arcgis/core/WebMap.js';
import type { Label, LayerFacts, LayerSetting, PrintFacts } from '@mapstudio/core';
import { inOrder, isLayerAddress, labelingInfoOf, rendererSchema, sameExactAddress } from '@mapstudio/core';
import { MapError, mapError } from './errors.ts';
import {
  type AnyLayer,
  addressOf,
  factsOf,
  fingerprint,
  GEOMETRIES,
  isEmptyDrawing,
  nameLayers,
  type Original,
  printFactsOf,
} from './facts.ts';
import { onAnswer, tell } from './session.ts';
import { differences, fieldsOf, type MapState, plainAddress, whereIn } from './state.ts';

/** A map of the SDK with the settings of a state. The web map is never saved. */
export type Sheet = {
  map: SdkMap;
  /** Loads what a state needs, and changes nothing. What it returns applies it, at once and whole. */
  prepare(state: MapState, signal: AbortSignal): Promise<() => void>;
  /**
   * The ranges of scales and the texts are those of the paper, and a view has another scale at another zoom. `ratio`:
   * from the first to the second.
   */
  fit(ratio: number): void;
  /** The layers whose labels are those of MapStudio, and the ratio that these are written for. */
  labels(): { ratio: number; keys: readonly string[] };
  /** The layers that the view could not draw. */
  failed: Map<unknown, unknown>;
  facts(): LayerFacts[];
  /** Those of the background. */
  backgroundFacts(): LayerFacts[];
  printFacts(): PrintFacts;
  backdrop(): Backdrop;
  original(key: string): unknown;
  /** Another text when the web map is saved with anything else: a filter, a label, a place. */
  written: string;
  /** Why the background is not there, or not whole. */
  backgroundProblem(): MapError | null;
  /** The layer that is still loading. */
  waiting(): string | null;
  destroy(): void;
};

/** What is known of the background shown. */
export type Backdrop = {
  /** Its addresses, as those of `LayerFacts`. */
  urls: readonly string[];
  /** Printed as an image. */
  isRaster: boolean;
  /** Some of its layers, such as names, are drawn over every layer of the map. */
  hasReference: boolean;
  /** Of each of its layers in tiles, the numbers of its projection: it is only drawn in that one. */
  tiled: readonly (readonly number[])[];
};

const childrenOf = (layers: Iterable<AnyLayer>): AnyLayer[] =>
  [...layers].flatMap((layer) => [layer, ...(layer.type === 'group' ? childrenOf(layer.layers ?? []) : [])]);
const picturesOf = (layer: AnyLayer) => [...(layer.effectiveSource?.elements ?? [])];
const fieldIn = (layer: AnyLayer, wanted: string) =>
  (layer.fields ?? []).some(({ name }) => name.toLowerCase() === wanted.toLowerCase());
type Written = { id?: string | number; title?: string; url?: string; layerType?: string; layers?: unknown };
const writtenIn = (layers: unknown): Written[] =>
  Array.isArray(layers)
    ? layers.flatMap((layer: Written | null) =>
        // Those of a service are its parts.
        layer ? [layer, ...(layer.layerType === 'GroupLayer' ? writtenIn(layer.layers) : [])] : [],
      )
    : [];
type WrittenMap = {
  operationalLayers?: unknown;
  initialState?: { viewpoint?: { targetGeometry?: Record<string, unknown> } };
};
/** A web map as its portal gives it: the SDK leaves out what it cannot read, and says it in its log only. */
export const writtenOf = (map: SdkMap): WrittenMap =>
  (map as { resourceInfo?: WrittenMap }).resourceInfo ?? {};
// What a view asks for to draw. Its other requests are optional, or a layer fails with them.
const DRAWING = /\/(query|export|exportImage|tile\/.+)$/i;
const hasFields = (layer: AnyLayer, renderer: unknown) =>
  fieldsOf(renderer).every((field) => fieldIn(layer, field));

// In the memory of the page only: the portal keeps its own.
async function backgroundOf({ basemap }: MapState, own: Basemap | null, signal: AbortSignal) {
  const { source } = basemap;
  if (source.from === 'none') return null;
  if (source.from === 'web-map') return own;
  if (source.from === 'item') return new Basemap({ portalItem: { id: source.item } }).load({ signal });
  const portal = await Portal.getDefault().load({ signal });
  const { useVectorBasemaps, defaultVectorBasemap, defaultBasemap } = portal;
  const found = (useVectorBasemaps && defaultVectorBasemap) || defaultBasemap;
  // Another map would destroy that of the portal with its own.
  return found ? found.clone().load({ signal }) : null;
}

export async function openSheet(state: MapState, signal: AbortSignal): Promise<Sheet> {
  const map = state.webmap === null ? new SdkMap() : new WebMap({ portalItem: { id: state.webmap } });
  try {
    if (map instanceof WebMap)
      await map.load({ signal }).catch((error: unknown) => {
        // The SDK breaks on what it does not expect in a web map, such as a version that is not a text.
        const isBroken = error instanceof TypeError && mapError(error).code === 'unreachable';
        throw isBroken ? new MapError('unsupported', null, 'not readable') : error;
      });
    return createSheet(map, state);
  } catch (error) {
    map.destroy();
    throw error;
  }
}

function createSheet(map: SdkMap, first: MapState): Sheet {
  const top = map.layers as unknown as Iterable<AnyLayer>;
  const own = childrenOf(top);
  const { operationalLayers } = writtenOf(map);
  // Not itself: some hold their drawings.
  const written = fingerprint(JSON.stringify(writtenOf(map)));
  const twins = nameLayers(own, writtenIn(operationalLayers));
  const lost = writtenIn(operationalLayers).filter(
    ({ id }) => id != null && !own.some((layer) => layer.id === String(id)),
  );
  const ownBackground = map.basemap ?? null;
  const originals = new Map<AnyLayer, Original>();
  const added = new Map<string, AnyLayer>();
  const failed = new Map<unknown, unknown>();
  // The requests that a view made for a layer, and that failed: it draws what it has, and says nothing.
  // ponytail: kept until the same one is answered, so a layer that is whole elsewhere is still said to lack something.
  const unanswered = new Map<AnyLayer, Map<string, MapError>>();
  // Styles that read a field which is gone, or that are not ones.
  const broken = new Set<string>();
  const looks = new Map<object, { opacity: number; effect: unknown }>();
  // Of the paper: closest, then farthest. 0: no limit.
  const ranges = new Map<AnyLayer, [number, number]>();
  // Those that MapStudio writes, and what the layer was given for them.
  const labels = new Map<AnyLayer, { label: Label; given: string }>();
  let ratio = 1;
  let backgroundError: unknown = null;
  let applied: MapState = {
    ...first,
    ...{ layers: [], where: {}, basemap: { source: { from: 'web-map' }, opacity: 1, grey: false } },
  };
  let loaded = false;

  function remember(layer: AnyLayer, place: number): void {
    ranges.set(layer, [layer.maxScale ?? 0, layer.minScale ?? 0]);
    originals.set(layer, {
      visible: layer.visible,
      opacity: layer.opacity,
      ...{ minScale: layer.minScale ?? 0, maxScale: layer.maxScale ?? 0, place },
      ...{ filter: layer.definitionExpression ?? null, renderer: layer.renderer ?? null },
      labels: { labelingInfo: layer.labelingInfo ?? null, labelsVisible: layer.labelsVisible !== false },
    });
  }
  async function loadAll(layers: AnyLayer[], signal: AbortSignal): Promise<void> {
    const ended = await Promise.allSettled(layers.map((layer) => layer.load({ signal })));
    // The view loads those that it shows, and says nothing of one that fails.
    await Promise.allSettled(layers.flatMap(picturesOf).map((picture) => picture.load()));
    signal.throwIfAborted();
    // One refused layer leaves the others. A lost session refuses them all, and so does a file that MapStudio lacks.
    for (const one of ended) {
      const error = one.status === 'rejected' ? mapError(one.reason) : null;
      if (error?.code === 'session-lost' || error?.code === 'sdk-missing') throw error;
    }
  }
  /** Of this key AND this address. */
  function layerOf({ key, url, added: isAdded }: LayerSetting): AnyLayer | null {
    if (isAdded) return added.get(key) ?? null;
    const layer = own.find(({ id }) => id === key);
    // Nothing tells which one of its twins it was.
    if (!layer || twins.has(layer)) return null;
    const address = layer.type === 'feature' ? addressOf(layer) : null;
    // A layer whose address could not be written in a setting is as those that have none.
    if (address === null || !isLayerAddress(address)) return url === null ? layer : null;
    return url !== null && sameExactAddress(url, address) ? layer : null;
  }

  const stopListening = onAnswer((url, query = {}, error) => {
    if ((error === null && unanswered.size === 0) || (error as Error | null)?.name === 'AbortError') return;
    const path = plainAddress(url, null);
    // Statistics are not drawn, nor counts: whoever asks for them sees them fail.
    if (!path || !DRAWING.test(path) || 'outStatistics' in query || query.returnCountOnly) return;
    const asked = `${path}?${JSON.stringify(query)}`;
    const failure = error === null ? null : mapError(error);
    // A hole in the tiles is not a failure. A lost session is said by itself.
    if (failure?.code === 'session-lost' || (failure?.code === 'not-found' && /\/tile\//i.test(path))) return;
    for (const layer of [...all(), ...basesOf()]) {
      const address = addressOf(layer);
      if (!address || !path.startsWith(`${address}/`)) continue;
      const missing = unanswered.get(layer) ?? new Map<string, MapError>();
      if (failure === null) {
        missing.delete(asked);
        if (missing.size === 0) unanswered.delete(layer);
        continue;
      }
      if (missing.size === 0)
        tell(new MapError(failure.code, own.includes(layer) || added.has(layer.id) ? layer.id : null));
      unanswered.set(layer, missing.set(asked, failure));
    }
  });

  function draw(layer: AnyLayer, setting: LayerSetting | undefined): void {
    const original = originals.get(layer);
    if (layer.type !== 'feature' || !original || layer.loadStatus !== 'loaded') return;
    broken.delete(layer.id);
    const wanted = setting?.style?.renderer;
    const read = wanted && rendererSchema.safeParse(wanted);
    const good = read?.success && hasFields(layer, read.data);
    if (wanted && !good) broken.add(layer.id);
    layer.renderer = good ? (fromJSON(read.data) as never) : (original.renderer ?? null);
  }
  function setRange(layer: AnyLayer): void {
    const [closest, farthest] = ranges.get(layer) ?? [0, 0];
    // At its limit, a layer is shown, whatever the rounding.
    const wanted = { maxScale: closest * ratio * (1 - 1e-6), minScale: farthest * ratio * (1 + 1e-6) };
    // Not without need: tiles have limits of their own.
    if (closest || farthest || layer.maxScale || layer.minScale) Object.assign(layer, wanted);
  }
  function write(layer: AnyLayer): void {
    const known = labels.get(layer);
    if (!known) return;
    const { text, scales } = known.label;
    // At its limit, a label is written, whatever the rounding.
    const wide = {
      min: scales.min && scales.min * (1 - 1e-6),
      max: scales.max && scales.max * (1 + 1e-6),
    };
    const label = { ...known.label, scales: wide };
    // The server would refuse the whole question for a field that is gone.
    const isThere = text.from === 'arcade' || fieldIn(layer, text.field);
    const info = isThere ? labelingInfoOf(label, GEOMETRIES[layer.geometryType ?? ''] ?? null, ratio) : [];
    const given = JSON.stringify(info);
    // Not without need: they would all be placed again.
    if (given === known.given) return;
    known.given = given;
    layer.labelingInfo = info.map((one) => LabelClass.fromJSON(one));
  }
  function label(layer: AnyLayer, wanted: LayerSetting['labels'], original: Original): void {
    if (wanted && wanted !== 'none') {
      labels.set(layer, { label: wanted, given: labels.get(layer)?.given ?? '' });
      write(layer);
    } else if (labels.delete(layer)) layer.labelingInfo = original.labels.labelingInfo ?? null;
    layer.labelsVisible = wanted === null ? original.labels.labelsVisible !== false : wanted !== 'none';
  }
  function dress(layer: AnyLayer, setting: LayerSetting | undefined, state: MapState): void {
    const original = originals.get(layer);
    if (!original) return;
    const scales = setting?.style?.spec?.scales;
    layer.visible = setting?.visible ?? original.visible;
    layer.opacity = setting?.opacity ?? original.opacity;
    if (layer.type !== 'feature') return;
    ranges.set(layer, scales ? [scales.min ?? 0, scales.max ?? 0] : [original.maxScale, original.minScale]);
    setRange(layer);
    label(layer, setting?.labels ?? null, original);
    const where = setting ? whereIn(state, setting) : '';
    const both = [original.filter, where].filter(Boolean);
    // Without its filter, a layer would show too much.
    layer.definitionExpression = where === null ? '1=0' : both.map((sql) => `(${sql})`).join(' AND ') || null;
  }
  // The settings give the order from the bottom to the top. What they do not name stays at its place.
  function sort(state: MapState): void {
    const rank = (layer: AnyLayer) => state.layers.findIndex((setting) => layerOf(setting) === layer);
    const place = (layer: AnyLayer) => originals.get(layer)?.place ?? 0;
    for (const holder of [map as { layers?: unknown }, ...own.filter(({ type }) => type === 'group')]) {
      const layers = holder.layers as { toArray(): AnyLayer[]; reorder(layer: AnyLayer, to: number): void };
      const asInWebMap = layers.toArray().toSorted((a, b) => place(a) - place(b));
      inOrder(asInWebMap, rank).forEach((layer, i) => {
        if (layers.toArray()[i] !== layer) layers.reorder(layer, i);
      });
    }
  }
  function look({ opacity, grey }: MapState['basemap']): void {
    for (const layer of basesOf()) {
      const before = looks.get(layer) ?? { opacity: layer.opacity, effect: layer.effect };
      looks.set(layer, before);
      layer.opacity = before.opacity * opacity;
      const effect = typeof before.effect === 'string' ? before.effect : '';
      layer.effect = grey ? `${effect} grayscale(100%)`.trim() : before.effect;
    }
  }

  async function prepare(state: MapState, signal: AbortSignal): Promise<() => void> {
    // The first ones, before the view draws them: once only, and never with another drawing.
    if (!loaded) await loadAll(own, signal);
    const changes = differences(applied, state);
    const has = (kind: (typeof changes)[number]['kind']) => changes.some((change) => change.kind === kind);
    const wanted = state.layers.filter((setting) => setting.added);
    const kept = (setting: LayerSetting) => {
      const old = applied.layers.find(({ key }) => key === setting.key);
      return old?.added && old.url === setting.url ? added.get(setting.key) : undefined;
    };
    const next = new Map(
      wanted.map((setting) => [
        setting.key,
        kept(setting) ??
          (new FeatureLayer({ url: setting.url ?? '', id: setting.key }) as unknown as AnyLayer),
      ]),
    );
    const fresh = [...next.values()].filter((layer) => added.get(layer.id) !== layer);
    let background: Basemap | null | undefined;
    let problem: unknown = null;
    const discard = () => {
      for (const layer of fresh) layer.destroy();
      if (background !== ownBackground) background?.destroy();
    };
    try {
      await Promise.all([
        loadAll(fresh, signal),
        has('basemap') &&
          backgroundOf(state, ownBackground, signal).then(
            (found) => {
              background = found;
            },
            (error) => {
              if (signal.aborted || mapError(error).code === 'session-lost') throw error;
              background = null;
              problem = error;
            },
          ),
      ]);
      signal.throwIfAborted();
    } catch (error) {
      discard();
      throw error;
    }

    return () => {
      if (!loaded) {
        own.forEach(remember);
        // Another mode would hide one layer when a setting shows its neighbour.
        for (const layer of own)
          if (layer.type === 'group') Object.assign(layer, { visibilityMode: 'independent' });
      }
      loaded = true;
      for (const layer of fresh) remember(layer, own.length);
      for (const [key, layer] of added) {
        if (next.get(key) === layer) continue;
        map.remove(layer as never);
        ranges.delete(layer);
        labels.delete(layer);
        layer.destroy();
      }
      added.clear();
      for (const [key, layer] of next) added.set(key, layer);
      map.addMany(fresh as never);
      if (has('layers')) sort(state);
      for (const change of changes) {
        if (change.kind !== 'renderer' && change.kind !== 'layer') continue;
        const setting = state.layers.find(({ key }) => key === change.key);
        const layer = setting ? layerOf(setting) : own.find(({ id }) => id === change.key);
        // The setting of another address does nothing.
        const target = layer ?? own.find(({ id }) => id === change.key);
        if (!target) continue;
        if (change.kind === 'renderer') draw(target, layer ? setting : undefined);
        else dress(target, layer ? setting : undefined, state);
      }
      if (background !== undefined) {
        const old = map.basemap;
        // Its type refuses its own class under `exactOptionalPropertyTypes`, as in view.ts.
        map.basemap = background as never;
        if (old !== ownBackground && old !== background) old?.destroy();
        backgroundError = problem;
      }
      look(state.basemap);
      applied = state;
    };
  }

  function problemOf(layer: AnyLayer): LayerFacts['problem'] {
    const error =
      layer.loadError ??
      failed.get(layer) ??
      unanswered.get(layer)?.values().next().value ??
      picturesOf(layer).find(({ loadError }) => loadError)?.loadError;
    if (error) {
      const { code } = mapError(error);
      // Read by a service of Esri, on a server that the settings do not name.
      if (layer.type === 'kml') return 'unsupported';
      if (
        code === 'forbidden' ||
        code === 'sign-in-needed' ||
        code === 'redirected' ||
        code === 'unsupported'
      )
        return code;
      return code === 'not-found' ? 'missing' : 'unreachable';
    }
    // The drawing of the web map may read a field that is gone, as that of a style.
    const json = layer.type === 'feature' ? layer.renderer?.toJSON() : null;
    const isEmpty =
      (layer.type === 'media' && picturesOf(layer).length === 0) ||
      isEmptyDrawing(json) ||
      !hasFields(layer, json);
    return broken.has(layer.id) || isEmpty ? 'missing' : null;
  }
  const parentsOf = (layer: AnyLayer): Original[] => {
    const parent = layer.parent as AnyLayer | null;
    const original = parent && originals.get(parent);
    return original ? [original, ...parentsOf(parent)] : [];
  };
  const placed = (layer: AnyLayer, facts: LayerFacts): LayerFacts => {
    const parent = layer.parent as AnyLayer | null;
    const group = parent && originals.has(parent) ? { group: parent.id } : {};
    const isOn = originals.get(layer)?.visible;
    return {
      ...{ ...facts, ...group, ...(isOn === undefined ? {} : { isOn }) },
      ...(added.get(layer.id) === layer ? { added: true as const } : {}),
    };
  };
  const shown = (layer: AnyLayer): boolean => {
    const parent = layer.parent as AnyLayer | null;
    return layer.visible && (!parent || !originals.has(parent) || shown(parent));
  };
  const all = () => childrenOf(map.layers as unknown as Iterable<AnyLayer>);
  const basesOf = () =>
    [...(map.basemap?.baseLayers ?? []), ...(map.basemap?.referenceLayers ?? [])] as AnyLayer[];

  return {
    ...{ map, prepare, failed, written },
    fit(next) {
      if (next === ratio) return;
      ratio = next;
      for (const layer of ranges.keys()) setRange(layer);
      for (const layer of labels.keys()) write(layer);
    },
    labels: () => ({ ratio, keys: [...labels.keys()].map(({ id }) => id) }),
    facts() {
      const known = all().map((layer) =>
        placed(layer, factsOf(layer, layer.id, originals.get(layer), parentsOf(layer), problemOf(layer))),
      );
      const nothing = { title: '', geometry: null, fields: [], nameField: null, sublayers: null };
      for (const { id = '', title = '', url } of lost)
        known.push({ ...nothing, key: String(id), title, url: plainAddress(url, null), problem: 'missing' });
      for (const setting of applied.layers) {
        const { key, url } = setting;
        if (layerOf(setting)) continue;
        // Its key leads to another layer now, or to none.
        const missing = { ...nothing, key, url };
        const at = known.findIndex((facts) => facts.key === key);
        if (at === -1) known.push({ ...missing, problem: 'missing' });
        else known[at] = { ...(known[at] as LayerFacts), problem: known[at]?.problem ?? 'missing' };
      }
      return known;
    },
    backgroundFacts: () => basesOf().map((layer, i) => factsOf(layer, String(i), undefined, [], null)),
    printFacts() {
      const bases = basesOf();
      return {
        rotation: applied.rotation,
        layers: all()
          .filter((layer) => shown(layer) && layer.loadStatus === 'loaded')
          .map((layer) => printFactsOf(layer, layer.id)),
        basemap: {
          raster: bases.some(({ type }) => type !== 'vector-tile'),
          grey: applied.basemap.grey && bases.length > 0,
        },
      };
    },
    backdrop() {
      const bases = basesOf();
      return {
        urls: bases.flatMap((layer) => addressOf(layer) ?? []),
        isRaster: bases.some(({ type }) => type !== 'vector-tile'),
        hasReference: (map.basemap?.referenceLayers.length ?? 0) > 0,
        tiled: bases.flatMap(({ tileInfo }) => {
          const { wkid, latestWkid } = tileInfo?.spatialReference ?? {};
          const numbers = [wkid, latestWkid].filter((number) => number != null);
          return numbers.length > 0 ? [numbers] : [];
        }),
      };
    },
    original(key) {
      const layer = added.get(key) ?? own.find(({ id }) => id === key);
      return (layer && originals.get(layer)?.renderer?.toJSON()) ?? null;
    },
    backgroundProblem() {
      const errors = [backgroundError, ...basesOf().map((layer) => layer.loadError ?? failed.get(layer))];
      const error = errors.find(Boolean);
      return error ? new MapError(mapError(error).code, null, 'background') : null;
    },
    waiting: () =>
      all().find((layer) => [layer, ...picturesOf(layer)].some(({ loadStatus }) => loadStatus === 'loading'))
        ?.id ?? null,
    destroy() {
      stopListening();
      map.destroy();
      ownBackground?.destroy();
    },
  };
}
