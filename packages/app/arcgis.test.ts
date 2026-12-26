import { inflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import {
  answerBasemap,
  GROUND,
  IMAGE_TILES,
  STYLE,
  VECTOR_TILES,
  vectorTile,
} from './tests/arcgis/basemaps.ts';
import { layerAt, limitsOf, type Row, statistic } from './tests/arcgis/layers.ts';
import { compile, ServiceError, UnknownRequest } from './tests/arcgis/sql.ts';
import { ADDRESSES, BASEMAPS, CENTER, GROUPS, mapServices, PRINT, WEBMAPS } from './tests/arcgis.ts';

const PORTAL = 'https://portal.example/portal/sharing/rest';
function start() {
  const accessTokens = new Set(['access-1']);
  const { maps, answer } = mapServices(accessTokens);
  const respond = (url: string, params: Record<string, string> = {}, token = 'access-1') =>
    answer({ method: 'POST', url: decodeURI(url), params: { f: 'json', ...params }, token });
  const ask = async (...asked: Parameters<typeof respond>) => {
    const response = respond(...asked);
    // biome-ignore lint/suspicious/noExplicitAny: read as the page reads it.
    return (await response?.json()) as any;
  };
  return { accessTokens, maps, respond, ask };
}
const rowsOf = (url: string) => layerAt(url).features.map(({ attributes }) => attributes);
const numbers = (rows: Row[], field: string) =>
  rows.map((row) => row[field]).filter((value) => typeof value === 'number');
const attributes = ({ features }: { features: { attributes: Row }[] }) =>
  features.map((found) => found.attributes);

test('the layers that the tests count on', async () => {
  const { ask } = start();
  const count = async (url: string) => (await ask(`${url}/query`, { returnCountOnly: 'true' })).count;
  expect(await count(ADDRESSES.zones)).toBe(60);
  expect(await count(ADDRESSES.repairs)).toBe(800);
  expect(await count(ADDRESSES.rounds)).toBe(40);
  const trades = await ask(`${ADDRESSES.workshops}/query`, {
    ...{ outFields: 'trade', returnDistinctValues: 'true', returnGeometry: 'false' },
  });
  expect(trades.features).toHaveLength(14);
  expect((await ask(ADDRESSES.forbidden)).error.code).toBe(403);
  expect((await ask(`${ADDRESSES.changed}/query`, { outFields: 'old_ratio' })).error).toMatchObject({
    code: 400,
    details: ['Invalid field: old_ratio'],
  });
  const described = await ask(ADDRESSES.zones);
  expect(described).toMatchObject({ supportedQueryFormats: 'JSON', geometryType: 'esriGeometryPolygon' });
});

test('statistics are computed on the rows that the filter keeps', async () => {
  const { ask } = start();
  const outStatistics = ['count', 'sum', 'min', 'max', 'avg', 'stddev', 'var'].map((statisticType) => ({
    ...{ statisticType, onStatisticField: 'ratio', outStatisticFieldName: statisticType },
  }));
  const where = "(size IN ('small','large')) AND ((repairs >= 100) AND NOT (repairs > 300))";
  const [row] = attributes(
    await ask(`${ADDRESSES.zones}/query`, { where, outStatistics: JSON.stringify(outStatistics) }),
  );
  const kept = rowsOf(ADDRESSES.zones).filter(
    ({ size, repairs }) =>
      (size === 'small' || size === 'large') && (repairs as number) >= 100 && (repairs as number) <= 300,
  );
  const values = numbers(kept, 'ratio');
  expect(values.length).toBeGreaterThan(5);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
  expect(row).toMatchObject({ count: values.length, min: Math.min(...values), max: Math.max(...values) });
  expect(row?.avg).toBeCloseTo(mean, 9);
  expect(row?.var).toBeCloseTo(variance, 9);
  expect(row?.stddev).toBeCloseTo(Math.sqrt(variance), 9);
  expect(statistic('percentile_cont', [4, 1, 2, null, 3])).toBe(2.5);
});

test('statistics over nothing, or that no layer computes', async () => {
  const { ask, respond } = start();
  const statistics = (statisticType: string, onStatisticField: string, more: object = {}) => ({
    where: '1=1',
    outStatistics: JSON.stringify([{ statisticType, onStatisticField, outStatisticFieldName: 'n', ...more }]),
  });
  const url = `${ADDRESSES.zones}/query`;
  const nothing = async (type: string) =>
    attributes(await ask(url, { ...statistics(type, 'repairs'), where: '1=0' }));
  expect(await nothing('count')).toEqual([{ n: 0 }]);
  for (const type of ['sum', 'avg', 'min', 'max', 'stddev', 'percentile_cont'])
    expect(await nothing(type), type).toEqual([{ n: null }]);
  const grouped = { ...statistics('count', 'repairs'), where: '1=0', groupByFieldsForStatistics: 'size' };
  expect((await ask(url, grouped)).features).toEqual([]);
  for (const type of ['sum', 'avg', 'stddev', 'percentile_cont'])
    expect((await ask(url, statistics(type, 'size'))).error?.code, type).toBe(400);
  expect(attributes(await ask(url, statistics('min', 'size')))).toEqual([{ n: 'large' }]);
  const down = { statisticParameters: { value: 0.9, orderBy: 'DESC' } };
  expect(() => respond(url, statistics('percentile_cont', 'repairs', down))).toThrow(UnknownRequest);
  expect(() => respond(url, { ...statistics('mode', 'repairs'), where: '1=0' })).toThrow(UnknownRequest);
  expect(() => respond(url, statistics('count', 'repairs = 1'))).toThrow(UnknownRequest);
  expect(() => respond(url, { where: 'repairs' })).toThrow(UnknownRequest);
  expect((await ask(url, statistics('avg', 'repairs / workshops'))).error.code).toBe(400);
});

test('groups, order and pages', async () => {
  const { ask } = start();
  const grouped = attributes(
    await ask(`${ADDRESSES.repairs}/query`, {
      outStatistics: JSON.stringify([
        { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' },
      ]),
      groupByFieldsForStatistics: 'outcome',
      orderByFields: 'n DESC',
    }),
  );
  expect(grouped.map(({ outcome }) => outcome)[0]).toBe('fixed');
  const shouted = await ask(`${ADDRESSES.repairs}/query`, {
    outStatistics: JSON.stringify([
      { statisticType: 'max', onStatisticField: 'REPAIRED_ON', outStatisticFieldName: 'last' },
    ]),
    groupByFieldsForStatistics: 'OUTCOME',
  });
  expect(shouted.fields).toMatchObject([
    { name: 'outcome', type: 'esriFieldTypeString' },
    { name: 'last', type: 'esriFieldTypeDate' },
  ]);
  expect(numbers(grouped, 'n').reduce((a, b) => a + b, 0)).toBe(800);
  const page = (resultOffset: string) =>
    ask(`${ADDRESSES.repairs}/query`, {
      ...{ outFields: 'OBJECTID', orderByFields: 'OBJECTID DESC', returnGeometry: 'false', resultOffset },
    });
  const [first, second] = [await page('0'), await page('500')];
  expect([first.features.length, second.features.length]).toEqual([500, 300]);
  expect([first.exceededTransferLimit, second.exceededTransferLimit]).toEqual([true, undefined]);
  const ids = [...attributes(first), ...attributes(second)].map(({ OBJECTID }) => OBJECTID);
  expect(ids).toEqual(Array.from({ length: 800 }, (_, i) => 800 - i));
});

test('the extent and the area of a query', async () => {
  const { ask } = start();
  const url = `${ADDRESSES.repairs}/query`;
  const area = { xmin: CENTER[0], ymin: CENTER[1], xmax: CENTER[0] + 9000, ymax: CENTER[1] + 9000 };
  const params = { geometry: JSON.stringify(area), geometryType: 'esriGeometryEnvelope', inSR: '102100' };
  const { extent, count } = await ask(url, { ...params, returnExtentOnly: 'true', returnCountOnly: 'true' });
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(100);
  expect(extent.xmin).toBeGreaterThanOrEqual(area.xmin);
  expect(extent.ymax).toBeLessThanOrEqual(area.ymax);
  const { features } = await ask(url, { ...params, outSR: '4326', resultRecordCount: '1' });
  // Degrees: in the ocean.
  expect(features[0].geometry.x).toBeCloseTo(-35.9, 0);
  expect(features[0].geometry.y).toBeCloseTo(40.9, 0);
});

test('what the map view asks for each of its tiles', async () => {
  const { ask } = start();
  const tile = { where: '1=1', resultType: 'tile', returnExceededLimitFeatures: 'false' };
  // Too many: none, and the view asks for smaller tiles.
  expect(await ask(`${ADDRESSES.repairs}/query`, tile)).toMatchObject({
    ...{ features: [], exceededTransferLimit: true },
  });
  const { features } = await ask(`${ADDRESSES.zones}/query`, { ...tile, returnCentroid: 'true' });
  const xs = features[0].geometry.rings[0].map(([x]: [number]) => x);
  expect(features[0].centroid.x).toBeGreaterThan(Math.min(...xs));
  expect(features[0].centroid.x).toBeLessThan(Math.max(...xs));
  const page = { maxRecordCountFactor: '4', resultRecordCount: '1000' };
  expect((await ask(`${ADDRESSES.repairs}/query`, page)).features).toHaveLength(800);
});

test('the SQL of the SDK, with its unknown', () => {
  const row = { a: 4, b: null, c: "l'eau", d: Date.UTC(2025, 0, 2) };
  const types = { a: 'Integer', b: 'Double', c: 'String', d: 'Date' };
  const fields = Object.entries(types).map(([name, type]) => ({ name, type: `esriFieldType${type}` }));
  const read = (text: string) => compile(text, fields)(row);
  expect(read('a = 4 AND b = 1')).toBeNull();
  expect(read('a = 5 AND b = 1')).toBe(false);
  expect(read('a = 4 OR b = 1')).toBe(true);
  expect(read('b IS NULL AND a IS NOT NULL')).toBe(true);
  expect(read("c = 'l''eau'")).toBe(true);
  expect(read("d >= TIMESTAMP '2025-01-02 00:00:00' AND d < DATE '2025-01-03'")).toBe(true);
  // Between two dates: days.
  expect(read("(d - TIMESTAMP '2025-01-01 12:00:00')")).toBe(0.5);
  expect(read('a NOT IN (1, 2) AND a BETWEEN 4 AND 5')).toBe(true);
  // Whole numbers stay whole.
  expect([read('a / 3'), read('a / 3.0'), read('CAST(a AS FLOAT) / 5')]).toEqual([1, 4 / 3, 0.8]);
  expect(() => read('((a / 0) * 100)')).toThrow(ServiceError);
  expect(read('CASE WHEN a = 0 THEN 1 / a END')).toBeNull();
  expect(read('power(a, 0.5) + a * 2 - 1')).toBe(9);
  expect(read('CASE WHEN ((a >= 1) AND (a < 3)) THEN 1 WHEN a > 3 THEN 2 ELSE 0 END')).toBe(2);
  for (const text of ['a LIKE 4', 'soundex(a) = 1', 'a = 4; drop', 'a = 4 4', "a = '"])
    expect(() => read(text), text).toThrow(UnknownRequest);
  // Each database has its own answer for mixed types.
  for (const text of [
    ...['c = 5', "a = 'abc'", "d >= '2025-01-01'", 'd > 5', "a IN (1, '2')", "a BETWEEN 1 AND 'z'"],
    ...["CASE WHEN a = 4 THEN 1 ELSE 'x' END", 'c + 1', '-c', 'power(c, 2)', 'CAST(c AS FLOAT)'],
    ...['a AND b = 1', 'NOT a', 'CASE WHEN a THEN 1 END', '(a = 4) = (a = 5)'],
    ...["d = DATE '2025-02-30'", "d = TIMESTAMP '2025-01-01 25:00:00'", "d = DATE '2025'"],
  ])
    expect(() => read(text), text).toThrow(UnknownRequest);
});

test('classes', () => {
  // Three groups that no other cut separates as well.
  const values = [1, 2, 3, 10, 11, 12, 50, 51];
  expect(limitsOf('esriClassifyNaturalBreaks', values, 3)).toEqual([3, 12, 51]);
  expect(limitsOf('esriClassifyQuantile', values, 4)).toEqual([2, 10, 12, 51]);
  expect(limitsOf('esriClassifyEqualInterval', [0, 1, 10], 4)).toEqual([2.5, 5, 7.5, 10]);
  // More classes than values.
  expect(limitsOf('esriClassifyNaturalBreaks', [1, 1, 2], 5)).toEqual([1, 2]);
  const deviation = limitsOf('esriClassifyStandardDeviation', [1, 2, 3, 4, 5], 5, 1);
  expect(deviation.map((limit) => Number(limit.toFixed(3)))).toEqual([2.209, 3.791, 5]);
});

test('classes divided by a field that is zero somewhere', async () => {
  const { ask } = start();
  const { classBreakInfos, minValue } = await ask(`${ADDRESSES.zones}/generateRenderer`, {
    classificationDef: JSON.stringify({
      ...{ type: 'classBreaksDef', classificationField: 'repairs', breakCount: 4 },
      ...{ classificationMethod: 'esriClassifyQuantile' },
      ...{ normalizationType: 'esriNormalizeByField', normalizationField: 'workshops' },
    }),
  });
  const rows = rowsOf(ADDRESSES.zones).filter(({ workshops }) => workshops !== 0);
  expect(rows.length).toBeLessThan(60);
  const shares = rows.map(({ repairs, workshops }) => (repairs as number) / (workshops as number));
  expect(minValue).toBe(Math.min(...shares));
  expect(classBreakInfos).toHaveLength(4);
  expect(classBreakInfos[3].classMaxValue).toBe(Math.max(...shares));
});

test('a request that nobody knows says its address, without the token', () => {
  const { respond } = start();
  const url = `${ADDRESSES.zones}/query`;
  expect(() => respond(url, { having: 'x', token: 'access-1' })).toThrow(`POST ${url}?f=json&having=x`);
  for (const [address, params] of [
    [url, { f: 'pbf' }],
    [url, { where: 'soundex(name) = 1' }],
    [url, { outSR: '2154' }],
    [`${ADDRESSES.zones}/addFeatures`, {}],
    [`${VECTOR_TILES}/resources/sprites/sprite.json`, {}],
    [`${PORTAL}/community/users/demo/favorites`, {}],
    [`${PORTAL}/search`, { q: 'type:"Web Map" OR type:"Layer"' }],
  ] as const)
    expect(() => respond(address, params), address).toThrow(UnknownRequest);
  // The answers of the portal: only what it recorded.
  const server = 'https://portal.example/server/rest';
  expect(respond(`${server}/services/Synthetic/Repairs/FeatureServer/0`)).toBeNull();
  expect(
    respond(`${server}/services/Utilities/PrintingTools/GPServer/Export%20Web%20Map%20Task/execute`),
  ).toBeNull();
  for (const address of [
    `${server}/services`,
    `${server}/services/Synthetic/Repairs/FeatureServer/7`,
    `${server}/services/Other/MapServer`,
    'https://portal.example/server/admin',
  ])
    expect(() => respond(address), address).toThrow(`POST ${address}?f=json`);
  for (const params of [{ geometry: '{' }, { outStatistics: '[{' }])
    expect(() => respond(url, params), JSON.stringify(params)).toThrow(`POST ${url}?f=json&`);
  expect(() => respond(`${PRINT.sync}/execute`, asked(webMap([]), 'PDF', '{'))).toThrow(
    '/execute?f=json&Web_Map',
  );
});

test('tokens', async () => {
  const { accessTokens, maps, ask } = start();
  expect((await ask(ADDRESSES.zones, {}, '')).error.code).toBe(499);
  expect((await ask(`${PORTAL}/portals/self`, {}, '')).error.code).toBe(499);
  expect((await ask(ADDRESSES.zones, {}, 'other')).error.code).toBe(498);
  const { token } = await ask(`${PORTAL}/generateToken`, { serverUrl: ADDRESSES.zones });
  expect((await ask(ADDRESSES.zones, {}, token)).name).toBe('Zones');
  maps.tokens.layerDies();
  for (const known of ['access-1', token])
    expect((await ask(ADDRESSES.zones, {}, known)).error.code).toBe(498);
  expect((await ask(`${PORTAL}/portals/self`)).user.username).toBe('demo');
  accessTokens.add('access-2');
  expect((await ask(ADDRESSES.zones, {}, 'access-2')).name).toBe('Zones');
});

test('a token for the server lives as long as that of the person, and can be refused', async () => {
  const { accessTokens, maps, ask } = start();
  const url = `${PORTAL}/generateToken`;
  const { token } = await ask(url, { serverUrl: ADDRESSES.zones });
  accessTokens.delete('access-1');
  accessTokens.add('access-2');
  expect((await ask(ADDRESSES.zones, {}, token)).error.code).toBe(498);
  const other = await ask(url, { serverUrl: ADDRESSES.zones }, 'access-2');
  expect((await ask(ADDRESSES.zones, {}, other.token)).name).toBe('Zones');
  maps.fail.add('token');
  expect((await ask(url, { serverUrl: ADDRESSES.zones }, 'access-2')).error.code).toBe(400);
  expect((await ask(`${PORTAL}/portals/self`, {}, 'access-2')).user.username).toBe('demo');
});

test('layers that fail, and what a test adds', async () => {
  const { maps, ask } = start();
  const url = maps.addLayer({ ...layerAt(ADDRESSES.zones), name: 'More zones' });
  expect(Object.values(ADDRESSES)).not.toContain(url);
  expect((await ask(url)).name).toBe('More zones');
  expect((await ask(`${url}/query`, { returnCountOnly: 'true' })).count).toBe(60);
  const service = await ask(url.replace(/\/\d+$/, ''));
  expect(service.layers.at(-1)).toMatchObject({ name: 'More zones' });
  const id = maps.addWebMap('In degrees', { operationalLayers: [{ url }], spatialReference: { wkid: 4326 } });
  const added = await ask(`${PORTAL}/content/items/${id}/data`);
  expect(added).toMatchObject({ operationalLayers: [{ url }], spatialReference: { wkid: 4326 } });
  expect(added.baseMap.title).toBe('Ground');
  expect((await ask(`${PORTAL}/search`, { q: '"in degrees"' })).results).toMatchObject([{ id }]);
  await ask(
    `${PRINT.sync}/execute`,
    asked(webMap([{ ...zones({ type: 'simple', symbol: fill(RED) }), url }])),
  );
  expect(maps.prints).toHaveLength(1);
  // For this test only.
  const again = start();
  expect(() => again.respond(url)).toThrow(UnknownRequest);
  expect((await again.ask(`${PORTAL}/content/items/${id}`)).error.code).toBe(400);
  maps.fail.add('layer');
  expect((await ask(ADDRESSES.zones)).error.code).toBe(500);
  expect((await ask(`${ADDRESSES.zones}/query`)).error.code).toBe(500);
});

test('the portal: web maps, groups, search', async () => {
  const { ask, maps } = start();
  const { basemapGalleryGroupQuery } = await ask(`${PORTAL}/portals/self`);
  const groups = await ask(`${PORTAL}/community/groups`, { q: basemapGalleryGroupQuery });
  expect(groups.results.map(({ id }: { id: string }) => id)).toEqual([GROUPS.basemaps]);
  const search = async (params: Record<string, string>) => await ask(`${PORTAL}/search`, params);
  const backgrounds = await search({ q: `group:"${GROUPS.basemaps}" AND type:"Web Map"` });
  expect(backgrounds.results.map(({ id }: { id: string }) => id).sort()).toEqual(
    Object.values(BASEMAPS).sort(),
  );
  expect(await search({ q: 'type:"Web Map" group:x' })).toMatchObject({ total: 0, nextStart: -1 });
  expect(await search({ q: 'type:"Web Map"', num: '4' })).toMatchObject({ total: 9, num: 4, nextStart: 5 });
  // A title in quotes, with the quotes of the person escaped.
  const quoted = async (q: string) => (await search({ q })).total;
  maps.addWebMap('The "big" map', {});
  expect(await quoted('type:"Web Map" AND "the \\"big\\" map"')).toBe(1);
  expect(await quoted('type:"Web Map" AND "\\") OR type:\\""')).toBe(0);
  // Whole words, in this order when they are in quotes. A part of a word needs an asterisk, at its end.
  for (const [q, total] of [
    ['"or"', 0],
    ['"big map"', 1],
    ['"map big"', 0],
    ['"bi"', 0],
    ['"bi*"', 0],
    ['bi', 0],
    ['bi*', 1],
    ['type:"Web Map" AND ("bi" OR bi*) AND ("map" OR map*)', 1],
    ['(type:"Web Map" AND big) AND -the', 0],
    ['("or" OR or*)', 0],
  ] as const)
    expect(await quoted(q), q).toBe(total);
  for (const q of [
    '*ig',
    'b*g',
    'big OR map',
    '(big OR map the)',
    '(big',
    'big)',
    'NOT big',
    '(big OR )',
    'big~',
    'AND big',
  ])
    await expect(async () => search({ q }), q).rejects.toThrow(UnknownRequest);
  const inGroup = await ask(`${PORTAL}/content/groups/${GROUPS.basemaps}/search`, {
    ...{ q: 'type:"Web Map" -type:"Web Application"', bbox: '', sortField: 'name', sortOrder: 'desc' },
  });
  expect(inGroup.results.map(({ title }: { title: string }) => title)).toEqual(['Plain', 'Ground']);
  // Asked by the SDK before the style of the service.
  const missing = await ask(`${PORTAL}/content/items/${BASEMAPS.vector}/resources/styles/root.json`);
  expect(missing.error.code).toBe(400);
  const data = (id: string) => ask(`${PORTAL}/content/items/${id}/data`);
  expect((await data(WEBMAPS.blend)).operationalLayers[0].blendMode).toBe('xor');
  expect((await data(WEBMAPS.groups)).operationalLayers[1].layers[1].layers).toHaveLength(1);
  expect((await data(WEBMAPS.cluster)).operationalLayers[1].layerDefinition.featureReduction.type).toBe(
    'cluster',
  );
  expect((await data(WEBMAPS.forbidden)).operationalLayers[1].url).toBe(ADDRESSES.forbidden);
  // Gone, or never there.
  expect((await data('0'.repeat(32))).error.code).toBe(400);
  maps.fail.add('webmap');
  expect((await data(WEBMAPS.simple)).error.code).toBe(500);
});

test('the tiles hold one square, or one colour', async () => {
  // The whole world: a square too small to see. Then the tile that holds its top left corner.
  const [z, half] = [8, 20037508.342787];
  const size = (2 * half) / 2 ** z;
  const [x, y] = [Math.floor((GROUND.xmin + half) / size), Math.floor((half - GROUND.ymax) / size)];
  const tile = vectorTile(z, y, x);
  const left = Math.round(((GROUND.xmin + half) / size - x) * 4096);
  // The command « move to », then the first coordinate, folded as the format wants.
  const start = tile.subarray(tile.indexOf(Buffer.from([0x18, 0x03])) + 4);
  expect(start[0]).toBe(9);
  expect(((start[1] as number) & 127) + (start[2] as number) * 128).toBe(left * 2);
  expect(vectorTile(z, y + 20, x)).toHaveLength(0);
  const style = await answerBasemap(STYLE)?.json();
  expect(JSON.stringify(style)).not.toMatch(/glyphs|sprite|text-field/);
  const image = Buffer.from((await answerBasemap(`${IMAGE_TILES}/tile/3/2/1`)?.arrayBuffer()) as ArrayBuffer);
  expect([image.toString('latin1', 1, 4), image.readUInt32BE(16)]).toEqual(['PNG', 256]);
});

const SCALE = 500_000;
const LINE = { type: 'esriSLS', style: 'esriSLSSolid', color: [10, 20, 30, 255], width: 1 };
const fill = (color: number[]) => ({ type: 'esriSFS', style: 'esriSFSSolid', color, outline: LINE });
const [RED, GREEN, BLUE] = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
];
const CIRCLE = { type: 'esriSMS', style: 'esriSMSCircle', color: RED, size: 6, outline: null };
const zones = (renderer: object, more: object = {}) => ({
  id: 'zones',
  url: ADDRESSES.zones,
  token: 'access-1',
  layerDefinition: { drawingInfo: { renderer }, ...more },
});
const webMap = (operationalLayers: object[], options: object = {}, size: object = {}) => ({
  mapOptions: {
    extent: { xmin: CENTER[0] - 1, ymin: CENTER[1] - 1, xmax: CENTER[0] + 1, ymax: CENTER[1] + 1 },
    scale: SCALE,
    ...options,
  },
  exportOptions: { dpi: 300, outputSize: [1063, 709], ...size },
  operationalLayers,
});
const asked = (map: object, Format = 'PDF', Web_Map_as_JSON = JSON.stringify(map)) => ({
  Web_Map_as_JSON,
  Format,
  Layout_Template: 'MAP_ONLY',
});
async function printed(map: object, format = 'PDF') {
  const { ask, respond, maps } = start();
  const { results } = await ask(`${PRINT.sync}/execute`, asked(map, format));
  const file = Buffer.from((await respond(results[0].value.url)?.arrayBuffer()) as ArrayBuffer);
  const text = file.toString('latin1');
  // The drawings, unpacked.
  const drawn = [...text.matchAll(/\/Length (\d+) >>\nstream\n/g)]
    .map((found) => {
      const from = found.index + found[0].length;
      return inflateSync(file.subarray(from, from + Number(found[1]))).toString('latin1');
    })
    .join('\n');
  return { text, drawn, maps };
}

test('the page printed has the size asked, and what was sent is kept', async () => {
  const map = webMap([zones({ type: 'simple', symbol: fill(RED) })]);
  const { text, maps } = await printed(map);
  const [, width, height] = /\/MediaBox \[0 0 (\S+) (\S+)\]/.exec(text) ?? [];
  expect(Number(width)).toBeCloseTo(255.12, 2);
  expect(Number(height)).toBeCloseTo(170.16, 2);
  expect(maps.prints).toMatchObject([{ format: 'PDF', webMap: map, renderer: { type: 'simple' } }]);
  const svg = await printed(map, 'SVG');
  expect(svg.text).toContain('width="255.12000pt" height="170.16000pt"');
  expect(svg.text.match(/<path/g)).toHaveLength(60);
});

test('the scale places what is drawn, and the extent only its centre', async () => {
  // 10 mm to the right and 20 mm up, on paper.
  const at = { x: CENTER[0] + 0.01 * SCALE, y: CENTER[1] + 0.02 * SCALE };
  const mark = {
    title: 'Marks',
    featureCollection: {
      layers: [
        {
          layerDefinition: {
            geometryType: 'esriGeometryPoint',
            fields: [],
            drawingInfo: { renderer: { type: 'simple', symbol: { ...CIRCLE, style: 'esriSMSSquare' } } },
          },
          featureSet: { features: [{ attributes: {}, geometry: at }] },
        },
      ],
    },
  };
  const corner = async (rotation: number) => {
    const { drawn } = await printed(webMap([mark], { rotation }));
    return /(\S+) (\S+) m/.exec(drawn)?.slice(1).map(Number) as [number, number];
  };
  const mm = 72 / 25.4;
  // The top left corner of a square of 6 points.
  const [x, y] = await corner(0);
  expect(x).toBeCloseTo(255.12 / 2 + 10 * mm - 3, 2);
  expect(y).toBeCloseTo(170.16 / 2 - 20 * mm - 3, 2);
  // A quarter of a turn, counterclockwise: up becomes left.
  const [turnedX, turnedY] = await corner(90);
  expect(turnedX).toBeCloseTo(255.12 / 2 - 20 * mm - 3, 2);
  expect(turnedY).toBeCloseTo(170.16 / 2 - 10 * mm - 3, 2);
});

test('each renderer is drawn on the zones', async () => {
  const all = rowsOf(ADDRESSES.zones);
  const painted = (drawn: string, color: string) => drawn.split(`${color} rg`).length - 1;
  const symbol = fill(RED);
  const limit = numbers(all, 'repairs').toSorted((a, b) => a - b)[20] as number;
  const classes = await printed(
    webMap([
      zones({
        ...{ type: 'classBreaks', field: 'repairs', minValue: 0 },
        classBreakInfos: [
          // The value of a zone: a limit belongs to the class below it.
          { classMaxValue: limit, symbol: fill(RED) },
          { classMaxValue: 1000, symbol: fill(GREEN) },
        ],
      }),
    ]),
  );
  const low = all.filter(({ repairs }) => (repairs as number) <= limit).length;
  expect([painted(classes.drawn, '1 0 0'), painted(classes.drawn, '0 1 0')]).toEqual([low, 60 - low]);

  const categories = await printed(
    webMap([
      zones(
        {
          ...{ type: 'uniqueValue', field1: 'size', defaultSymbol: fill(BLUE) },
          uniqueValueInfos: [{ value: 'small', symbol }],
        },
        { definitionExpression: "size <> 'large'" },
      ),
    ]),
  );
  const [small, large] = ['small', 'large'].map((size) => all.filter((row) => row.size === size).length);
  expect(painted(categories.drawn, '1 0 0')).toBe(small);
  expect(painted(categories.drawn, '0 0 1')).toBe(60 - Number(small) - Number(large));

  const gradient = await printed(
    webMap([
      zones(
        {
          ...{ type: 'simple', symbol },
          visualVariables: [
            {
              ...{ type: 'colorInfo', field: 'ratio' },
              stops: [
                { value: 0, color: [0, 0, 0, 255] },
                { value: 100, color: [255, 255, 255, 255] },
              ],
            },
          ],
        },
        { definitionExpression: 'OBJECTID = 1' },
      ),
    ]),
  );
  const share = Number((Number(all[0]?.ratio) / 100).toFixed(3));
  expect(gradient.drawn).toContain(`${share} ${share} ${share} rg`);

  const sizes = await printed(
    webMap([
      zones(
        {
          ...{ type: 'simple', symbol: { ...CIRCLE, style: 'esriSMSSquare' } },
          visualVariables: [
            {
              type: 'sizeInfo',
              field: 'OBJECTID',
              minDataValue: 1,
              maxDataValue: 5,
              minSize: 4,
              maxSize: 20,
            },
          ],
        },
        { definitionExpression: 'OBJECTID = 2' },
      ),
    ]),
  );
  const [left = 0, right = 0] = /(\S+) \S+ m (\S+) \S+ l/.exec(sizes.drawn)?.slice(1).map(Number) ?? [];
  expect(right - left).toBeCloseTo(8, 2);

  const dots = await printed(
    webMap([
      zones(
        { type: 'dotDensity', dotValue: 1, attributes: [{ field: 'workshops', color: GREEN }], dotSize: 1 },
        { definitionExpression: 'OBJECTID <= 10' },
      ),
    ]),
  );
  const workshops = numbers(all.slice(0, 10), 'workshops').reduce((a, b) => a + b, 0);
  expect(painted(dots.drawn, '0 1 0')).toBe(workshops);

  const heat = await printed(
    webMap([
      {
        ...{ id: 'repairs', url: ADDRESSES.repairs, token: 'access-1' },
        layerDefinition: {
          drawingInfo: {
            renderer: {
              ...{ type: 'heatmap', radius: 12, minDensity: 0, maxDensity: 0.05 },
              colorStops: [
                { ratio: 0, color: [255, 0, 0, 0] },
                { ratio: 1, color: RED },
              ],
            },
          },
        },
      },
    ]),
  );
  expect(painted(heat.drawn, '1 0 0')).toBeGreaterThan(100);
});

test('the transparency, the blend and the backgrounds', async () => {
  const layer = {
    ...zones({ type: 'simple', symbol: fill([255, 0, 0, 51]) }),
    opacity: 0.5,
    blendMode: 'multiply',
  };
  const ground = { type: 'VectorTileLayer', styleUrl: STYLE };
  const { text, drawn } = await printed(webMap([ground, { url: IMAGE_TILES }, layer]));
  expect(text).toContain('/ca 0.5 /CA 0.5 /BM /Multiply');
  expect(text).toContain('/ca 0.2 /CA 1');
  expect(text).toContain('/Subtype /Image');
  expect(drawn).toContain('0.941 0.933 0.902 rg');
  // White by default, or nothing.
  expect(drawn).toContain('1 1 1 rg 0 0 255.12 170.16 re f');
  const clear = await printed(webMap([layer], { background: { color: [0, 0, 0, 0] } }));
  expect(clear.drawn).not.toContain(' re f');
  const svg = await printed(webMap([layer], { background: { color: [0, 0, 0, 0] } }), 'SVG');
  expect(svg.text).toContain('<g opacity="0.5" style="mix-blend-mode:multiply"');
  expect(svg.text).toContain('fill="rgb(255,0,0)" fill-opacity="0.2"');
  expect(svg.text).toContain('fill="rgb(0,0,0)" fill-opacity="0"');
});

test('a layer that is hidden, or out of its scales, is not drawn', async () => {
  const layer = zones({ type: 'simple', symbol: fill(RED) });
  const drawn = async (more: object) =>
    (await printed(webMap([{ ...layer, ...more }]), 'SVG')).text.match(/<path/g)?.length ?? 0;
  expect(await drawn({ visibility: false })).toBe(0);
  expect(await drawn({ minScale: SCALE - 1 })).toBe(0);
  expect(await drawn({ maxScale: SCALE + 1 })).toBe(0);
  expect(await drawn({ minScale: SCALE, maxScale: SCALE })).toBe(60);
  expect(await drawn({ minScale: 0, maxScale: 0 })).toBe(60);
});

test('only Web Mercator is printed', () => {
  const { respond } = start();
  const print = (map: object, outSR?: object) => () =>
    respond(`${PRINT.sync}/execute`, {
      ...asked(map),
      ...(outSR ? { 'env:outSR': JSON.stringify(outSR) } : {}),
    });
  const { extent } = webMap([]).mapOptions;
  for (const known of [{ wkid: 102100 }, { wkid: 3857 }, { wkid: 102100, latestWkid: 3857 }])
    expect(print(webMap([], { spatialReference: known }), known)).not.toThrow();
  for (const other of [{ wkid: 4326 }, { wkid: 2154 }, { wkt: 'PROJCS[]' }]) {
    expect(print(webMap([], { spatialReference: other }))).toThrow('projection');
    expect(print(webMap([], { extent: { ...extent, spatialReference: other } }))).toThrow('projection');
    expect(print(webMap([]), other)).toThrow('projection');
  }
});

test('what the real service prints wrongly fails the test', () => {
  const { respond } = start();
  const simple = { type: 'simple', symbol: fill(RED) };
  const print = (map: object, format?: string) => () => respond(`${PRINT.sync}/execute`, asked(map, format));
  expect(print(webMap([], { scale: undefined }))).toThrow('no scale');
  expect(print(webMap([], {}, { outputSize: [1062.99, 709] }))).toThrow('whole pixels');
  expect(print(webMap([{ ...zones(simple), blendMode: 'xor' }]))).toThrow('the blend xor');
  expect(print(webMap([{ ...zones(simple), effect: 'blur(2px)' }]))).toThrow('effect is not known');
  expect(print(webMap([zones(simple, { featureReduction: { type: 'binning' } })]))).toThrow('by binning');
  expect(print(webMap([zones({ type: 'pieChart' })]))).toThrow('no drawing for the renderer');
  const theme = { type: 'colorInfo', field: 'ratio', theme: 'above-and-below', stops: [] };
  expect(print(webMap([zones({ ...simple, visualVariables: [theme] })]))).toThrow('variable.theme');
  // PNG32 is that of the preview, and known.
  for (const other of ['PNG8', 'JPG', 'GIF']) expect(print(webMap([]), other)).toThrow('Print not known');
  // Nothing that is sent and not drawn passes in silence.
  const drawn = (symbol: object) => print(webMap([zones({ type: 'simple', symbol })]));
  expect(print(webMap([{ ...zones(simple), effect: 'blur(2px)', visibility: false }]))).toThrow('effect');
  expect(print(webMap([], { showAttribution: true }))).toThrow('showAttribution');
  expect(print({ ...webMap([]), layoutOptions: { titleText: 'Repairs' } })).toThrow('titleText');
  expect(print(webMap([zones(simple, { minScale: 1000 })]))).toThrow('minScale');
  expect(print(webMap([zones(simple, { drawingInfo: { renderer: simple, transparency: 40 } })]))).toThrow(
    'transparency',
  );
  expect(drawn({ ...CIRCLE, xoffset: 2 })).toThrow('xoffset');
  expect(drawn({ ...CIRCLE, angle: 45 })).toThrow('angle');
  expect(drawn({ ...CIRCLE, style: 'esriSMSCross' })).toThrow('no drawing for esriSMSCross');
  expect(drawn({ ...fill(RED), haloSize: 2 })).toThrow('haloSize');
  expect(drawn({ ...fill(RED), outline: { ...LINE, style: 'esriSLSDash' } })).toThrow(
    'no drawing for esriSLSDash',
  );
  expect(drawn({ ...CIRCLE, angle: 0, xoffset: 0, yoffset: 0 })).not.toThrow();
  const dots = { type: 'dotDensity', dotValue: 1, attributes: [{ field: 'repairs', color: RED }] };
  expect(print(webMap([zones({ ...dots, outline: { ...LINE, style: 'esriSLSDot' } })]))).toThrow(
    'esriSLSDot',
  );
  // Drawn by hand on the map, each with its own symbol.
  const sketch = (feature: object) =>
    print(
      webMap([
        {
          featureCollection: {
            layers: [
              {
                layerDefinition: { geometryType: 'esriGeometryPoint', drawingInfo: { renderer: simple } },
                featureSet: { features: [feature] },
              },
            ],
          },
        },
      ]),
    );
  expect(sketch({ attributes: {}, geometry: { x: 0, y: 0 }, symbol: CIRCLE })).toThrow('feature.symbol');
  const degrees = { x: 2, y: 48, spatialReference: { wkid: 4326 } };
  expect(sketch({ attributes: {}, geometry: degrees })).toThrow('projection');
  // A class that no zone is in.
  const unused = { value: 'huge', symbol: { ...fill(RED), shadow: 1 } };
  expect(print(webMap([zones({ type: 'uniqueValue', field1: 'size', uniqueValueInfos: [unused] })]))).toThrow(
    'shadow',
  );
});

test('a print that fails, at once or later', async () => {
  const { ask, respond, maps } = start();
  const map = webMap([zones({ type: 'simple', symbol: fill(RED) })]);
  const end = async () => {
    const { jobId } = await ask(`${PRINT.async}/submitJob`, asked(map));
    const status = async () => (await ask(`${PRINT.async}/jobs/${jobId}`)).jobStatus;
    expect(await status()).toBe('esriJobExecuting');
    return { status: await status(), result: await ask(`${PRINT.async}/jobs/${jobId}/results/Output_File`) };
  };
  const { status, result } = await end();
  expect(status).toBe('esriJobSucceeded');
  expect(respond(result.value.url)?.headers.get('content-type')).toBe('application/pdf');
  // The labels are not drawn, and it says so.
  const labelled = {
    ...zones({}),
    title: 'Zones',
    showLabels: true,
    layerDefinition: {
      drawingInfo: { renderer: { type: 'simple', symbol: fill(RED) }, labelingInfo: [{}] },
    },
  };
  await ask(`${PRINT.sync}/execute`, asked(webMap([labelled])));
  expect(maps.prints.at(-1)?.notDrawn).toEqual(['labels of Zones']);
  const { layerDefinition } = labelled;
  const grouped = {
    ...labelled,
    layerDefinition: { ...layerDefinition, featureReduction: { type: 'cluster' } },
  };
  await ask(`${PRINT.sync}/execute`, asked(webMap([grouped])));
  expect(maps.prints.at(-1)?.notDrawn).toEqual(['groups of Zones', 'labels of Zones']);
  // A layer that the server cannot read.
  const without = webMap([{ ...zones({}), token: undefined }]);
  expect((await ask(`${PRINT.sync}/execute`, asked(without))).error.code).toBe(400);
  // With the right token too, when the person has no right to it.
  const forbidden = webMap([{ ...zones({}), url: ADDRESSES.forbidden }]);
  expect((await ask(`${PRINT.sync}/execute`, asked(forbidden))).error).toMatchObject({
    ...{ code: 400, details: [`Failed to create layer from URL ${ADDRESSES.forbidden}`] },
  });
  maps.fail.add('print');
  expect((await ask(`${PRINT.sync}/execute`, asked(map))).error.code).toBe(400);
  expect((await end()).status).toBe('esriJobFailed');
});

test('a job that is cancelled never succeeds', async () => {
  const { ask } = start();
  const { jobId } = await ask(`${PRINT.async}/submitJob`, asked(webMap([])));
  const job = `${PRINT.async}/jobs/${jobId}`;
  expect((await ask(`${job}/cancel`)).jobStatus).toBe('esriJobCancelled');
  for (let i = 0; i < 3; i++) expect((await ask(job)).jobStatus).toBe('esriJobCancelled');
  expect((await ask(`${job}/results/Output_File`)).error.code).toBe(400);
});

test('a page of the wrong size, and web pages in place of a print', async () => {
  const { ask, respond, maps } = start();
  const execute = async () => {
    const { results } = await ask(`${PRINT.sync}/execute`, asked(webMap([])));
    return respond(results[0].value.url) as Response;
  };
  maps.fail.add('print-size');
  const [, width] = /\/MediaBox \[0 0 (\S+) /.exec(await (await execute()).text()) ?? [];
  expect(Math.abs(Number(width) - 255.12)).toBeGreaterThan(10);
  maps.fail.clear();
  maps.fail.add('file-html');
  expect((await execute()).headers.get('content-type')).toBe('text/html');
  maps.fail.add('print-html');
  for (const task of [`${PRINT.sync}/execute`, `${PRINT.async}/submitJob`]) {
    const answer = respond(task, asked(webMap([])));
    expect([answer?.status, await answer?.text()]).toEqual([200, expect.stringMatching(/^<!doctype html>/)]);
  }
});
