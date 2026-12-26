import {
  type AppSettings,
  type Indicator,
  newDefinition,
  newMapBlock,
  protectedLayers,
} from '@mapstudio/core';
import { DataError } from '@mapstudio/data';
import { LOCATED, SETTINGS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
// The judgement of the service, to compare with.
import { refusalsOf } from '../../../server/src/maps/check.ts';
import { createMapReader } from '../../../server/src/maps/web-map.ts';
import { type Checked, checkWebmap } from './webmap.ts';

const LAYER = LOCATED.source.layerUrl;
const SERVICE = LAYER.replace(/\/\d+$/, '');
const IMAGE = SERVICE.replace('FeatureServer', 'MapServer');
const HOST = new URL(LAYER).origin;
const OTHER = 'https://other.example/server/rest/services/Roads/FeatureServer/3';
const [MAP, ITEM, WMS, FORBIDDEN] = ['a', 'b', 'c', 'd'].map((sign) => sign.repeat(32)) as [
  ...[string, string, string, string],
];
const hiding = (changes: Partial<Indicator> = {}): AppSettings => ({
  ...SETTINGS,
  indicators: [{ ...LOCATED, disclosureThreshold: 5, ...changes }],
});
const mapOf = (operationalLayers: unknown[], baseMapLayers: unknown[] = []) => ({
  operationalLayers,
  baseMap: { baseMapLayers },
});

/** The answers of the Portal to both. Null: an item without data. */
type Items = Record<string, { info: object; data: unknown }>;
const portalOf = (data: unknown, type = 'Web Map'): Items => ({
  [MAP]: { info: { title: 'Zones', type }, data },
  [ITEM]: {
    info: { type: 'Feature Collection' },
    data: { layers: [{ layerDefinition: { drawingInfo: {} }, url: LAYER }] },
  },
  [WMS]: { info: { type: 'WMS', url: 'https://other.example/wms' }, data: null },
});
/** As `createPortalClient`, which refuses what is not an object. */
const clientOf = (items: Items) => ({
  item: async (id: string) => (items[id]?.info ?? Promise.reject(new DataError('denied'))) as never,
  itemData: async (id: string) => {
    const found = items[id];
    if (!found) throw new DataError('denied');
    if (typeof found.data !== 'object' || found.data === null) throw new DataError('unexpected');
    return found.data as Record<string, unknown>;
  },
});
const check = (items: Items, settings = hiding()): Promise<Checked> =>
  checkWebmap(clientOf(items), MAP, settings, new AbortController().signal);

async function serviceRefuses(items: Items, settings = hiding()) {
  const fetch = async (url: string | URL | Request) => {
    const [, id = '', data] = /items\/([\da-f]{32})(\/data)?/.exec(String(url)) ?? [];
    const found = items[id];
    if (!found) return Response.json({ error: { code: 403 } });
    if (!data) return Response.json(found.info);
    return found.data === null ? new Response('') : Response.json(found.data);
  };
  const see = createMapReader({ portalUrl: 'https://portal.example', fetch, now: () => new Date() });
  const seen = await see({ username: 'rita' } as never, 'token', MAP, { warn: () => {} });
  const definition = newDefinition('page-1');
  definition.pages[0]?.blocks.push(
    newMapBlock('map-1', { mode: 'grid', slot: 'main', order: 0, span: null }, MAP),
  );
  const { policies, maps, indicators } = settings;
  const rules = {
    ...{ policies, maps, protectedLayers: protectedLayers(indicators) },
    seen: new Map([[MAP, seen]]),
  };
  return [...refusalsOf(definition, rules, null)].map(({ kind }) => kind);
}

const FEATURES = { layerType: 'ArcGISFeatureLayer' };
const table = (host: string) => ({
  layerType: 'ArcGISMapServiceLayer',
  url: `${host}/server/rest/services/Other/MapServer`,
  layers: [
    {
      id: 0,
      layerDefinition: {
        source: { type: 'dataLayer', dataSource: { type: 'table', workspaceId: 'w', dataSourceName: 't' } },
      },
    },
  ],
});
test.each<[string, object, 'protected' | 'unknown' | null]>([
  ['a protected layer', { ...FEATURES, url: LAYER }, 'protected'],
  ['its old address', { ...FEATURES, url: `${LAYER.replace('https:', '')}/?token=x` }, 'protected'],
  ['its address with escapes', { ...FEATURES, url: LAYER.replace('Server', '%53erver') }, 'protected'],
  ['its service', { layerType: 'ArcGISMapServiceLayer', url: `${IMAGE}/0` }, 'protected'],
  ['a relay to it', { ...FEATURES, url: `https://relay.example/proxy?url=${LAYER}` }, 'protected'],
  [
    'a group of groups',
    { type: 'GroupLayer', layers: [{ layerType: 'GroupLayer', layers: [{ url: LAYER }] }] },
    'protected',
  ],
  [
    'a symbol that the service draws',
    {
      ...FEATURES,
      url: OTHER,
      layerDefinition: { drawingInfo: { symbol: { url: `${IMAGE}/export?f=image` } } },
    },
    'protected',
  ],
  ['drawings in another item, from it', { type: 'Feature Collection', itemId: ITEM }, 'protected'],
  ['a group in another item', { layerType: 'GroupLayer', itemId: ITEM }, 'unknown'],
  ['rows that say which layers to draw', { layerType: 'CatalogLayer', url: OTHER }, 'unknown'],
  ['a kind that came later', { layerType: 'NewLayer', url: OTHER }, 'unknown'],
  ['a table of the server', table(HOST), 'unknown'],
  ['a table of another server', table('https://other.example'), 'unknown'],
  ['an item that is not shown', { type: 'Feature Collection', itemId: FORBIDDEN }, 'unknown'],
  ['nothing', FEATURES, 'unknown'],
  ['something else on its host', { layerType: 'WMS', url: `${HOST}/wms` }, 'unknown'],
  ['another layer', { ...FEATURES, url: OTHER }, null],
  [
    'a picture of the popups, from its service',
    { ...FEATURES, url: OTHER, popupInfo: { mediaInfos: [{ url: `${IMAGE}/export` }] } },
    'protected',
  ],
  [
    'vector tiles',
    { layerType: 'VectorTileLayer', styleUrl: `${HOST}/x/VectorTileServer/resources/styles/root.json` },
    null,
  ],
  ['a WMS in an item', { layerType: 'WMS', itemId: WMS, url: 'https://other.example/wms' }, null],
  ['the public tiles of the SDK', { layerType: 'OpenStreetMap' }, null],
])('%s: the creation says what the service says', async (_, layer, refused) => {
  for (const data of [mapOf([{ id: 'one', ...layer }]), mapOf([], [{ id: 'one', ...layer }])]) {
    // A basemap that says no kind has tiles: here, only the first of the two.
    const items = portalOf(data);
    expect(await check(items)).toEqual(refused ? { refused } : { title: 'Zones' });
    expect(await serviceRefuses(items)).toHaveLength(refused ? 1 : 0);
    // Nothing is hidden: all may be shown.
    expect(await check(items, hiding({ disclosureThreshold: null }))).toEqual({ title: 'Zones' });
  }
});
test('a map too large to be judged is refused with its reason, only if something is hidden', async () => {
  const layers = (count: number) => mapOf(Array.from({ length: count }, () => ({ ...FEATURES, url: OTHER })));
  const heavy = mapOf([{ ...FEATURES, url: OTHER, popupInfo: Array.from({ length: 50_001 }, () => 1) }]);
  for (const data of [layers(301), heavy]) {
    expect(await check(portalOf(data))).toEqual({ refused: 'too-large' });
    expect(await serviceRefuses(portalOf(data))).toContain('map-too-large');
    expect(await check(portalOf(data), hiding({ disclosureThreshold: null }))).toEqual({ title: 'Zones' });
  }
  expect(await check(portalOf(layers(300)))).toEqual({ title: 'Zones' });
});
test('what is not a map, or not given, is refused', async () => {
  expect(await check(portalOf(mapOf([]), 'Web Scene'))).toEqual({ refused: 'unread' });
  expect(await check(portalOf({}))).toEqual({ refused: 'unread' });
  expect(await check(portalOf(null))).toEqual({ refused: 'unread' });
  expect(await check({})).toEqual({ refused: 'unread' });
});
