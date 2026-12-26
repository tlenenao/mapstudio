import type { WebMap } from '@mapstudio/core';
import { describe, expect, test, vi } from 'vitest';
import { FORBIDDEN_ITEM, INVALID_TOKEN, json, MISSING_ITEM } from '../testing/service.ts';
import { createMapReader, webMapOf } from './web-map.ts';

const turns = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};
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
    image('https://a.example', 'https://b.example'),
  ],
  [
    'an imagery service',
    { layerType: 'ArcGISImageServiceLayer', url: `${HOST}/Photo/ImageServer` },
    image('https://server.example'),
  ],
  [
    'tiles of several hosts',
    {
      ...{ layerType: 'WebTiledLayer', subDomains: ['a', 'b'] },
      templateUrl: 'https://{subDomain}.tiles.example/{level}/{col}/{row}.png',
    },
    image('https://a.tiles.example', 'https://b.tiles.example'),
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
    image('https://b.example'),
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
    image('https://a.tiles.example'),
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
    image('https://a.example'),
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
    image('https://a.example', `${HOST}/Repairs/FeatureServer/0`),
  ],
  [
    'an address behind a relay',
    { layerType: 'GeoJSON', url: `https://a.example/proxy?${HOST}/Repairs/FeatureServer/0` },
    image('https://a.example', `${HOST}/Repairs/FeatureServer/0`),
  ],
  [
    'two addresses behind a relay',
    { layerType: 'GeoJSON', url: `https://a.example/x?ref=https://b.example/&url=${HOST}/Repairs/MapServer` },
    image('https://a.example', 'https://b.example', `${HOST}/Repairs/MapServer`),
  ],
  [
    'an address in the path of a relay, or escaped',
    {
      layerType: 'GeoJSON',
      url: `https://a.example/${HOST}/A/MapServer`,
      more: [`https://a.example/?u=%2568ttps%3A%2F%2Fserver.example/rest/services/B/MapServer`],
    },
    image(
      `https://a.example/${HOST}/A/MapServer`,
      `${HOST}/A/MapServer`,
      'https://a.example',
      'https://server.example/rest/services/B/MapServer',
    ),
  ],
  [
    'a relay that wants no protocol, beside the file of a map server',
    { layerType: 'WMS', mapUrl: 'https://a.example/?map=/srv/a.map&u=b.example/rest/services/B/MapServer' },
    image('https://a.example', 'https://b.example/rest/services/B/MapServer'),
  ],
  ...['work\\u0073paceId', 'work%73paceId', 'WORK%2573paceId'].map((word): [string, object, unknown] => [
    `a table of the server, written ${word}`,
    {
      ...{ layerType: 'ArcGISMapServiceLayer', url: `${HOST}/Tools/MapServer` },
      customParameters: { dynamicLayers: `[{"source":{"dataSource":{"${word}":"w"}}}]` },
    },
    UNKNOWN,
  ]),
  [
    'charts, which draw the rows of their layer',
    {
      url: `${HOST}/Tools/FeatureServer/0`,
      charts: [{ series: [{ type: 'barSeries', dataSource: { type: 'layer' } }] }],
    },
    [feature(`${HOST}/Tools/FeatureServer/0`)],
  ],
  [
    'a symbol that a service draws',
    {
      url: `${HOST}/Tools/FeatureServer/0`,
      layerDefinition: {
        drawingInfo: { renderer: { symbol: { url: `${HOST}/Repairs/Map%53erver/export?f=image` } } },
      },
    },
    [feature(`${HOST}/Tools/FeatureServer/0`), ...image(`${HOST}/Repairs/Map%53erver/export`)],
  ],
  [
    'a picture that the layer itself gives',
    {
      url: `${HOST}/Tools/FeatureServer/0`,
      popupInfo: { mediaInfos: [{ value: { sourceURL: `${HOST}/Tools/FeatureServer/0/1/attachments/2` } }] },
    },
    [feature(`${HOST}/Tools/FeatureServer/0`)],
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
    sources: [
      {
        ...{ key: 'base', kind: 'ArcGISTiledMapServiceLayer', isBase: true, filters: [] },
        from: [expect.stringMatching(/^[\w-]{11}$/)],
      },
    ],
  });
  expect(webMapOf({ operationalLayers: [] })).toEqual({ layers: [], basemap: [], sources: [] });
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
  [
    'more than 100 000 letters of addresses',
    mapWith(
      ...Array.from({ length: 60 }, (_, i) => layer({ url: `https://a${i}.example/${'a'.repeat(1900)}` })),
    ),
  ],
  ['a layer too deep', mapWith(Array.from({ length: 200 }).reduce((deep) => ({ deep }), {}))],
  [
    'a group too deep',
    mapWith(Array.from({ length: 200 }).reduce((one) => ({ layerType: 'GroupLayer', layers: [one] }), {})),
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
    // `too-large` for a few tests only.
    read: (user = amber, item = ITEM, isFresh = false) =>
      read(user, 'secret-token', item, { warn }, isFresh) as Promise<WebMap | null>,
  };
}
test('reads the map with the token of the person, in a header only', async () => {
  const { fetch, read } = reading();
  expect(await read()).toEqual({ layers: [], basemap: [], sources: [] });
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
  ['a failure of the network', async () => Promise.reject(new TypeError('secret-token'))],
])('after %s, the map is not seen, and asked again the next time', async (_, answer) => {
  const { fetch, read, warn } = reading(answer);
  expect(await read()).toBe(null);
  expect(await read()).toBe(null);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret-token|amber/);
});
test.each<[string, object, string]>([
  ['another kind of item', { widgets: {} }, 'NOT_A_WEB_MAP'],
  ['more than 2 MB', { ...mapWith(), more: 'a'.repeat(2 * 1024 * 1024) }, 'MAP_TOO_LARGE'],
  ['more than 50 000 values', { ...mapWith(), more: Array(50_000).fill(0) }, 'MAP_TOO_LARGE'],
])('%s is not read again and again', async (_, content, reason) => {
  const { fetch, read, warn } = reading(async () => json(content));
  // Not as a map that the Portal does not show: the person can make this one smaller.
  const answer = reason === 'MAP_TOO_LARGE' ? 'too-large' : null;
  expect(await read()).toBe(answer);
  expect(await read()).toBe(answer);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenLastCalledWith({ reason }, 'web map not seen');
  // An export reads all again.
  await read(amber, ITEM, true);
  expect(fetch).toHaveBeenCalledTimes(2);
});
test('one map at once for each person, and 3 answers received at once for the service', async () => {
  const [release, end] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let [now, most] = [0, 0];
  const { fetch, read } = reading(async () => {
    await release.promise;
    const received = async function* () {
      most = Math.max(most, ++now);
      await end.promise;
      now--;
      yield Buffer.from(JSON.stringify(mapWith()));
    };
    return { status: 200, body: received() } as unknown as Response;
  });
  const ask = (username: string, maps: number) =>
    Array.from({ length: maps }, (_, i) => read({ ...amber, username }, i.toString(16).padStart(32, '0')));
  const all = ask('amber', 40);
  await turns();
  expect(fetch).toHaveBeenCalledTimes(1);
  // A slow Portal takes no place: ten people more are heard at once.
  for (let i = 0; i < 10; i++) all.push(...ask(`person-${i}`, 10));
  await turns();
  expect(fetch).toHaveBeenCalledTimes(11);
  release.resolve();
  await turns();
  expect(now).toBe(3);
  end.resolve();
  expect((await Promise.all(all)).filter(Boolean)).toHaveLength(140);
  expect(most).toBe(3);
});
test('nobody waits more than 10 seconds for a turn', async () => {
  vi.useFakeTimers();
  try {
    const { fetch, read, warn } = reading(() => new Promise(() => {}));
    void read();
    const second = read(amber, '0'.repeat(32));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await second).toBe(null);
    expect(warn).toHaveBeenCalledWith({ reason: 'PORTAL_BUSY' }, 'web map not seen');
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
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
test('an export does not take the answer of a question asked before it', async () => {
  const release = Promise.withResolvers<void>();
  let layers: unknown[] = [];
  const { fetch, read } = reading(async () => {
    const answer = json(mapWith(...layers));
    if (layers.length === 0) await release.promise;
    return answer;
  });
  const old = read();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  layers = [layer({ url: `${HOST}/Repairs/FeatureServer/0` })];
  const fresh = read(amber, ITEM, true);
  release.resolve();
  expect((await fresh)?.layers).toHaveLength(1);
  expect((await old)?.layers).toHaveLength(0);
  // Nor is the old answer kept.
  expect((await read())?.layers).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});
test('keeps 40 maps for each person', async () => {
  const { fetch, read } = reading();
  await read({ ...amber, username: 'jade' });
  for (let i = 0; i < 41; i++) await read(amber, i.toString(16).padStart(32, '0'));
  fetch.mockClear();
  await read(amber, '1'.padStart(32, '0'));
  await read({ ...amber, username: 'jade' });
  expect(fetch).toHaveBeenCalledTimes(0);
  await read(amber, '0'.repeat(32));
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe('a layer whose content is in an item', () => {
  const OTHER = 'd'.repeat(32);
  const notes = { type: 'Feature Collection', layerType: 'ArcGISFeatureLayer', itemId: OTHER };
  const wms = { layerType: 'WMS', itemId: OTHER, url: 'https://a.example/wms' };
  const drawings = { layers: [{ layerDefinition: {}, featureSet: {} }] };
  const EMPTY = {};
  test.each<[string, object, object, object, unknown]>([
    ['drawings', notes, { type: 'Feature Collection', url: null }, drawings, image()],
    [
      'drawings beside an address',
      { ...notes, url: `${HOST}/Tools/FeatureServer/0` },
      { type: 'Feature Collection' },
      { layers: [{ url: `${HOST}/Repairs/FeatureServer/0` }] },
      image(`${HOST}/Tools/FeatureServer/0`, `${HOST}/Repairs/FeatureServer/0`),
    ],
    [
      'drawings of a third item',
      notes,
      { type: 'Feature Collection' },
      { layers: [{ itemId: ITEM }] },
      UNKNOWN,
    ],
    ['a service instead of drawings', notes, { type: 'Feature Service' }, {}, UNKNOWN],
    ['an item that is not shown', notes, FORBIDDEN_ITEM, FORBIDDEN_ITEM, UNKNOWN],
    [
      'a WMS',
      wms,
      { type: 'WMS', url: 'https://b.example/wms' },
      { mapUrl: 'https://c.example/wms' },
      image('https://a.example', 'https://b.example', 'https://c.example'),
    ],
    // As the Portal gives an ordinary WMS.
    [
      'a WMS without data',
      wms,
      { type: 'WMS', url: 'https://b.example/wms' },
      EMPTY,
      image('https://a.example', 'https://b.example'),
    ],
    ['drawings without data', notes, { type: 'Feature Collection' }, EMPTY, UNKNOWN],
    ['an item that is no identifier', { ...notes, itemId: '../../portals/self' }, {}, {}, UNKNOWN],
  ])('%s', async (_, one, info, data, expected) => {
    const { fetch, read } = reading(async (url) =>
      data === EMPTY && url.includes(`${OTHER}/data?`)
        ? new Response('')
        : json(url.includes(ITEM) ? mapWith(layer(one)) : url.includes('/data?') ? data : info),
    );
    expect((await read())?.layers).toEqual(expected);
    for (const [url, init] of fetch.mock.calls) {
      expect(String(url)).toMatch(
        /^https:\/\/portal\.example\/portal\/sharing\/rest\/content\/items\/[cd]{32}/,
      );
      expect(init).toMatchObject({ redirect: 'error' });
    }
  });
});

test('reads 10 items for one map, and the layers of the others stay unknown', async () => {
  const notes = (i: number) => ({
    ...{ id: `n${i}`, type: 'Feature Collection', layerType: 'ArcGISFeatureLayer' },
    itemId: i.toString(16).padStart(32, '0'),
  });
  const { fetch, read } = reading(async (url) =>
    json(
      url.includes(ITEM)
        ? mapWith(...Array.from({ length: 12 }, (_, i) => notes(i)))
        : url.includes('/data?')
          ? { layers: [] }
          : { type: 'Feature Collection' },
    ),
  );
  const map = await read();
  expect(map?.layers.map(({ facts }) => facts.sublayers)).toEqual([...Array(10).fill([]), ...[null, null]]);
  expect(fetch).toHaveBeenCalledTimes(21);
});

// The service answers nobody else meanwhile: a map of 3.9 MB once held it for 21 seconds.
describe('the largest maps never hold the service', () => {
  const many = <T>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));
  const file = (...layers: unknown[]) => JSON.stringify(mapWith(...layers));
  const signs = ['?', '#', '/', '.', '0', '%25', '%2525', '\\', 'http', 'https:/', '{', '=//a&', '\ufdfa'];
  const hosts = many(50, (i) => `h${i}`);
  const cases: [string, string][] = [
    ...signs.map((sign): [string, string] => [
      `addresses of ${sign}`,
      file(
        ...many(50, (i) =>
          layer({ url: `https://a${i}.example/MapServer/${sign.repeat(1900 / sign.length)}x` }),
        ),
      ),
    ]),
    [
      'addresses for 50 hosts',
      file(
        ...many(105, (i) => ({
          ...{ layerType: 'WebTiledLayer', templateUrl: 'https://a.example', subDomains: hosts },
          urls: many(19, (j) => `https://{subDomain}.${i}x${j}.example/${'?'.repeat(1900)}`),
        })),
      ),
    ],
    ...['%2525', '%25', '\\u00', 'work', '/', ' ', 'a', '%41'].flatMap((sign): [string, string][] => {
      const text = sign.repeat(1_900_000 / JSON.stringify(sign).length);
      return [
        [`a long text of ${sign}`, file(layer({ text }))],
        [`a long picture of ${sign}`, file(layer({ popupInfo: `https://a.example/${text}` }))],
      ];
    }),
    ['as many values as allowed', file(layer(Object.fromEntries(many(49_900, (i) => [`key${i}`, `/${i}`]))))],
    [
      'as many pictures as allowed',
      file(layer({ popupInfo: many(49_000, (i) => `https://a.example/${i}/MapServe%7`) })),
    ],
    [
      'groups in groups',
      `{"operationalLayers":[${'{"layerType":"GroupLayer","layers":['.repeat(30_000)}${']}'.repeat(30_000)}]}`,
    ],
  ];
  /** The longest time, in milliseconds, during which nothing else could run. */
  async function held(body: string): Promise<number> {
    const { read } = reading(async () => new Response(body));
    let longest = 0;
    let last = performance.now();
    const look = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      timer = setImmediate(look);
    };
    let timer = setImmediate(look);
    await read();
    clearImmediate(timer);
    return longest;
  }
  test.each(cases)('%s', async (_, body) => {
    let time = await held(body);
    // Another program may have slowed the first ones.
    for (let again = 0; again < 2 && time >= 100; again++) time = Math.min(time, await held(body));
    expect(time).toBeLessThan(100);
  });
});
