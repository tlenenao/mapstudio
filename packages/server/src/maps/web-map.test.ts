import { sameLayer } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { FORBIDDEN_ITEM, INVALID_TOKEN, json, MISSING_ITEM } from '../testing/service.ts';
import { createMapReader, webMapOf } from './web-map.ts';

const HOST = 'https://server.example/arcgis/rest/services';
const ITEM = 'c'.repeat(32);
const layer = (more: object) => ({ id: 'a', title: 'A', visibility: true, opacity: 1, ...more });
const mapWith = (...operationalLayers: unknown[]) => ({
  ...{ operationalLayers, version: '2.31', authoringApp: 'ArcGISMapViewer' },
  baseMap: { title: 'Fond', baseMapLayers: [] },
});
const seen = (one: unknown) => webMapOf(mapWith(one))?.layers;
const image = (...sublayers: string[]) => [{ key: 'a', facts: { url: null, sublayers } }];
const feature = (url: string, key = 'a') => ({ key, facts: { url, sublayers: [] } });
const UNKNOWN = [{ key: 'a', facts: { url: null, sublayers: null } }];

test.each<[string, object, unknown]>([
  [
    'a feature layer',
    { layerType: 'ArcGISFeatureLayer', url: `${HOST}/Repairs/FeatureServer/0` },
    [feature(`${HOST}/Repairs/FeatureServer/0`)],
  ],
  [
    'an old address',
    { url: 'http://server.example/arcgis/rest/services/Repairs/FeatureServer/0/?token=x' },
    [feature(`${HOST}/Repairs/FeatureServer/0`)],
  ],
  [
    'an address without its protocol',
    { url: '//server.example/arcgis/rest/services/Repairs/FeatureServer/0' },
    [feature(`${HOST}/Repairs/FeatureServer/0`)],
  ],
  [
    'a map image, whatever it says of its layers',
    {
      layerType: 'ArcGISMapServiceLayer',
      url: `${HOST}/Repairs/MapServer`,
      layers: [{ id: 3 }],
      visibleLayers: [3],
    },
    image(`${HOST}/Repairs/MapServer`),
  ],
  // It may be a group: its number says nothing of what it draws.
  [
    'a map image of one layer',
    { layerType: 'ArcGISMapServiceLayer', url: `${HOST}/Repairs/MapServer/3` },
    image(`${HOST}/Repairs/MapServer`),
  ],
  [
    'a WMS, whose images may come from elsewhere',
    { layerType: 'WMS', url: 'https://a.example/wms', mapUrl: 'https://b.example/wms' },
    image('https://a.example/wms', 'https://b.example/wms'),
  ],
  [
    'an imagery service',
    { layerType: 'ArcGISImageServiceLayer', url: `${HOST}/Photo/ImageServer` },
    image(`${HOST}/Photo/ImageServer`),
  ],
  [
    'tiles of several hosts',
    {
      ...{ layerType: 'WebTiledLayer', subDomains: ['a', 'b'] },
      templateUrl: 'https://{subDomain}.tiles.example/{level}/{col}/{row}.png',
    },
    image(
      'https://a.tiles.example/{level}/{col}/{row}.png',
      'https://b.tiles.example/{level}/{col}/{row}.png',
    ),
  ],
  [
    'prepared tiles',
    { layerType: 'VectorTileLayer', styleUrl: 'https://server.example/x/root.json' },
    image(),
  ],
  ['prepared tiles of an item', { layerType: 'VectorTileLayer', itemId: ITEM }, image()],
  [
    'tiles that say a feature layer',
    { layerType: 'VectorTileLayer', url: `${HOST}/Repairs/FeatureServer/0` },
    [feature(`${HOST}/Repairs/FeatureServer/0`)],
  ],
  ['drawings kept in the map', { featureCollection: { layers: [] } }, image()],
  // Whoever writes a web map writes both: the SDK reads the address, or the item.
  [
    'drawings beside the address of a WMS',
    { layerType: 'WMS', featureCollection: {}, mapUrl: 'https://b.example/wms' },
    image('https://b.example/wms'),
  ],
  [
    'drawings beside the address of tiles',
    {
      layerType: 'WebTiledLayer',
      featureCollection: {},
      templateUrl: `${HOST}/Repairs/MapServer/tile/{level}`,
    },
    image(`${HOST}/Repairs/MapServer/tile/{level}`),
  ],
  ['drawings beside an item', { featureCollection: { layers: [] }, itemId: ITEM }, UNKNOWN],
  [
    'tiles whose host is written in capitals',
    { layerType: 'WebTiledLayer', subDomains: ['a'], templateUrl: 'https://{SUBDOMAIN}.tiles.example/1' },
    image('https://a.tiles.example/1'),
  ],
  [
    'tiles whose host is not said',
    { layerType: 'WebTiledLayer', templateUrl: 'https://{subDomain}.tiles.example/{level}' },
    UNKNOWN,
  ],
  [
    'a host that would hide the service',
    {
      ...{ layerType: 'WebTiledLayer', subDomains: ['Repairs'] },
      templateUrl: `${HOST}/{subDomain}{other}/MapServer/tile/{level}`,
    },
    UNKNOWN,
  ],
  ['a public background', { layerType: 'OpenStreetMap' }, image()],
  ['a public background of an old map', { type: 'BingMapsAerial' }, image()],
  // The SDK reads the address, the item or the table, wherever they are.
  [
    'drawings that say an address themselves',
    { featureCollection: { layers: [{ layerDefinition: {}, url: `${HOST}/Repairs/FeatureServer/0` }] } },
    [feature(`${HOST}/Repairs/FeatureServer/0`)],
  ],
  ['drawings that say an item themselves', { featureCollection: { layers: [{ itemId: ITEM }] } }, UNKNOWN],
  [
    'a collection of an item, beside an address',
    { type: 'Feature Collection', itemId: ITEM, url: `${HOST}/Tools/FeatureServer/0` },
    UNKNOWN,
  ],
  [
    'a layer of an item, beside its address',
    { layerType: 'ArcGISFeatureLayer', itemId: ITEM, url: `${HOST}/Tools/FeatureServer/0` },
    [feature(`${HOST}/Tools/FeatureServer/0`)],
  ],
  [
    'a layer of an item, beside an address that is not read',
    { layerType: 'ArcGISFeatureLayer', itemId: ITEM, templateUrl: 'https://a.example/1' },
    UNKNOWN,
  ],
  [
    'tiles of an item, beside their address',
    { layerType: 'WebTiledLayer', itemId: ITEM, templateUrl: 'https://a.example/1' },
    image('https://a.example/1'),
  ],
  [
    'a WMS whose images come from its item',
    { layerType: 'WMS', itemId: ITEM, url: 'https://a.example/wms' },
    UNKNOWN,
  ],
  [
    'a sublayer with its own address',
    {
      ...{ layerType: 'ArcGISMapServiceLayer', url: `${HOST}/Tools/MapServer` },
      layers: [{ id: 0, layerUrl: `${HOST}/Repairs/FeatureServer/0` }],
    },
    image(`${HOST}/Tools/MapServer`, `${HOST}/Repairs/FeatureServer/0`),
  ],
  [
    'a sublayer on another table of the server',
    {
      ...{ layerType: 'ArcGISMapServiceLayer', url: `${HOST}/Tools/MapServer` },
      layers: [{ id: 0, layerDefinition: { source: { type: 'dataLayer', dataSource: { type: 'table' } } } }],
    },
    UNKNOWN,
  ],
  [
    'an address under a name that nobody knows',
    {
      layerType: 'CSV',
      url: 'https://a.example/a.csv',
      later: { from: [`${HOST}/Repairs/FeatureServer/0`] },
    },
    image('https://a.example/a.csv', `${HOST}/Repairs/FeatureServer/0`),
  ],
  [
    'an address behind a relay',
    { layerType: 'GeoJSON', url: `https://a.example/proxy?${HOST}/Repairs/FeatureServer/0` },
    image('https://a.example/proxy', `${HOST}/Repairs/FeatureServer/0`),
  ],
  [
    'pictures and links, which are not rows',
    {
      url: `${HOST}/Tools/FeatureServer/0`,
      popupInfo: { mediaInfos: [{ value: { sourceURL: `${HOST}/a.png` } }] },
      layerDefinition: { drawingInfo: { renderer: { symbol: { url: `${HOST}/b.png` } } } },
    },
    [feature(`${HOST}/Tools/FeatureServer/0`)],
  ],
  [
    'a kind of layer that is not known',
    { layerType: 'NextLayer', url: `${HOST}/Tools/FeatureServer/0` },
    UNKNOWN,
  ],
  [
    'a layer whose rows say which layers to draw',
    { layerType: 'CatalogLayer', url: `${HOST}/Tools/FeatureServer/0` },
    UNKNOWN,
  ],
  ['a layer known by its item only', { layerType: 'ArcGISFeatureLayer', itemId: ITEM }, UNKNOWN],
  ['an address that is no text', { url: { a: 1 } }, UNKNOWN],
  ['an endless address', { url: `https://a.example/${'a'.repeat(3000)}` }, UNKNOWN],
])('%s', (_, more, expected) => {
  expect(seen(layer(more))).toEqual(expected);
});
test('the layers of a group, however deep, and nothing for the group', () => {
  const leaf = (id: string) => ({ id, url: `${HOST}/${id}/FeatureServer/0` });
  const group = {
    id: 'g',
    layerType: 'GroupLayer',
    layers: [
      leaf('A'),
      { ...leaf('x'), url: undefined, id: 'h', layerType: 'GroupLayer', layers: [leaf('B')] },
    ],
  };
  expect(seen(group)).toEqual([
    feature(`${HOST}/A/FeatureServer/0`, 'A'),
    feature(`${HOST}/B/FeatureServer/0`, 'B'),
  ]);
  expect(seen({ id: 'a', layerType: 'GroupLayer' })).toEqual(UNKNOWN);
});
test('the basemap is apart, as old maps wrote it too', () => {
  const baseMap = { baseMapLayers: [{ id: 'base', url: `${HOST}/Plan/MapServer`, isReference: false }] };
  expect(webMapOf({ ...mapWith(), baseMap })).toEqual({
    layers: [],
    basemap: [{ key: 'base', facts: { url: null, sublayers: [`${HOST}/Plan/MapServer`] } }],
  });
  expect(webMapOf({ operationalLayers: [] })).toEqual({ layers: [], basemap: [] });
});
test.each<[string, unknown]>([
  ['nothing', null],
  ['another kind of item', { widgets: {} }],
  ['a list', []],
  ['layers that are no list', { operationalLayers: { 0: {} } }],
  ['a basemap that is no object', { operationalLayers: [], baseMap: 'plan' }],
  [
    'more than 1000 addresses',
    mapWith(
      ...Array.from({ length: 21 }, (_, i) => ({
        ...{ layerType: 'WebTiledLayer', templateUrl: `https://{subDomain}.b${i}.example/1` },
        subDomains: Array.from({ length: 50 }, (_, host) => `h${host}`),
      })),
    ),
  ],
  ['301 layers', mapWith(...Array.from({ length: 301 }, () => layer({})))],
])('%s is not a map that was seen', (_, input) => {
  expect(webMapOf(input)).toBe(null);
});
test('a layer that cannot be read may be anything', () => {
  expect(seen(null)).toEqual([{ ...UNKNOWN[0], key: '' }]);
  expect(seen({ id: 7 })).toEqual([{ ...UNKNOWN[0], key: '' }]);
});

const amber = { username: 'amber', rights: [], groups: [] };
function reading(answer: (url: string) => Promise<Response> = async () => json(mapWith())) {
  const clock = { now: 1_000_000 };
  const warn = vi.fn();
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => answer(String(url)));
  const read = createMapReader({
    ...{ portalUrl: 'https://portal.example/portal', fetch, now: () => new Date(clock.now) },
  });
  return {
    clock,
    warn,
    fetch,
    read: (user = amber, item = ITEM, isFresh = false) => read(user, 'secret-token', item, { warn }, isFresh),
  };
}
test('reads the map with the token of the person, in a header only', async () => {
  const { fetch, read } = reading();
  expect(await read()).toEqual({ layers: [], basemap: [] });
  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(url).toBe(`https://portal.example/portal/sharing/rest/content/items/${ITEM}/data?f=json`);
  expect(init).toMatchObject({
    headers: { 'X-Esri-Authorization': 'Bearer secret-token' },
    redirect: 'error',
  });
});
test('asks once in 5 minutes for each person: another one may not see this map', async () => {
  const { clock, fetch, read } = reading();
  await Promise.all([read(), read()]);
  clock.now += 5 * 60_000 - 1;
  await read();
  expect(fetch).toHaveBeenCalledTimes(1);
  await read({ ...amber, username: 'jade' });
  await read(amber, 'd'.repeat(32));
  expect(fetch).toHaveBeenCalledTimes(3);
  clock.now += 1;
  await read();
  expect(fetch).toHaveBeenCalledTimes(4);
});
test.each<[string, () => Promise<Response>]>([
  ['a missing item, with status 200', async () => json(MISSING_ITEM)],
  ['a forbidden item, with status 200', async () => json(FORBIDDEN_ITEM)],
  ['a token that is over, with status 200', async () => json(INVALID_TOKEN)],
  ['status 503', async () => new Response('secret-token', { status: 503 })],
  ['the page of a proxy', async () => new Response('<html>secret-token')],
  ['an item without data', async () => new Response('')],
  ['another kind of item', async () => json({ widgets: {} })],
  ['more than 4 MB', async () => json({ ...mapWith(), more: 'a'.repeat(4 * 1024 * 1024) })],
  ['an endless depth', async () => new Response(`{"operationalLayers":${'['.repeat(200_000)}`)],
  ['a failure of the network', async () => Promise.reject(new TypeError('secret-token'))],
])('after %s, the map is not seen, and asked again the next time', async (_, answer) => {
  const { fetch, read, warn } = reading(answer);
  expect(await read()).toBe(null);
  expect(await read()).toBe(null);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret-token|amber/);
});
test('20 maps at once for each person: the others wait, and nobody waits for someone else', async () => {
  const release = Promise.withResolvers<void>();
  const { fetch, read } = reading(async (url) => {
    if (!url.includes(ITEM)) await release.promise;
    return json(mapWith());
  });
  const all = Array.from({ length: 300 }, (_, i) => read(amber, i.toString(16).padStart(32, '0')));
  expect(await read({ ...amber, username: 'jade' })).not.toBe(null);
  expect(fetch).toHaveBeenCalledTimes(21);
  release.resolve();
  // A flood is not kept waiting.
  expect((await Promise.all(all)).filter(Boolean)).toHaveLength(220);
});
test('reads again what it keeps when asked to, and keeps the new answer', async () => {
  let layers: unknown[] = [];
  const { fetch, read } = reading(async () => json(mapWith(...layers)));
  await read();
  layers = [layer({ url: `${HOST}/Repairs/FeatureServer/0` })];
  expect((await read())?.layers).toHaveLength(0);
  expect((await read(amber, ITEM, true))?.layers).toHaveLength(1);
  expect((await read())?.layers).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});
// The service does nothing else meanwhile: 60 000 slashes took 3 seconds.
test('an address made to be slow is not', () => {
  const [slashes, dots, zeros] = ['/', '.', '0'].map((sign) => `${sign.repeat(1900)}x`);
  const start = performance.now();
  const long = { layerType: 'WebTiledLayer', templateUrl: 'https://{subDomain}', subDomains: [] as string[] };
  expect(seen(layer({ ...long, subDomains: [`${'/'.repeat(60_000)}x`] }))).toEqual(UNKNOWN);
  const urls = Array.from({ length: 290 }, (_, i) => [
    `https://a${i}.example${slashes}`,
    `https://a${i}${dots}`,
    `https://a${i}.example/MapServer/${zeros}`,
    `https://a${i}.example/%${'25'.repeat(900)}41`,
  ]);
  for (const kind of [0, 1, 2, 3]) {
    const map = webMapOf(mapWith(...urls.map((all) => layer({ url: all[kind] }))));
    for (const { facts } of map?.layers ?? [])
      for (const url of facts.sublayers ?? []) sameLayer(url, `${HOST}/Repairs/FeatureServer/0`);
  }
  expect(performance.now() - start).toBeLessThan(1000);
});
