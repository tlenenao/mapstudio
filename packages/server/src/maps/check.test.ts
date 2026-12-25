import {
  type Definition,
  type LayerPolicy,
  type LayerSetting,
  type MapContent,
  neutralLayer,
  neutralSpec,
  newDefinition,
  type Renderer,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { type Rules, refusalsOf } from './check.ts';
import type { WebMap } from './web-map.ts';

const HOST = 'https://server.example/arcgis/rest/services';
const [REPAIRS, TOOLS] = [`${HOST}/Repairs/FeatureServer/0`, `${HOST}/Tools/FeatureServer/0`];
const [MAP, OTHER, BASE] = ['a', 'b', 'c'].map((letter) => letter.repeat(32)) as [string, string, string];
const POLICY: LayerPolicy = {
  ...{ id: 'repairs', version: 1, layer: REPAIRS, types: ['single'], palettes: null, size: null },
  ...{ labelFields: null, filterFields: null, expert: false, showsProtected: [] },
};
const SIMPLE: Renderer = {
  type: 'simple',
  symbol: { type: 'esriSMS', style: 'esriSMSCircle', color: [0, 0, 0, 255], size: 8 },
};
const styled = (type: 'single' | 'heatmap', more: Partial<LayerSetting> = {}): LayerSetting => ({
  ...neutralLayer('repairs', REPAIRS),
  style: { from: null, spec: neutralSpec(type), renderer: SIMPLE },
  ...more,
});
const feature = (key: string, url: string) => ({ key, facts: { url, sublayers: [] } });
const image = (key: string, url: string) => ({ key, facts: { url: null, sublayers: [url] } });
const webMap = (layers: WebMap['layers'], basemap: WebMap['basemap'] = []): WebMap => ({ layers, basemap });
const SEEN = webMap([feature('repairs', REPAIRS), feature('tools', TOOLS)]);

// As version 3 of the definition writes a map. Without `layers`, as version 2 does.
type Changes = { webmap?: string | null; layers?: LayerSetting[]; from?: MapContent['basemap']['source'] };
const page = (...maps: Changes[]): Definition => {
  const definition = newDefinition('page-1');
  const blocks = maps.map(({ webmap = MAP, layers, from }, i) => ({
    ...{ id: `map-${i + 1}`, type: 'map', webmap, extent: 'auto' },
    ...(layers && { layers }),
    ...(from && { basemap: { source: from, opacity: 1, grey: false } }),
  }));
  return { ...definition, pages: [{ id: 'page-1', blocks }] } as unknown as Definition;
};
const PROTECTED = [{ url: REPAIRS, indicator: 'pannes', name: 'Pannes', threshold: 5 }];
const rules = (changes: Partial<Rules> = {}): Rules => ({
  ...{ policies: [], protectedLayers: [], seen: new Map([[MAP, SEEN]]) },
  maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
  ...changes,
});
const atExport = (definition: Definition, changes: Partial<Rules> = {}) => [
  ...refusalsOf(definition, rules(changes), null),
];
const atSave = (before: Definition, now: Definition, changes: Partial<Rules> = {}) => [
  ...refusalsOf(now, rules(changes), before),
];
const at = (path: string, kind: string, more: object = {}) => ({ block: 'map-1', path, kind, ...more });

test('a style outside the policy is refused, with its block and its place', () => {
  const layers = [neutralLayer('tools', TOOLS), styled('heatmap')];
  expect(atExport(page({}, { layers }), { policies: [POLICY] })).toEqual([
    { block: 'map-2', path: '/layers/1/style/spec/type', kind: 'type', layer: 'repairs' },
  ]);
  expect(atExport(page({ layers: [styled('single')] }), { policies: [POLICY] })).toEqual([]);
  // A blank map, with a layer added to it.
  const added = [styled('heatmap', { added: true })];
  expect(atExport(page({ webmap: null, layers: added }), { policies: [POLICY] })).toMatchObject([
    { path: '/layers/0/style/spec/type' },
  ]);
});
test('every layer of the web map is judged, with a setting or without', () => {
  const protectedLayers = PROTECTED;
  expect(atExport(page({}), { protectedLayers })).toEqual([at('/webmap', 'protected', { layer: 'repairs' })]);
  expect(atExport(page({ layers: [neutralLayer('repairs', REPAIRS)] }), { protectedLayers })).toEqual([
    at('/layers/0/url', 'protected', { layer: 'repairs' }),
  ]);
  // The key of an added layer does not hide that of the web map.
  const added = [{ ...neutralLayer('repairs', TOOLS), added: true }];
  expect(atExport(page({ layers: added }), { protectedLayers })).toEqual([
    at('/webmap', 'protected', { layer: 'repairs' }),
  ]);
  // Signed by the policy of the layer.
  const showsProtected = [{ indicator: 'pannes', threshold: 5 }];
  expect(atExport(page({}), { protectedLayers, policies: [{ ...POLICY, showsProtected }] })).toEqual([]);
});
test('a second layer under the same key does not hide behind the setting of the first one', () => {
  const seen = new Map([[MAP, webMap([feature('one', TOOLS), feature('one', REPAIRS)])]]);
  const definition = page({ layers: [neutralLayer('one', TOOLS)] });
  expect(atExport(definition, { seen, protectedLayers: PROTECTED })).toEqual([
    at('/webmap', 'protected', { layer: 'one' }),
  ]);
});
test('a map image is judged as its whole service', () => {
  const imageOf = (url: string) => new Map([[MAP, webMap([image('plan', url)])]]);
  const protectedLayers = PROTECTED;
  expect(atExport(page({}), { protectedLayers, seen: imageOf(`${HOST}/Repairs/MapServer`) })).toEqual([
    at('/webmap', 'protected', { layer: 'plan' }),
  ]);
  expect(atExport(page({}), { protectedLayers, seen: imageOf(`${HOST}/Tools/MapServer`) })).toEqual([]);
  // Nobody can say what it draws, on the same host.
  expect(atExport(page({}), { protectedLayers, seen: imageOf('https://server.example/wms') })).toEqual([
    at('/webmap', 'unknown-source', { layer: 'plan' }),
  ]);
});
test('the basemap that the map shows is judged, and no other', () => {
  const plan = [image('plan', `${HOST}/Repairs/MapServer`)];
  const seen = new Map([
    [MAP, webMap([], plan)],
    [BASE, webMap([feature('x', REPAIRS)], plan)],
    [OTHER, webMap([])],
  ]);
  const found = (from?: Changes['from'], basemap: string | null = null) =>
    atExport(page({ ...(from && { from }) }), {
      ...{ protectedLayers: PROTECTED, seen },
      maps: { ...rules().maps, basemap },
    });
  const refused = [at('/basemap', 'protected', { layer: 'plan' })];
  // That of the web map in version 2.
  expect(found()).toEqual(refused);
  expect(found({ from: 'web-map' })).toEqual(refused);
  // The basemap of an item, not its layers.
  expect(found({ from: 'item', item: BASE })).toEqual(refused);
  expect(found({ from: 'default' }, BASE)).toEqual(refused);
  expect(found({ from: 'item', item: OTHER })).toEqual([]);
  expect(found({ from: 'default' })).toEqual([]);
  expect(found({ from: 'none' })).toEqual([]);
});
test('a layer that the web map draws from elsewhere since is refused', () => {
  const seen = new Map([[MAP, webMap([feature('repairs', TOOLS)])]]);
  expect(atExport(page({ layers: [neutralLayer('repairs', REPAIRS)] }), { seen })).toEqual([
    at('/layers/0/url', 'other-layer', { layer: 'repairs' }),
  ]);
  // Gone from the web map: judged by the address of its setting.
  const gone = new Map([[MAP, webMap([])]]);
  expect(atExport(page({ layers: [styled('heatmap')] }), { seen: gone, policies: [POLICY] })).toMatchObject([
    { kind: 'type' },
  ]);
});
test('a map too large to be judged is refused where it is new, only if something is protected', () => {
  const seen = new Map([[MAP, 'too-large' as const]]);
  const refused = [at('/webmap', 'map-too-large'), at('/basemap', 'map-too-large')];
  expect(atSave(page(), page({}), { seen, protectedLayers: PROTECTED })).toEqual(refused);
  expect(atExport(page({}), { seen, protectedLayers: PROTECTED })).toEqual(refused);
  expect(atExport(page({}), { seen })).toEqual([]);
  // Already there, or being removed.
  expect(atSave(page({}), page({}), { seen, protectedLayers: PROTECTED })).toEqual([]);
  expect(atSave(page({}), page(), { seen, protectedLayers: PROTECTED })).toEqual([]);
});
test('a map that was not seen stops an export only if something is protected, and never a save', () => {
  const seen = new Map([[MAP, null]]);
  expect(atExport(page({}), { seen })).toEqual([]);
  expect(atExport(page({}), { seen, protectedLayers: PROTECTED })).toEqual([
    at('/webmap', 'map-not-seen'),
    at('/basemap', 'map-not-seen'),
  ]);
  expect(atSave(page(), page({}), { seen, protectedLayers: PROTECTED })).toEqual([]);
  const from = { from: 'item', item: BASE } as const;
  expect(
    atExport(page({ from }), {
      protectedLayers: [{ ...PROTECTED[0], url: `${HOST}/X/MapServer/9` } as never],
    }),
  ).toEqual([at('/basemap', 'map-not-seen')]);
  // The style that the person chose is still judged.
  expect(atSave(page(), page({ layers: [styled('heatmap')] }), { seen, policies: [POLICY] })).toMatchObject([
    { kind: 'type' },
  ]);
  expect(atExport(page({ webmap: null }), { seen, protectedLayers: PROTECTED })).toEqual([]);
});
test('a save is judged by what it changes', () => {
  const strict = { policies: [POLICY], protectedLayers: PROTECTED };
  const before = page({ layers: [styled('heatmap'), neutralLayer('tools', TOOLS)] });
  // The policy came later. Another layer changes, or moves; a block is added.
  expect(atSave(before, before, strict)).toEqual([]);
  const other = page({ layers: [{ ...neutralLayer('tools', TOOLS), opacity: 0.5 }, styled('heatmap')] });
  expect(atSave(before, other, strict)).toEqual([]);
  expect(
    atSave(
      before,
      page({ layers: [styled('heatmap'), neutralLayer('tools', TOOLS)] }, { webmap: null }),
      strict,
    ),
  ).toEqual([]);
  // This one.
  const same = page({ layers: [styled('heatmap', { opacity: 0.5 })] });
  expect(atSave(before, same, strict).map(({ path }) => path)).toEqual([
    '/layers/0/url',
    '/layers/0/style/spec/type',
  ]);
  // Another web map, another basemap: all that they bring.
  const seen = new Map([[OTHER, webMap([feature('b', REPAIRS)], [image('plan', REPAIRS)])]]);
  expect(atSave(page({}), page({ webmap: OTHER }), { protectedLayers: PROTECTED, seen })).toMatchObject([
    { path: '/webmap', layer: 'b' },
    { path: '/basemap', layer: 'plan' },
  ]);
  const from = { from: 'item', item: OTHER } as const;
  seen.set(MAP, SEEN);
  expect(atSave(page({}), page({ from }), { protectedLayers: PROTECTED, seen })).toMatchObject([
    { path: '/basemap' },
  ]);
});
test('hiding a layer that became protected is always allowed, showing it again is not', () => {
  const strict = { policies: [POLICY], protectedLayers: PROTECTED };
  const [shown, hidden] = [styled('heatmap'), styled('heatmap', { visible: false })];
  expect(atSave(page({ layers: [shown] }), page({ layers: [hidden] }), strict)).toEqual([]);
  // Without a setting until then.
  const first = { ...neutralLayer('repairs', REPAIRS), visible: false };
  expect(atSave(page({}), page({ layers: [first] }), strict)).toEqual([]);
  expect(atSave(page({ layers: [shown] }), page({ layers: [] }), strict)).toEqual([]);
  expect(atSave(page({ layers: [hidden] }), page({ layers: [shown] }), strict)).not.toEqual([]);
  // Nor anything else at the same time.
  const other = styled('heatmap', { visible: false, opacity: 0.5 });
  expect(atSave(page({ layers: [shown] }), page({ layers: [other] }), strict)).not.toEqual([]);
  const added = { ...first, added: true };
  expect(atSave(page({}), page({ layers: [added] }), strict)).not.toEqual([]);
});
// The service does nothing else meanwhile: without memory, more than 5 minutes.
test('many maps, layers and indicators are judged at once', () => {
  const address = (name: string, i: number) => `${HOST}/${name}${i}/FeatureServer/0`;
  const layers = Array.from({ length: 300 }, (_, i) => feature(`k${i}`, address('Layer', i)));
  const protectedLayers = Array.from({ length: 300 }, (_, i) => ({
    ...{ url: address('Protected', i), indicator: `i${i}`, name: 'Pannes', threshold: 5 },
  }));
  const definition = page(...Array.from({ length: 200 }, () => ({})));
  const seen = new Map([[MAP, webMap(layers)]]);
  expect(atExport(definition, { seen, protectedLayers })).toEqual([]);
  // What is refused is named in each block.
  seen.set(MAP, SEEN);
  expect(atExport(page({}, {}), { seen, protectedLayers: PROTECTED }).map(({ block }) => block)).toEqual([
    'map-1',
    'map-2',
  ]);
});
// One map holds the service until it is judged.
test('the largest map is judged in less than 100 ms, whatever the catalogue', () => {
  const many = <T>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));
  const address = (i: number) => `${HOST}/Large/FeatureServer/${i}`;
  const readable = many(1500, (i) => ({
    ...{ url: address(i < 200 ? i : 5000 + i), indicator: `i${i}`, name: 'Pannes', threshold: 5 },
  }));
  // Nobody can read the last ones: each may be any layer.
  const unreadable = readable.map((one, i) => ({ ...one, url: `https://h${i}.example/x` }));
  const showsProtected = many(50, (i) => ({ indicator: `i${i}`, threshold: 5 }));
  const policies = many(500, (i) => ({ ...POLICY, layer: address(i), showsProtected }));
  const maps = [
    webMap([{ key: 'a', facts: { url: null, sublayers: many(1000, address) } }]),
    webMap([{ key: 'a', facts: { url: null, sublayers: many(1000, (i) => `https://s${i}.example`) } }]),
    webMap(many(300, (i) => feature(`k${i}`, address(i)))),
  ];
  for (const map of maps)
    for (const protectedLayers of [readable, unreadable]) {
      const asked = rules({ seen: new Map([[MAP, map]]), protectedLayers, policies });
      const start = performance.now();
      refusalsOf(page({}), asked, null).next();
      const time = performance.now() - start;
      expect(time).toBeLessThan(100);
    }
});
test('a key is given back within the limits of an answer', () => {
  const long = new Map([[MAP, webMap([feature('é/~'.repeat(100), REPAIRS)])]]);
  const [refusal] = atExport(page({}), { seen: long, protectedLayers: PROTECTED });
  expect(refusal?.layer).toHaveLength(100);
});
