import { isDeepStrictEqual } from 'node:util';
import {
  type ApiError,
  type Definition,
  type LayerPolicy,
  type LayerSetting,
  type MapContent,
  type MapSettings,
  neutralLayer,
  type ProtectedLayer,
  policyProblems,
} from '@mapstudio/core';
import type { Drawn, WebMap } from './web-map.ts';

/** As the editor. It bounds what one request asks of the Portal: 4 maps and 4 basemaps, with 10 items each. */
export const MAX_MAPS = 4;

/** `seen`: the web maps by item. One that is null, or absent, was not seen. */
export type Rules = {
  policies: readonly LayerPolicy[];
  protectedLayers: readonly ProtectedLayer[];
  maps: MapSettings;
  seen: ReadonlyMap<string, WebMap | 'too-large' | null>;
};
export type Refusal = Required<Pick<ApiError, 'block' | 'path' | 'kind'>> & Pick<ApiError, 'layer'>;

type MapBlock = Extract<Definition['pages'][number]['blocks'][number], { type: 'map' }>;
// ponytail: the layers and the basemap come with version 3 of the definition. Until then a map shows its web map.
type ShownMap = Pick<MapBlock, 'id' | 'webmap'> & Partial<Pick<MapContent, 'layers' | 'basemap'>>;

export const mapsOf = ({ pages }: Definition): ShownMap[] =>
  pages.flatMap(({ blocks }) => blocks.filter((block) => block.type === 'map'));

/** The item whose basemap this map shows, or null. */
function basemapOf({ webmap, basemap }: ShownMap, { basemap: usual }: MapSettings): string | null {
  const source = basemap?.source;
  if (!source || source.from === 'web-map') return webmap;
  if (source.from === 'item') return source.item;
  return source.from === 'default' ? usual : null;
}

/** Each map that shows something of the Portal, with the items to read before `refusalsOf`. */
export const itemsOf = (definition: Definition, settings: MapSettings) =>
  mapsOf(definition)
    .map((map) => ({
      block: map.id,
      items: [map.webmap, basemapOf(map, settings)].filter((item) => item !== null),
    }))
    .filter(({ items }) => items.length > 0);

// All that changes what a map draws, and nothing else: moving its block is not a reason to read the Portal.
const drawingOf = ({ id, webmap, layers = [], basemap }: ShownMap) => ({
  ...{ id, webmap, source: basemap?.source },
  layers: new Map(layers.map((layer) => [layer.key, layer])),
});
/** Whether a map of `now` draws something that it did not in `before`. */
export const drawsOther = (before: Definition, now: Definition): boolean => {
  const known = new Map(mapsOf(before).map((map) => [map.id, drawingOf(map)]));
  return mapsOf(now).some((map) => !isDeepStrictEqual(drawingOf(map), known.get(map.id)));
};

/** Whether a setting only hides the layer: the way out when it became protected. */
function onlyHides(setting: LayerSetting, old: LayerSetting | undefined, isSameMap: boolean): boolean {
  const before = old ?? (isSameMap ? neutralLayer(setting.key, setting.url) : null);
  return before !== null && isDeepStrictEqual(setting, { ...before, visible: false });
}

/**
 * What the policies refuse in the maps of a definition, one at a time.
 * `before`: the definition that a save changes. Only what is new is judged then: a policy that came later must not
 * stop the typing, and a map that was not seen loses no work. Null for an export, which judges everything.
 * `passed`: many blocks may show one web map, and what passed once passes again.
 */
export function* refusalsOf(
  definition: Definition,
  { policies, protectedLayers, maps, seen }: Rules,
  before: Definition | null,
  passed = new Set<Drawn>(),
): Generator<Refusal> {
  const known = new Map(before && mapsOf(before).map((map) => [map.id, map]));
  for (const map of mapsOf(definition)) {
    const { id: block, webmap, layers = [] } = map;
    const old = known.get(block);
    const isSameMap = old !== undefined && old.webmap === webmap;
    const settings = new Map(layers.map((setting) => [setting.key, setting]));
    const oldSettings = new Map(isSameMap ? old.layers?.map((setting) => [setting.key, setting]) : []);

    function* judge(path: string, setting: LayerSetting, facts: Drawn['facts'] | 'map-not-seen') {
      for (const problem of policyProblems({ setting, facts }, policies, { ...maps, protectedLayers }))
        yield {
          ...{ block, kind: problem.kind },
          path: path.startsWith('/layers/') ? `${path}/${problem.path.replaceAll('.', '/')}` : path,
          ...(setting.key && { layer: setting.key.slice(0, 100) }),
        };
    }
    /** What an item brings by itself. */
    function* judgeItem(path: string, item: string | null, part: (map: WebMap) => Drawn[]) {
      if (item === null) return;
      const found = seen.get(item);
      if (found === 'too-large') {
        if (protectedLayers.length > 0) yield { block, path, kind: 'map-too-large' as const };
      } else if (found)
        for (const one of part(found)) {
          if (passed.has(one)) continue;
          const refusals = [...judge(path, neutralLayer(one.key, one.facts.url), one.facts)];
          if (refusals.length === 0) passed.add(one);
          yield* refusals;
        }
      else if (!before && protectedLayers.length > 0) yield { block, path, kind: 'map-not-seen' as const };
    }

    const found = webmap === null ? null : seen.get(webmap);
    const shown = found === 'too-large' ? null : found;
    // By key: the first one, if there are several.
    const first = new Map(shown?.layers.toReversed().map((layer) => [layer.key, layer]));
    for (const [l, setting] of layers.entries()) {
      const oldSetting = oldSettings.get(setting.key);
      if (isDeepStrictEqual(setting, oldSetting) || onlyHides(setting, oldSetting, isSameMap)) continue;
      // An added layer is drawn from its own address.
      const facts = setting.added ? { url: setting.url, sublayers: [] } : first.get(setting.key)?.facts;
      yield* judge(`/layers/${l}`, setting, facts ?? 'map-not-seen');
    }
    // A layer that has a setting is judged with it.
    if (!isSameMap)
      yield* judgeItem('/webmap', webmap, (found) =>
        found.layers.filter((one) => first.get(one.key) !== one || settings.get(one.key)?.added !== false),
      );
    const basemap = basemapOf(map, maps);
    if (!isSameMap || basemap !== basemapOf(old, maps))
      yield* judgeItem('/basemap', basemap, (found) => found.basemap);
  }
}
