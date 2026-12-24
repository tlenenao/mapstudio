import { expect, test } from 'vitest';
import { neutralLayer, neutralSpec } from '../style/index.ts';
import {
  layerFilterSchema,
  layerSettingSchema,
  layerUrlSchema,
  type MapContent,
  mapContentSchema,
  mapSettingsSchema,
  sameLayer,
} from './index.ts';

const URL = 'https://maps.example/server/rest/services/repairs/FeatureServer/0';
const ITEM = '0123456789abcdef0123456789abcdef';
const SYMBOL = { type: 'esriSMS', style: 'esriSMSCircle', color: [0, 0, 0, 255], size: 8 } as const;
const SIMPLE = { type: 'simple', symbol: SYMBOL } as const;
const MAP: MapContent = {
  webmap: ITEM,
  extent: 'auto',
  rotation: 0,
  projection: 'web-map',
  link: null,
  basemap: { source: { from: 'default' }, opacity: 1, grey: false },
  layers: [],
  decor: { legend: 'below', scaleBar: true, north: false, locator: false },
};
const paths = (schema: typeof mapContentSchema | typeof layerSettingSchema, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ path }) => path.join('.')) ?? [];

test.each([
  URL,
  'https://maps.example:6443/arcgis/rest/services/Ateliers%20du%20soir/Réparations_2/MapServer/12',
])('the address %s is that of a layer', (url) => {
  expect(layerUrlSchema.parse(url)).toBe(url);
});
test.each([
  URL.replace('https', 'http'),
  URL.replace('https', 'javascript'),
  URL.replace('maps.', 'user:secret@maps.'),
  URL.replace('maps.', 'user@maps.'),
  `${URL}?token=abc`,
  `${URL}#token=abc`,
  `${URL}/`,
  `${URL}\n`,
  ` ${URL}`,
  URL.replace('/0', ''),
  URL.replace('FeatureServer', 'ImageServer'),
  URL.replace('/repairs', '/token=abc'),
  URL.replace('/repairs', '/repairs;token'),
  URL.replace('/repairs', '/repairs%3Ftoken%3Dabc'),
  URL.replace('.example', '.example:99999'),
  URL.replace('maps.', 'mapſ.'),
  URL.replace('maps.example', '999.1.1.1'),
  URL.replace('.example', '.example.'),
  URL.replace('/repairs', '/repairs%FF'),
  URL.replace('/0', '/00'),
  URL.replace('/repairs', '/..'),
  URL.replace('/repairs', '/%2e%2E'),
  URL.replace('/repairs', '/a\\b'),
  URL.replace('/repairs', '//b'),
  URL.replace('/repairs', `/${'a'.repeat(2000)}`),
])('the address %j is refused', (url) => {
  expect(layerUrlSchema.safeParse(url).success).toBe(false);
});

test('one layer has several addresses', () => {
  const other = URL.replace('repairs', 'Réparations');
  expect(sameLayer(URL, URL.replace('maps.example', 'MAPS.Example:443'))).toBe(true);
  for (const same of ['R%C3%A9parations', 'R%c3%a9parations'])
    expect(sameLayer(other, URL.replace('repairs', same))).toBe(true);
  expect(sameLayer(URL, other)).toBe(false);
  expect(sameLayer(URL, URL.replace('/0', '/1'))).toBe(false);
  expect(sameLayer(URL, URL.replace('.example', '.example:6443'))).toBe(false);
  // What is not the address of a layer is the same as nothing, not even itself.
  for (const bad of ['', `${URL}?token=a`, 'x'.repeat(5000)]) expect(sameLayer(bad, bad)).toBe(false);
});

test('a filter goes from the lowest to the highest', () => {
  const between = (from: number | null, to: number | null) =>
    layerFilterSchema.safeParse({ field: 'cost', test: { is: 'between', from, to } }).success;
  expect([between(1, 2), between(null, 2), between(1, null), between(2, 1)]).toEqual([
    true,
    true,
    true,
    false,
  ]);
  const period = { field: 'closed', test: { is: 'period', period: null } };
  expect(layerFilterSchema.parse(period)).toEqual(period);
  expect(layerFilterSchema.safeParse({ field: 'kind', test: { is: 'one-of', values: [] } }).success).toBe(
    false,
  );
  expect(layerFilterSchema.safeParse({ field: 'kind', test: { is: 'where', sql: '1=1' } }).success).toBe(
    false,
  );
});

test('a neutral layer is as in the web map', () => {
  for (const layer of [neutralLayer('repairs', URL), neutralLayer('tiles', null)])
    expect(layerSettingSchema.parse(layer)).toEqual(layer);
});

const infos = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ value: `${i}`, label: `${i}`, symbol: SYMBOL }));
const breaks = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ classMaxValue: i, label: `${i}`, symbol: SYMBOL }));
const categories = (count: number) => ({
  type: 'uniqueValue',
  field1: 'kind',
  uniqueValueInfos: infos(count),
});
const classes = (count: number) => ({ type: 'classBreaks', field: 'cost', classBreakInfos: breaks(count) });
const others = (count: number) => ({ ...categories(count), defaultSymbol: SYMBOL });
test.each([
  ['10 categories', categories(10), categories(11)],
  ['9 categories and the others', others(9), others(10)],
  ['7 classes', classes(7), classes(8)],
])('a style of the panel draws %s at most, an expert more', (_, most, beyond) => {
  const styled = (spec: object | null, renderer: object) =>
    paths(layerSettingSchema, { ...neutralLayer('repairs', URL), style: { from: null, spec, renderer } });
  const spec = neutralSpec('single');
  expect(styled(spec, most)).toEqual([]);
  expect(styled(spec, beyond)).toEqual(['style.renderer']);
  expect(styled(null, beyond)).toEqual([]);
});

test.each<[string, object, string]>([
  ['drawn without an address', { style: { from: null, spec: null, renderer: SIMPLE } }, 'url'],
  ['filtered without an address', { filters: [{ field: 'zone', test: { is: 'entity' } }] }, 'url'],
  ['added without an address', { added: true }, 'url'],
  ['with a key that is not one', { key: '__proto__' }, 'key'],
  ['too opaque', { opacity: 2 }, 'opacity'],
  ['with an unknown property', { popup: {} }, ''],
])('a layer %s is refused', (_, change, path) => {
  expect(paths(layerSettingSchema, { ...neutralLayer('tiles', null), ...change })).toEqual([path]);
});

test('a map is closed, and its layers have one key each', () => {
  expect(mapContentSchema.parse(MAP)).toEqual(MAP);
  const layers = [neutralLayer('a', URL), neutralLayer('b', URL), neutralLayer('a', null)];
  expect(paths(mapContentSchema, { ...MAP, layers })).toEqual(['layers.2.key']);
  expect(paths(mapContentSchema, { ...MAP, script: '' })).toEqual(['']);
  expect(paths(mapContentSchema, { ...MAP, webmap: URL })).toEqual(['webmap']);
  const extent = { x: 0, y: 0, wkid: 3857, scale: 25_000 };
  expect(paths(mapContentSchema, { ...MAP, webmap: null, extent })).toEqual([]);
  expect(paths(mapContentSchema, { ...MAP, extent: { ...extent, scale: 0 } })).not.toEqual([]);
  expect(paths(mapContentSchema, { ...MAP, extent: { ...extent, y: 1e10 } })).not.toEqual([]);
  expect(paths(mapContentSchema, { ...MAP, link: { block: 'map-2', as: 'inset' } })).toEqual([]);
});

test('the print service has a plain https address', () => {
  const settings = { printUrl: null, basemap: null, labelFonts: ['Example Sans'], freeColors: false };
  expect(mapSettingsSchema.parse(settings)).toEqual(settings);
  const address = 'https://maps.example/print/GPServer/Export%20Web%20Map';
  const read = (printUrl: string) => mapSettingsSchema.safeParse({ ...settings, printUrl }).success;
  expect(read(address)).toBe(true);
  for (const bad of [
    'http://maps.example/print',
    `${address}?token=a`,
    `${address}%3Ftoken%3Da`,
    'https://a:b@maps.example/print',
  ])
    expect(read(bad)).toBe(false);
});
