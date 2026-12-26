import {
  type Definition,
  type Indicator,
  type Label,
  type LayerFilter,
  type LayerPolicy,
  type LayerSetting,
  labelingInfoOf,
  neutralLayer,
  newDefinition,
  newMapBlock,
  USUAL_BASEMAP,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { config } from '../testing/service.ts';
import { createJudge } from './judge.ts';
import { createMapReader, webMapOf } from './web-map.ts';

const HOST = 'https://server.example/arcgis/rest/services';
const [TOOLS, REPAIRS] = [`${HOST}/Tools/FeatureServer/0`, `${HOST}/Repairs/FeatureServer/0`];
const TILES = 'https://tiles.example/arcgis/rest/services/World/MapServer';
const VECTOR = 'https://tiles.example/arcgis/rest/services/World/VectorTileServer';
const PHOTO = `${HOST}/Photo/ImageServer`;
const STYLE = 'https://portal.example/portal/sharing/rest/content/items/abc/resources/styles/root.json';
const ITEM = 'a'.repeat(32);
const FC = { layers: [{ layerDefinition: { name: 'n' }, featureSet: {} }] };
/** A web map with a layer of each kind, as the Portal gives it. */
const WEB_MAP = {
  operationalLayers: [
    { id: 'plain', layerType: 'ArcGISFeatureLayer', url: TOOLS },
    {
      ...{ id: 'kept', layerType: 'ArcGISFeatureLayer', url: `${HOST}/Kept/FeatureServer/0` },
      layerDefinition: { definitionExpression: "state = 'new) AND (' OR open = 1" },
    },
    {
      ...{ id: 'image', layerType: 'ArcGISMapServiceLayer', url: `${HOST}/Plan/MapServer` },
      layers: [{ id: 2, layerDefinition: { definitionExpression: 'year = 2025' } }, { id: 3 }],
    },
    {
      ...{ id: 'photo', layerType: 'ArcGISImageServiceLayer', url: PHOTO },
      mosaicRule: { mosaicMethod: 'esriMosaicNone', where: 'year = 2025' },
    },
    { id: 'group', layerType: 'GroupLayer', layers: [{ id: 'inner', url: `${HOST}/Inner/FeatureServer/4` }] },
    { id: 'whole', url: `${HOST}/Whole/FeatureServer` },
    { id: 'wms', type: 'WMS', url: 'https://wms.example/a', mapUrl: 'https://wms.example/draw' },
    {
      ...{
        id: 'wmts',
        layerType: 'WebTiledLayer',
        templateUrl: 'https://wmts.example/t/{level}/{col}/{row}',
      },
      wmtsInfo: { url: 'https://wmts.example/capabilities' },
    },
    {
      ...{ id: 'tiled', layerType: 'WebTiledLayer', subDomains: ['a', 'b'] },
      templateUrl: 'https://{subDomain}.web.example/{level}/{col}/{row}.png',
    },
    { id: 'csv', type: 'CSV', url: 'https://files.example/a.csv' },
    { id: 'notes', layerType: 'ArcGISFeatureLayer', featureCollection: FC },
    { id: 'item', layerType: 'ArcGISFeatureLayer', itemId: 'd'.repeat(32) },
  ],
  baseMap: {
    baseMapLayers: [
      { id: 'tiles', layerType: 'ArcGISTiledMapServiceLayer', url: TILES },
      { layerType: 'VectorTileLayer', styleUrl: `${VECTOR}/resources/styles/root.json` },
      { id: 'styled', layerType: 'VectorTileLayer', styleUrl: STYLE },
      { id: 'osm', type: 'OpenStreetMap' },
    ],
  },
};
type Given = {
  webMap?: object | null;
  webmap?: string | null;
  layers?: LayerSetting[];
  source?: { from: 'web-map' | 'default' | 'none' } | { from: 'item'; item: string };
  policies?: Partial<LayerPolicy>[];
  hidden?: string[];
  isAtlas?: boolean;
  /** What the Portal says of itself. */
  portal?: object;
  usual?: object;
  now?: string;
  /** The same map, on this page of four with four maps each. */
  page?: number;
};
const PAGES = [0, 1, 2, 3].map((page) => [0, 1, 2, 3].map((map) => `map-${page}-${map}`));
const EMPTY = JSON.stringify({ operationalLayers: [] });
async function judged(operationalLayers: unknown[], given: Given = {}, more: object = {}): Promise<string> {
  const { webMap = WEB_MAP, webmap = ITEM, layers = [], source = { from: 'web-map' } } = given;
  const block = newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, webmap);
  const definition: Definition = {
    ...newDefinition('page'),
  };
  const map = { ...block, layers, basemap: { source, opacity: 1, grey: false } as never };
  const ids = given.page === undefined ? [['map']] : PAGES;
  definition.pages = ids.map((page, i) => ({
    id: `page-${i}`,
    grid: null,
    blocks: page.map((id) => ({ ...map, id })),
  }));
  const at = PAGES[given.page ?? 0]?.[3] ?? '';
  definition.parameters.entity = { level: 'zone', code: "Z'1" };
  const policies = (given.policies ?? []).map((one) => ({
    ...{ id: 'p', version: 1, layer: TOOLS, types: null, palettes: null, size: null, labelFields: null },
    ...{ filterFields: null, expert: false, showsProtected: [], ...one },
  }));
  const indicators = (given.hidden ?? []).map((layerUrl) => ({
    ...{ id: 'hidden', name: 'Hidden', disclosureThreshold: 5, references: [], source: { layerUrl } },
  })) as unknown as Indicator[];
  const judge = createJudge(
    {
      protection: async () => ({ indicators, policies, isWhole: true, offered: [], used: new Map() }),
    } as unknown as Parameters<typeof createJudge>[0],
    { ...config.deployment, maps: { ...config.deployment.maps, labelFonts: ['Noto Sans'] } },
    () => new Date(given.now ?? '2026-01-15T10:00:00Z'),
  );
  const ofPortal = createMapReader({
    ...{ portalUrl: 'https://portal.example/portal', now: () => new Date() },
    fetch: async () => Response.json(given.portal),
  });
  const seeMap = async (item: string) =>
    given.portal && item === USUAL_BASEMAP
      ? ofPortal({ username: 'amber' }, 'token', item, { warn() {} })
      : webMapOf(item === ITEM ? webMap : (given.usual ?? null));
  const template = JSON.stringify({ mapOptions: {}, operationalLayers, ...more });
  try {
    await judge.forExport(
      { log: { warn() {} }, seeMap } as unknown as Parameters<typeof judge.forExport>[0],
      definition,
      given.page === undefined
        ? [{ block: 'map', template }]
        : PAGES.flat().map((block) => ({ block, template: block === at ? template : EMPTY })),
      { isAtlas: given.isAtlas ?? false },
    );
    return 'passes';
  } catch (error) {
    const { kind, block } = (error as { body: { kind: string; block: string } }).body;
    expect(block).toBe(given.page === undefined ? 'map' : at);
    return kind;
  }
}
const plain = { id: 'plain', layerType: 'ArcGISFeatureLayer', url: TOOLS };
const kept = (definitionExpression?: string) => ({
  ...{ id: 'kept', layerType: 'ArcGISFeatureLayer', url: `${HOST}/Kept/FeatureServer/0` },
  layerDefinition: { definitionExpression },
});
const KEPT = "state = 'new) AND (' OR open = 1";
const sublayer = (id: number, definitionExpression?: string) => ({
  ...{ id, name: 'n' },
  layerDefinition: { definitionExpression, source: { type: 'mapLayer', mapLayerId: id } },
});
const image = (...layers: object[]) => ({
  ...{ id: 'image', layerType: 'ArcGISMapServiceLayer', url: `${HOST}/Plan/MapServer`, layers },
});
const photo = (where?: string) => ({
  ...{ id: 'photo', layerType: 'ArcGISImageServiceLayer', url: PHOTO },
  ...(where !== undefined && { mosaicRule: { where } }),
});

// As the map SDK writes them for the print service.
test.each<[string, object]>([
  ['a feature layer', plain],
  ['another writing of its address', { ...plain, url: TOOLS.replace('server.', 'SERVER.') }],
  ['a server that wants a token', { ...plain, additionalTokens: [{ url: `${HOST}/` }] }],
  ['the filter of the web map', kept(KEPT)],
  ['this filter once dressed', kept(`(${KEPT})`)],
  ['nothing at all', kept('1=0')],
  ['a map image, some of its layers', image(sublayer(3), sublayer(2, 'year = 2025'))],
  ['an imagery service', photo('year = 2025')],
  [
    'a layer of a group',
    { id: 'inner', layerType: 'ArcGISFeatureLayer', url: `${HOST}/Inner/FeatureServer/4` },
  ],
  ['the first layer of a service', { ...plain, id: 'whole', url: `${HOST}/Whole/FeatureServer/0` }],
  ['a WMS', { id: 'wms', type: 'wms', url: 'https://wms.example/draw', visibleLayers: ['1'] }],
  ['a WMTS', { id: 'wmts', type: 'wmts', url: 'https://wmts.example/capabilities', layer: 'l' }],
  [
    'web tiles',
    {
      ...{ id: 'tiled', type: 'WebTiledLayer', subDomains: ['a', 'b'] },
      urlTemplate: 'https://{subDomain}.web.example/{level}/{col}/{row}.png',
    },
  ],
  ['a public CSV', { id: 'csv', type: 'CSV', url: 'https://files.example/a.csv', layerDefinition: {} }],
  ['the rows of a CSV', { id: 'csv', featureCollection: FC }],
  ['drawings, under a name of the SDK', { id: 'notes_0', featureCollection: FC }],
  ['groups of points, as a picture', { id: 'plain', type: 'image', extent: {} }],
  ['tiles', { id: 'tiles', layerType: 'ArcGISTiledMapServiceLayer', url: TILES }],
  [
    'vector tiles, under a name of the SDK',
    {
      ...{ id: '18f-layer-2', type: 'VectorTileLayer', styleUrl: `${VECTOR}/resources/styles/root.json` },
      additionalTokens: [{ url: 'https://other.example/arcgis/rest/services/World/VectorTileServer' }],
    },
  ],
  ['a style of an item', { id: 'styled', type: 'VectorTileLayer', styleUrl: STYLE }],
  ['OpenStreetMap', { id: 'osm', type: 'OpenStreetMap' }],
  [
    'a symbol of another host',
    {
      ...plain,
      layerDefinition: { drawingInfo: { renderer: { symbol: { url: 'https://static.example/a.png' } } } },
    },
  ],
])('%s of the web map can be printed', async (_, layer) => {
  expect(await judged([layer])).toBe('passes');
});

test('a symbol that another service draws is one of the web map', async () => {
  const drawnBy = (url: string) => ({
    ...plain,
    layerDefinition: { drawingInfo: { renderer: { symbol: { url } } } },
  });
  const drawn = drawnBy('https://other.example/arcgis/rest/services/Other/MapServer/export?f=image');
  expect(await judged([drawn])).toBe('other-layer');
  expect(await judged([drawn], { webMap: { ...WEB_MAP, operationalLayers: [drawn] } })).toBe('passes');
  // Kept by the service that it was published from.
  const kept = drawnBy('https://other.example/arcgis/rest/services/Other/FeatureServer/0/images/0a1b2c');
  expect(await judged([kept])).toBe('passes');
});

const LABELS = { labelExpressionInfo: { expression: '$feature.name' } };
const labelled = (...labelingInfo: object[]) => ({
  ...plain,
  layerDefinition: { drawingInfo: { labelingInfo } },
});
test.each<[string, unknown, string, object?]>([
  ['another layer', { ...plain, url: REPAIRS }, 'other-layer'],
  ['another layer without its kind', { id: 'plain', url: REPAIRS }, 'other-layer'],
  ['another number', { ...plain, url: TOOLS.replace(/0$/, '1') }, 'other-layer'],
  ['an address inside another', { ...plain, more: { url: REPAIRS } }, 'other-layer'],
  ['an address given to a relay', { ...plain, url: `${TOOLS}?u=${REPAIRS}` }, 'other-layer'],
  ['a public map with an address', { id: 'osm', type: 'OpenStreetMap', url: REPAIRS }, 'other-layer'],
  ['a public map, deep', { id: 'osm', layerType: 'OpenStreetMap', a: [{ url: REPAIRS }] }, 'other-layer'],
  ['a public map that is not there', { id: 'b', type: 'BingMapsRoad' }, 'other-layer'],
  ['a group', { id: 'group', layerType: 'GroupLayer', url: REPAIRS, layers: [] }, 'unknown-source'],
  ['an unknown kind', { id: 'plain', layerType: 'Surprise', url: TOOLS }, 'unknown-source'],
  ['a layer among tokens', { ...plain, additionalTokens: [{ url: REPAIRS }] }, 'other-layer'],
  [
    'drawings with the address of a layer',
    { id: 'notes', featureCollection: FC, url: REPAIRS },
    'other-layer',
  ],
  [
    'a picture with the address of a layer',
    { id: 'plain', type: 'image', url: `${REPAIRS}/x` },
    'other-layer',
  ],
  ['a picture of no layer', { id: 'x', type: 'image' }, 'other-layer', { operationalLayers: [plain] }],
  ['no address', { id: 'plain', layerType: 'ArcGISFeatureLayer' }, 'other-layer'],
  [
    'a joined table',
    { ...plain, layerDefinition: { source: { dataSource: { type: 'joinTable' } } } },
    'other-layer',
  ],
  [
    'another layer of the same service',
    { ...plain, layerDefinition: { source: { type: 'mapLayer', mapLayerId: 5 } } },
    'other-layer',
  ],
  ['another imagery service', { ...photo('year = 2025'), url: `${HOST}/Other/ImageServer` }, 'other-layer'],
  [
    'other vector tiles',
    {
      id: 'v',
      type: 'VectorTileLayer',
      styleUrl: `${VECTOR.replace('World', 'Else')}/resources/styles/root.json`,
    },
    'other-layer',
  ],
  ['another WMS', { id: 'w', type: 'wms', url: 'https://else.example/wms' }, 'other-layer'],
  [
    'another WMS under the same name',
    { id: 'wms', type: 'wms', url: 'https://else.example/wms' },
    'other-layer',
  ],
  ['no filter', kept(), 'filter'],
  ['a wider filter', kept('1=1'), 'filter'],
  ['a filter beside its own', kept(`(${KEPT}) OR (1=1)`), 'filter'],
  ['a filter that only starts as its own', kept(`(${KEPT}) AND (1=1) OR (1=1)`), 'filter'],
  ['a map image without its filter', image(sublayer(2)), 'filter'],
  ['a map image with a wider filter', image(sublayer(2, '1=1')), 'filter'],
  [
    'a map image that says nothing of its layers',
    { ...image(), layers: undefined, visibleLayers: [2] },
    'filter',
  ],
  ['an imagery service without its filter', photo(), 'filter'],
  ['an imagery service with a wider filter', photo('1=1'), 'filter'],
  ['a parameter that filters', { ...plain, customParameters: { where: '1=1' } }, 'filter'],
  ['a popup', { ...plain, popupInfo: { fieldInfos: [] } }, 'label'],
  ['a deep popup', image({ ...sublayer(3), popupInfo: { title: '' } }), 'label'],
  ['not a layer', null, 'unknown-source'],
])('%s cannot be printed', async (_, layer, kind, webMap) => {
  expect(await judged([plain, layer], webMap && { webMap: webMap })).toBe(kind);
  // Wherever it is.
  expect(await judged([plain], webMap && { webMap: webMap }, { baseMap: { baseMapLayers: [layer] } })).toBe(
    kind,
  );
});
test('a template that is no web map is refused, whatever is protected', async () => {
  expect(await judged([], {}, { operationalLayers: undefined })).toBe('other-layer');
  expect(await judged(Array(301).fill(plain))).toBe('map-too-large');
});

const filters: LayerFilter[] = [
  { field: 'STATE', test: { is: 'one-of', values: ['new', "l'autre"] } },
  { field: 'zone', test: { is: 'entity' } },
  { field: 'day', test: { is: 'period', period: { kind: 'last-complete', unit: 'month' } } },
];
const [A, B] = ["state IN ('new', 'l''autre')", "zone = 'Z''1'"];
test('the filter of a setting is printed as the page writes it', async () => {
  const layers = [
    { ...neutralLayer('kept', kept().url), filters: filters.slice(0, 2) },
    { ...neutralLayer('more', REPAIRS), added: true, filters: filters.slice(0, 1) },
  ];
  const ask = (definitionExpression: string, layer: object = kept()) =>
    judged([{ ...layer, layerDefinition: { definitionExpression } }], { layers });
  expect(await ask(`(${KEPT}) AND ((${A}) AND (${B}))`)).toBe('passes');
  expect(await ask('1=0')).toBe('passes');
  const added = { ...plain, id: 'more', url: REPAIRS };
  expect(await ask(`((${A}))`, added)).toBe('passes');
  for (const [sql, layer] of [
    [`(${KEPT})`],
    [`(${KEPT}) AND ((${A}))`],
    [`((${A}) AND (${B}))`],
    [`(${KEPT}) AND ((${A.replace('new', 'NEW')}) AND (${B}))`],
    [`(${KEPT}) AND ((${A}) AND (${B.replace('1', '2')}))`],
    [`(${KEPT}) OR ((${A}) AND (${B}))`],
    [`(1=1) AND ((${A}) AND (${B}))`],
    ['', added],
    // It would undo what follows.
    [`(1=1) OR (1=1) AND ((${A}))`, added],
    [`(1=1 --) AND ((${A}))`, added],
  ] as const)
    expect([sql, await ask(sql, layer)]).toEqual([sql, 'filter']);
});
test('in an atlas, the service fills in each filter of a setting, and no picture is taken', async () => {
  const layers = [{ ...neutralLayer('plain', TOOLS), filters: filters.slice(0, 1) }];
  const ask = (definitionExpression: string) =>
    judged([{ ...plain, layerDefinition: { definitionExpression } }], { layers, isAtlas: true });
  expect(await ask('(1=0)')).toBe('passes');
  expect(await ask(`((${A}))`)).toBe('filter');
  expect(await judged([{ id: 'plain', type: 'image' }], { isAtlas: true })).toBe('unknown-source');
  expect(await judged([{ id: 'notes', featureCollection: FC }], { isAtlas: true })).toBe('unknown-source');
});
test('a period may be that of the day before, for a page made at midnight', async () => {
  const [day] = filters.slice(2);
  const layers = [{ ...neutralLayer('plain', TOOLS), filters: day ? [day] : [] }];
  const ask = (from: string, to: string) => {
    const definitionExpression = `((Day >= TIMESTAMP '${from} 00:00:00' AND Day < TIMESTAMP '${to} 00:00:00'))`;
    const now = '2026-02-01T00:30:00Z';
    return judged([{ ...plain, layerDefinition: { definitionExpression } }], { layers, now });
  };
  expect(await ask('2026-01-01', '2026-02-01')).toBe('passes');
  expect(await ask('2025-12-01', '2026-01-01')).toBe('passes');
  expect(await ask('2025-11-01', '2025-12-01')).toBe('filter');
  expect(await ask('2025-12-01', '2026-02-01')).toBe('filter');
});
test('a filter that the map does not have must be on a field that is allowed', async () => {
  const layer = { ...plain, layerDefinition: { definitionExpression: "secret = 'a'" } };
  // A service of features may come with its own filter, which the SDK writes too.
  expect(await judged([layer])).toBe('passes');
  expect(await judged([layer], { policies: [{ filterFields: ['name'] }] })).toBe('filter');
});

const NAMES = { policies: [{ labelFields: ['NAME', 'full name'] }] };
test.each<[string, object[], string]>([
  ['an allowed field', [LABELS], 'passes'],
  [
    'an allowed one in brackets',
    [{ labelExpressionInfo: { expression: `\`\${$feature["full name"]}\` + $feature['name']` } }],
    'passes',
  ],
  ['the old way', [{ labelExpression: '[name] CONCAT NEWLINE CONCAT [Full Name]' }], 'passes'],
  ['a value', [{ labelExpressionInfo: { value: '{NAME}' } }], 'passes'],
  ['a class of labels', [{ ...LABELS, where: "name = 'secret' AND NOT name IS NULL" }], 'passes'],
  ['another field', [LABELS, { labelExpressionInfo: { expression: '$feature.secret' } }], 'label'],
  ['another one in brackets', [{ labelExpressionInfo: { expression: '$feature["secret"]' } }], 'label'],
  ['any field', [{ labelExpressionInfo: { expression: 'var f = $feature; f.secret' } }], 'label'],
  ['a hidden name', [{ labelExpressionInfo: { expression: '$feature["\\u0073ecret"]' } }], 'label'],
  ['another one, the old way', [{ labelExpression: '[secret]' }], 'label'],
  ['another value', [{ labelExpressionInfo: { value: '{secret}' } }], 'label'],
  ['a class on another field', [{ ...LABELS, where: 'secret > 3' }], 'label'],
  [
    'a text of its symbol',
    [
      {
        ...LABELS,
        symbol: {
          type: 'CIMSymbolReference',
          primitiveOverrides: [
            { propertyName: 'TextString', valueExpressionInfo: { expression: '$feature.secret' } },
          ],
        },
      },
    ],
    'label',
  ],
])('labels of %s', async (_, labels, kind) => {
  expect(await judged([labelled(...labels)], NAMES)).toBe(kind);
  // Without a limit, any field.
  expect(await judged([labelled(...labels)])).toBe('passes');
  // Not drawn.
  expect(await judged([{ ...labelled(...labels), showLabels: false }], NAMES)).toBe('passes');
});
test('the labels of a map image follow the policy of each of its layers', async () => {
  const [policy] = NAMES.policies;
  const policies = [{ ...policy, layer: `${HOST}/Plan/MapServer/3` }];
  const one = (id: number) => ({
    ...sublayer(id, id === 2 ? 'year = 2025' : undefined),
    layerDefinition: {
      ...sublayer(id, id === 2 ? 'year = 2025' : undefined).layerDefinition,
      drawingInfo: { labelingInfo: [{ labelExpression: '[secret]' }] },
    },
  });
  expect(await judged([image(one(2))], { policies })).toBe('passes');
  expect(await judged([image(one(3))], { policies })).toBe('label');
  // The service follows each of its layers, not a word on the whole image.
  expect(await judged([{ ...image(one(3)), showLabels: false }], { policies })).toBe('label');
});

test('a blank map has the usual background of the Portal, that the service reads', async () => {
  const usual = { operationalLayers: [], baseMap: WEB_MAP.baseMap };
  const tiles = { id: 'x', layerType: 'ArcGISTiledMapServiceLayer', url: TILES };
  const given: Given = { webmap: null, source: { from: 'default' }, usual };
  expect(await judged([tiles], given)).toBe('passes');
  expect(await judged([{ ...tiles, url: `${HOST}/Else/MapServer` }], given)).toBe('other-layer');
  expect(await judged([tiles], { ...given, source: { from: 'none' } })).toBe('other-layer');
});
test('vector tiles whose web map says the item and the style', async () => {
  const [itemId, layerType] = ['e'.repeat(32), 'VectorTileLayer'];
  const style = STYLE.replace('abc', itemId);
  const tiles = { id: 'v', type: layerType, styleUrl: style };
  const mapped = (more: object) => ({
    webMap: { operationalLayers: [], baseMap: { baseMapLayers: [{ id: 'v', layerType, itemId, ...more }] } },
  });
  expect(await judged([tiles], mapped({ styleUrl: style }))).toBe('passes');
  const other = { ...tiles, styleUrl: STYLE.replace('abc', 'f'.repeat(32)) };
  expect(await judged([other], mapped({ styleUrl: style }))).toBe('other-layer');
  expect(await judged([tiles], mapped({}))).toBe('unknown-source');
});
test('the style of the usual background follows the language of the person', async () => {
  const styled = (item: string, host = 'cdn.example') => ({
    ...{ id: 'v', type: 'VectorTileLayer', title: 'Topographic' },
    styleUrl: `https://${host}/sharing/rest/content/items/${item.repeat(32)}/resources/styles/root.json`,
  });
  const portal = { defaultVectorBasemap: { baseMapLayers: [styled('a')] } };
  const given: Given = { webmap: null, source: { from: 'default' }, portal };
  expect(await judged([styled('a')], given)).toBe('passes');
  expect(await judged([styled('b')], given)).toBe('passes');
  expect(await judged([{ ...styled('b'), id: 'other' }], given)).toBe('other-layer');
  expect(await judged([styled('b', 'else.example')], given)).toBe('other-layer');
  // Any other map says its own.
  const webMap = { operationalLayers: [], baseMap: portal.defaultVectorBasemap };
  expect(await judged([styled('b')], { webMap })).toBe('other-layer');
});
test('a picture of a map passes beside a protected layer, and its layer does not', async () => {
  const hidden = [REPAIRS];
  const webMap = { operationalLayers: [plain] };
  expect(await judged([{ id: 'plain', type: 'image' }], { hidden, webMap })).toBe('passes');
  expect(await judged([{ ...plain, url: REPAIRS }], { hidden, webMap })).toBe('protected');
});
test('what cannot be compared is refused, protected or not', async () => {
  const unseen: Given[] = [{ webMap: null }, { source: { from: 'item', item: 'b'.repeat(32) } }];
  for (const given of unseen)
    for (const layer of [plain, kept('1=1'), { ...plain, url: REPAIRS }]) {
      expect(await judged([layer], given)).toBe('map-not-seen');
      expect(await judged([layer], { ...given, hidden: [REPAIRS] })).not.toBe('passes');
    }
  // Its item says the address, and the map does not.
  const item = { ...plain, id: 'item', url: `${HOST}/Item/FeatureServer/0` };
  expect(await judged([item])).toBe('unknown-source');
  expect(await judged([{ ...item, url: REPAIRS }], { hidden: [REPAIRS] })).toBe('unknown-source');
});

test.each([0, 1, 2, 3])(
  'sixteen maps on four pages: that of page %s is judged as an only one',
  async (page) => {
    expect(await judged([plain, kept(KEPT)], { page })).toBe('passes');
    expect(await judged([kept('1=1')], { page })).toBe('filter');
    expect(await judged([{ ...plain, url: REPAIRS }], { page })).toBe('other-layer');
  },
);

const LABEL: Label = {
  ...{
    text: { from: 'field', field: 'Full "name"' },
    font: 'Noto Sans',
    bold: false,
    size: 9,
  },
  ...{ color: '#000000', halo: null, placement: 'auto', scales: { min: null, max: null }, once: false },
};
test('the labels that the page writes are printed as it writes them', async () => {
  const setting = (labels: LayerSetting['labels']) => ({
    layers: [{ ...neutralLayer('plain', TOOLS), labels }],
  });
  const written = labelingInfoOf(LABEL, 'point', 2) as object[];
  const other = { labelExpressionInfo: { expression: '$feature.secret' } };
  expect(await judged([labelled(...written)], setting(LABEL))).toBe('passes');
  expect(await judged([{ ...plain, showLabels: false }], setting(LABEL))).toBe('passes');
  expect(await judged([labelled(other)], setting(LABEL))).toBe('label');
  expect(await judged([labelled(...written, other)], setting(LABEL))).toBe('label');
  expect(await judged([labelled({ labelExpression: '[secret]' })], setting(LABEL))).toBe('label');
  const arcade: Label = { ...LABEL, text: { from: 'arcade', expression: 'Upper($feature.name)' } };
  expect(await judged([labelled(...(labelingInfoOf(arcade, 'point') as object[]))], setting(arcade))).toBe(
    'passes',
  );
  // The SDK writes the old way too, beside it.
  const name: Label = { ...LABEL, text: { from: 'field', field: 'name' } };
  const both = (labelExpression: string) =>
    labelled({ ...(labelingInfoOf(name, 'point')[0] as object), labelExpression });
  expect(await judged([both('[name]')], setting(name))).toBe('passes');
  expect(await judged([both('[secret]')], setting(name))).toBe('label');
  // None at all.
  expect(await judged([{ ...labelled(...written), showLabels: false }], setting('none'))).toBe('passes');
  expect(await judged([labelled(...written)], setting('none'))).toBe('label');
  // Those of the web map, or of its service.
  expect(await judged([labelled(other)], setting(null))).toBe('passes');
});
test('a legend tells nothing more than its layers', async () => {
  const legend = (id: string) => ({
    layoutOptions: { legendOptions: { operationalLayers: [{ id }] } },
  });
  expect(await judged([plain], {}, legend('plain'))).toBe('passes');
  expect(await judged([plain], {}, legend('hidden'))).toBe('other-layer');
});

const AGE = 'age < 10';
test.each(['-age < 100', '+age < 109', '(age < 100', `(${AGE}) OR (1=1)`, `(${AGE}`, `${AGE})`, `x${AGE}0`])(
  'a filter that only holds that of the map is refused: %s',
  async (sql) => {
    const defined = (definitionExpression: string) => ({
      ...plain,
      layerDefinition: { definitionExpression },
    });
    const webMap = {
      operationalLayers: [defined(AGE), image(sublayer(2, AGE)), photo(AGE)],
    };
    for (const isAtlas of [false, true]) {
      expect(await judged([defined(AGE)], { webMap, isAtlas })).toBe('passes');
      expect(await judged([defined(sql)], { webMap, isAtlas })).toBe('filter');
      expect(await judged([image(sublayer(2, sql))], { webMap, isAtlas })).toBe('filter');
      expect(await judged([photo(sql)], { webMap, isAtlas })).toBe('filter');
    }
    const layers = [{ ...neutralLayer('plain', TOOLS), filters: filters.slice(0, 1) }];
    const wide = { webMap, layers };
    expect(await judged([defined(`(${AGE}) AND ((${A}))`)], wide)).toBe('passes');
    expect(await judged([defined(`${sql} AND ((${A}))`)], wide)).toBe('filter');
    expect(await judged([defined(`${sql} AND (1=0)`)], { ...wide, isAtlas: true })).toBe('filter');
  },
);
test('the filter of the map is one group before that of the page', async () => {
  const own = '(a = 1) OR (b = 2)';
  const defined = (definitionExpression: string) => ({ ...plain, layerDefinition: { definitionExpression } });
  const layers = [{ ...neutralLayer('plain', TOOLS), filters: filters.slice(0, 1) }];
  const given = { webMap: { operationalLayers: [defined(own)] }, layers };
  expect(await judged([defined(`(${own}) AND ((${A}))`)], given)).toBe('passes');
  expect(await judged([defined(`${own} AND ((${A}))`)], given)).toBe('filter');
  expect(await judged([defined(`(${own}) AND (1=0)`)], { ...given, isAtlas: true })).toBe('passes');
  expect(await judged([defined(`${own} AND (1=0)`)], { ...given, isAtlas: true })).toBe('filter');
});
test('a layer of a map image that the map hides is refused', async () => {
  const all = { ...image({ id: 2 }, { id: 9, layerDefinition: { source: { mapLayerId: 5 } } }) };
  const webMap = { operationalLayers: [{ ...all, visibleLayers: [0, 2, 9] }] };
  // By its number, whatever its name.
  expect(await judged([image(sublayer(2), { ...sublayer(5), id: 9 })], { webMap })).toBe('passes');
  expect(await judged([{ ...image(sublayer(2)), visibleLayers: [2] }], { webMap })).toBe('passes');
  for (const layer of [
    ...[image(sublayer(7)), image(sublayer(2), sublayer(7)), image({ ...sublayer(7), id: 2 })],
    ...[
      { ...image(sublayer(2)), visibleLayers: [7] },
      { ...image(), layers: undefined },
    ],
  ])
    expect(await judged([layer], { webMap })).toBe('other-layer');
  const hidden = { operationalLayers: [image({ id: 2 }, { id: 7, defaultVisibility: false })] };
  expect(await judged([image(sublayer(2))], { webMap: hidden })).toBe('passes');
  expect(await judged([image(sublayer(7))], { webMap: hidden })).toBe('other-layer');
  // Nor its rows, asked for alone.
  for (const map of [webMap, hidden]) {
    const alone = (id: number) => ({ ...plain, url: `${image().url}/${id}` });
    expect(await judged([alone(2)], { webMap: map })).toBe('passes');
    expect(await judged([alone(7)], { webMap: map })).toBe('other-layer');
    for (const end of ['/7/?f=json', '//7', '/%37', '/7%20', '/7;a', '/7/.', '/07', '/7/query'])
      expect(await judged([{ ...plain, url: image().url + end }], { webMap: map }), end).not.toBe('passes');
    // An image of one layer, whatever it says that it shows.
    const one = { ...image(sublayer(2)), url: `${image().url}/7`, visibleLayers: [2] };
    expect(await judged([one], { webMap: map })).not.toBe('passes');
  }
});
test.each<[string, object]>([
  ['an address', { url: `${TOOLS}?where=1%3D1` }],
  ['an address, escaped', { url: `${TOOLS}?f=json&%77here=1%3D1` }],
  ['the layer', { where: '1=1' }],
  ['the layer, as its definition', { definitionExpression: '1=1' }],
  ['more parameters', { customLayerParameters: { Where: '1=1' } }],
])('a question in %s is refused', async (_, more) => {
  expect(await judged([{ ...plain, ...more }])).toBe('filter');
});
test.each([
  ['DomainName($feature, "name")', 'passes'],
  ["Upper(domaincode($feature,'name')) + $feature.name", 'passes'],
  ['DomainName($feature, "secret")', 'label'],
  ['DomainName($feature, f)', 'label'],
  ['function DomainName(f, x) { return f.secret } DomainName($feature, "name")', 'label'],
  ['var domainName = Text; DomainName($feature, "name")', 'label'],
])('the name of a value follows the policy: %s', async (expression, kind) => {
  expect(await judged([labelled({ labelExpressionInfo: { expression } })], NAMES)).toBe(kind);
});
test('labels are read at once, however long', async () => {
  const long = 300_000;
  const start = performance.now();
  for (const label of [
    { labelExpression: '['.repeat(long) },
    { labelExpression: '[a'.repeat(long) },
    { labelExpressionInfo: { value: '{'.repeat(long) } },
    { labelExpressionInfo: { expression: "$feature['".repeat(long / 10) } },
    { labelExpressionInfo: { expression: 'DomainName('.repeat(long / 11) } },
    { where: 'a'.repeat(long) },
  ])
    expect(await judged([labelled(label)], NAMES)).toBe('label');
  // Never several seconds: the service would answer to nobody.
  expect(performance.now() - start).toBeLessThan(2000);
});
test('the layers of a group are judged one by one', async () => {
  const group = (...layers: object[]) => ({ id: 'group', layerType: 'GroupLayer', layers });
  const more = { ...plain, id: 'more', url: `${HOST}/More/FeatureServer/0` };
  const webMap = { operationalLayers: [group(plain, group(more))] };
  for (const isAtlas of [false, true]) {
    // Another layer is protected, on the same server.
    expect(await judged([plain, more], { webMap, isAtlas, hidden: [REPAIRS] })).toBe('passes');
    expect(await judged([plain, more], { webMap, isAtlas, hidden: [more.url] })).toBe('protected');
    // Even when the template says nothing of it.
    expect(await judged([plain], { webMap, isAtlas, hidden: [more.url] })).toBe('protected');
  }
});
