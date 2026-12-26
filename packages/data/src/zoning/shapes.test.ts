import type { Entity, Zoning } from '@mapstudio/core';
import { beforeEach, expect, test, vi } from 'vitest';
import type { DataError } from '../planner/plan.ts';
import { createDataClient } from '../runtime/client.ts';
import { type LayerRow, SHAPE } from '../testing/layer.ts';
import { drawn, layerAnswer, SECTOR_ROWS, SECTORS, ZONE_ROWS, ZONES } from '../testing/zonings.ts';

type Params = Record<string, string>;
type Body = Record<string, unknown>;
type Call = { layer: string; isQuery: boolean; params: Params };
const AREAS: Zoning = { ...ZONES, hasShapes: true };
const PARTS_OF: Zoning = {
  ...AREAS,
  id: 'block',
  source: { ...ZONES.source, layerUrl: ZONES.source.layerUrl.replace('/Zones/', '/Blocks/') },
  parent: { zoning: 'zone', field: 'zone_code' },
};
const ZONINGS = [PARTS_OF, AREAS, { ...SECTORS, hasShapes: true }];
const ROWS = drawn(ZONE_ROWS);
const never = new AbortController().signal;
let calls: Call[];
beforeEach(() => {
  calls = [];
  return () => vi.unstubAllGlobals();
});

function serve(
  tables: Partial<Record<'Zones' | 'Sectors' | 'Blocks', readonly LayerRow[]>>,
  options: Parameters<typeof layerAnswer>[3] = {},
  change: (body: Body, call: Call) => unknown = (body) => body,
) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const layer = /(\w+)\/MapServer/.exec(url)?.[1] ?? '';
    const params: Params = Object.fromEntries(new URLSearchParams(String(init.body)));
    const call = { layer, isQuery: url.endsWith('/query'), params };
    calls.push(call);
    const body = change(
      layerAnswer(tables[layer as 'Zones'] ?? [], params, call.isQuery, options),
      call,
    ) as Body;
    return Response.json(body);
  });
}
const client = () =>
  createDataClient({
    thresholds: () => [],
    tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
    trustedUrls: [],
    now: () => 0,
    zonings: ZONINGS,
  });
const read = (
  within: Entity | null = null,
  { zoning = AREAS, projection = 3035 as number | null, around = false } = {},
) => client().shapes(zoning, within, projection, never, around);
const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => error.message,
  );
const geometries = () => calls.filter(({ params }) => params.returnGeometry === 'true');
const codesOf = ({ zones }: Awaited<ReturnType<typeof read>>) => zones.map(({ code }) => code);

test('the contours of every zone, from the layer of the zoning, in the projection of the deployment', async () => {
  serve({ Zones: ROWS });
  const found = await read();
  expect(found.zoning).toBe('zone');
  expect(found.zones[0]).toEqual({
    code: 'Z01',
    name: 'Slate',
    rings: [
      [
        [600_000, 200_000],
        [600_000, 210_000],
        [610_000, 210_000],
        [610_000, 200_000],
        [600_000, 200_000],
      ],
    ],
  });
  // Without a name, the code.
  expect(found.zones[6]).toMatchObject({ code: 'Z07', name: 'Z07' });
  const [first, second, ...more] = calls.filter(({ isQuery }) => isQuery);
  expect(more).toEqual([]);
  expect(first?.params).toMatchObject({
    ...{ returnCountOnly: 'true', returnExtentOnly: 'true', returnGeometry: 'false', outSR: '3035' },
  });
  // 30 km wide.
  expect(second?.params).toMatchObject({
    ...{ where: '1=1', returnGeometry: 'true', outSR: '3035', outFields: 'OBJECTID,code,name' },
    ...{ maxAllowableOffset: '15', geometryPrecision: '0', returnTrueCurves: 'false' },
  });
});
test('degrees keep the digits that they need', async () => {
  const square = {
    rings: [
      [
        [4, 45],
        [4, 47],
        [6, 47],
        [6, 45],
        [4, 45],
      ],
    ],
  };
  serve({ Zones: [{ ...ZONE_ROWS[0], [SHAPE]: square }] });
  await read();
  expect(geometries()[0]?.params).toMatchObject({ maxAllowableOffset: '0.001', geometryPrecision: '4' });
});
test('without a projection, that of the layer', async () => {
  serve({ Zones: ROWS });
  await read(null, { projection: null });
  for (const { params } of calls) expect(params).not.toHaveProperty('outSR');
});
test('without an extent that can be read, the contours are asked for as they are', async () => {
  serve({ Zones: ROWS }, {}, (body) => ({ ...body, extent: undefined }));
  expect((await read()).zones).toHaveLength(7);
  expect(geometries()[0]?.params).not.toHaveProperty('maxAllowableOffset');
});

test.each<[string, Entity, { zoning?: Zoning; around?: boolean }, string]>([
  ['its zones', { level: 'sector', code: 'S1' }, {}, 'Z01 Z02 Z03'],
  ['its zones, whatever is around', { level: 'sector', code: 'S1' }, { around: true }, 'Z01 Z02 Z03'],
  ['itself', { level: 'zone', code: 'Z05' }, {}, 'Z05'],
  ['itself and its neighbours', { level: 'zone', code: 'Z05' }, { around: true }, 'Z04 Z05 Z06 Z07'],
  ['the zone that holds it', { level: 'block', code: 'B2' }, {}, 'Z05'],
  [
    'the zone that holds it, and its neighbours',
    { level: 'block', code: 'B2' },
    { around: true },
    'Z04 Z05 Z06 Z07',
  ],
  ['the blocks of its zones', { level: 'sector', code: 'S2' }, { zoning: PARTS_OF }, 'B2 B3'],
  [
    'every sector, as nothing holds them',
    { level: 'sector', code: 'S1' },
    { zoning: ZONINGS[2] as Zoning, around: true },
    'S1 S2',
  ],
  [
    'everything, when it is of another kind',
    { level: 'elsewhere', code: '1' },
    {},
    'Z01 Z02 Z03 Z04 Z05 Z06 Z07',
  ],
])('within an entity: %s', async (_, entity, options, codes) => {
  const blocks = [
    ['B1', 'Z01'],
    ['B2', 'Z05'],
    ['B3', 'Z06'],
  ].map(([code = '', zone_code = ''], i) => ({ OBJECTID: i + 1, code, name: code, zone_code, residents: 1 }));
  serve({ Zones: ROWS, Sectors: drawn(SECTOR_ROWS), Blocks: drawn(blocks) });
  expect(codesOf(await read(entity, options)).join(' ')).toBe(codes);
});
test('an entity whose zones are named in the layer needs no other table', async () => {
  serve({ Zones: ROWS });
  await read({ level: 'sector', code: "S'1" });
  expect(new Set(calls.map(({ layer }) => layer))).toEqual(new Set(['Zones']));
  expect(calls.at(-1)?.params.where).toBe("(sector_code = 'S''1')");
});
test('nothing there: no contours are asked for', async () => {
  serve({ Zones: ROWS });
  expect(await read({ level: 'sector', code: 'gone' })).toEqual({ zoning: 'zone', zones: [] });
  expect(geometries()).toEqual([]);
});

test('three pages give every zone', async () => {
  serve({ Zones: ROWS }, { maxRecordCount: 3 });
  expect(codesOf(await read())).toHaveLength(7);
  expect(geometries().map(({ params }) => params.resultOffset)).toEqual([undefined, '3', '6']);
});
test('a list cut without a word is not a map: read once more, then refused', async () => {
  const cut = (body: Body) => (Array.isArray(body.features) ? { features: body.features.slice(0, 5) } : body);
  serve({ Zones: ROWS }, {}, cut);
  expect(await errorOf(read())).toBe('changed');
  expect(geometries()).toHaveLength(2);
});
test('a zone given twice for another one', async () => {
  const twice = (body: Body) =>
    Array.isArray(body.features) ? { features: body.features.with(1, body.features[0]) } : body;
  serve({ Zones: ROWS }, {}, twice);
  expect(await errorOf(read())).toBe('changed');
});
test('an empty page that says that more follows', async () => {
  serve({ Zones: ROWS }, {}, (body) =>
    'features' in body ? { features: [], exceededTransferLimit: true } : body,
  );
  expect(await errorOf(read())).toBe('unexpected');
});
test('a layer that cannot give its next pages', async () => {
  serve({ Zones: ROWS }, { maxRecordCount: 3 }, (body) =>
    'fields' in body ? { ...body, advancedQueryCapabilities: {} } : body,
  );
  expect(await errorOf(read())).toBe('refused: no-pagination');
});

test('2,000 zones are the most: one more is refused before any contour', async () => {
  const count = (many: number) => {
    calls = [];
    serve({
      Zones: drawn(
        Array.from({ length: many }, (_, i) => ({ ...ZONE_ROWS[0], OBJECTID: i + 1, code: `C${i}` })),
      ),
    });
    return read();
  };
  expect((await count(2000)).zones).toHaveLength(2000);
  expect(await errorOf(count(2001))).toBe('refused: too-detailed');
  expect(geometries()).toEqual([]);
});
test('5 MB are the most, all the pages together', async () => {
  // 7 zones, one a page.
  const heavy = (bytes: number) => (body: Body) =>
    'features' in body ? { ...body, more: 'x'.repeat(bytes) } : body;
  serve({ Zones: ROWS }, { maxRecordCount: 1 }, heavy(700_000));
  expect((await read()).zones).toHaveLength(7);
  serve({ Zones: ROWS }, { maxRecordCount: 1 }, heavy(800_000));
  expect(await errorOf(read())).toBe('refused: too-detailed');
});
// ArcGIS Online gives some layers whole, whatever `maxAllowableOffset` says: 76 MB for the French departments.
test('a layer that ignores the detail asked for is read on a grid', async () => {
  serve({ Zones: ROWS.slice(0, 2) }, {}, (body, { params }) => {
    if (!Array.isArray(body.features)) return body;
    if (!params.quantizationParameters) return { ...body, more: 'x'.repeat(6_000_000) };
    const rings = [
      // Each point from the one before it. The second ring is smaller than a step of the grid.
      [
        [10, 20],
        [1, 0],
        [1, 0],
        [0, 2],
        [-2, 0],
        [0, -2],
      ],
      [
        [30, 30],
        [0, 0],
      ],
    ];
    const transform = { originPosition: 'upperLeft', scale: [5, 5], translate: [600_000, 210_000] };
    return { transform, features: body.features.map((one) => ({ ...one, geometry: { rings } })) };
  });
  const { zones } = await read();
  expect(zones.map(({ code }) => code)).toEqual(['Z01', 'Z02']);
  expect(zones[0]?.rings).toEqual([
    [
      [600_050, 209_900],
      [600_060, 209_900],
      [600_060, 209_890],
      [600_050, 209_890],
      [600_050, 209_900],
    ],
  ]);
  const { maxAllowableOffset, quantizationParameters = '{}' } = geometries().at(-1)?.params ?? {};
  expect(maxAllowableOffset).toBeUndefined();
  expect(JSON.parse(quantizationParameters)).toMatchObject({ mode: 'view', tolerance: 10 });
});

const [A, B, C, D] = [
  [0, 0],
  [0, 9],
  [9, 9],
  [9, 0],
];
test.each<[string, unknown]>([
  ['open', { rings: [[A, B, C, D]] }],
  ['too short', { rings: [[A, B, A]] }],
  ['with a coordinate that is not a number', { rings: [[A, ['NaN', 9], C, D, A]] }],
  ['with a coordinate that is missing', { rings: [[A, [null, 9], C, D, A]] }],
  ['with a point that is not one', { rings: [[A, [1], C, D, A]] }],
  ['readable, beside one that is not', { rings: [[A, B, C, D, A], 'x'] }],
  ['curved', { curveRings: [[A, { c: [B, C] }, A]] }],
  ['curved in part', { rings: [[A, B, C, D, A]], curveRings: [[A, { c: [B, C] }, A]] }],
  ['empty', { rings: [] }],
  ['absent', undefined],
])('a contour %s is left out whole, and its zone stays, to be counted', async (_, geometry) => {
  serve({ Zones: ROWS }, {}, (body) => {
    if (!Array.isArray(body.features)) return body;
    return { features: body.features.with(1, { ...body.features[1], geometry }) };
  });
  const { zones } = await read();
  expect(zones.map(({ rings }) => rings.length)).toEqual([1, 0, 1, 1, 1, 1, 1]);
  expect(zones[1]).toMatchObject({ code: 'Z02', name: 'Émeraude' });
});
test('a height or a measure beside the coordinates is dropped', async () => {
  const rings = [[A, B, C, D, A].map((point) => [...(point as number[]), 7, null])];
  serve({ Zones: [{ ...ZONE_ROWS[0], [SHAPE]: { rings } }] });
  expect((await read()).zones[0]?.rings).toEqual([[A, B, C, D, A]]);
});
test('a zone without a code never takes the value of the data without a zone', async () => {
  const rows = [null, '', ' ', '__none__', '__others__'].map((code, i) => ({
    ...ZONE_ROWS[0],
    OBJECTID: i + 1,
    code,
  }));
  serve({ Zones: drawn(rows) });
  const codes = codesOf(await read());
  expect(new Set(codes).size).toBe(5);
  for (const code of codes) expect(['', '__none__', '__others__']).not.toContain(code);
});

test('a field that the layer does not have is refused before any query', async () => {
  serve({ Zones: ROWS });
  expect(await errorOf(read(null, { zoning: { ...AREAS, nameField: 'gone' } }))).toBe(
    'refused: unknown-field',
  );
  expect(calls.filter(({ isQuery }) => isQuery)).toEqual([]);
});
test('an answer that is not a list, and a code that the field cannot hold', async () => {
  serve({ Zones: ROWS }, {}, (body) => ('features' in body ? {} : body));
  expect(await errorOf(read())).toBe('unexpected');
  serve({ Zones: ROWS }, { types: { OBJECTID: 'OID', sector_code: 'Integer' } });
  expect(await errorOf(read({ level: 'sector', code: 'S1' }))).toBe('refused: unknown-zoning');
});
test('two maps at once ask only once, and the first that leaves stops nothing', async () => {
  serve({ Zones: ROWS });
  const session = client();
  const leaving = new AbortController();
  const ask = (signal: AbortSignal) => session.shapes(AREAS, null, 3035, signal);
  const [gone, one, two] = [errorOf(ask(leaving.signal)), ask(never), ask(never)];
  leaving.abort();
  expect(await gone).toBe('aborted');
  expect(await one).toBe(await two);
  expect(geometries()).toHaveLength(1);
});
