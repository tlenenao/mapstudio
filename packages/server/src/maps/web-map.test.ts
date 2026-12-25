import { expect, test, vi } from 'vitest';
import { FORBIDDEN_ITEM, INVALID_TOKEN, json, MISSING_ITEM } from '../testing/service.ts';
import { createMapReader, webMapOf } from './web-map.ts';

const HOST = 'https://server.example/arcgis/rest/services';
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
  ['prepared tiles of an item', { layerType: 'VectorTileLayer', itemId: 'b'.repeat(32) }, image()],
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
  ['drawings beside an item', { featureCollection: { layers: [] }, itemId: 'b'.repeat(32) }, UNKNOWN],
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
  ['a public background', { layerType: 'OpenStreetMap' }, image()],
  ['a layer known by its item only', { layerType: 'ArcGISFeatureLayer', itemId: 'b'.repeat(32) }, UNKNOWN],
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
  ['301 layers', mapWith(...Array.from({ length: 301 }, () => layer({})))],
])('%s is not a map that was seen', (_, input) => {
  expect(webMapOf(input)).toBe(null);
});
test('a layer that cannot be read may be anything', () => {
  expect(seen(null)).toEqual([{ ...UNKNOWN[0], key: '' }]);
  expect(seen({ id: 7 })).toEqual([{ ...UNKNOWN[0], key: '' }]);
});

const ITEM = 'c'.repeat(32);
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
    read: (user = amber, item = ITEM) => read(user, 'secret-token', item, { warn }),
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
test('20 maps at once: the others are not seen, and the Portal is not flooded', async () => {
  const release = Promise.withResolvers<void>();
  const { fetch, read } = reading(async () => {
    await release.promise;
    return json(mapWith());
  });
  const all = Array.from({ length: 100 }, (_, i) => read(amber, i.toString(16).padStart(32, '0')));
  release.resolve();
  expect((await Promise.all(all)).filter(Boolean)).toHaveLength(20);
  expect(fetch).toHaveBeenCalledTimes(20);
});
