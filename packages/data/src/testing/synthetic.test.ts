import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { buildRequest, type RequestSpec, replayFetch } from './recording.ts';
import { RECORDINGS, recordSynthetic, requests } from './synthetic.ts';

const replay = replayFetch(RECORDINGS);
const fetchNamed = (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return replay(buildRequest(spec, 'https://portal.example'));
};
const json = async (name: string) => (await fetchNamed(name)).json();
const rows = async (name: string) =>
  (await json(name)).features.map((feature: { attributes: object }) => feature.attributes);

const statistics = (name: string) => {
  const { outStatistics = '[]' } = requests.find((request) => request.name === name)?.params ?? {};
  type Statistic = Record<string, unknown> & { statisticParameters?: { value: number } };
  return (JSON.parse(outStatistics) as Statistic[]).map((s) =>
    [s.statisticType, s.statisticParameters?.value, s.onStatisticField, s.outStatisticFieldName].filter(
      (part) => part !== undefined,
    ),
  );
};

// The replies are looked up by name: the figures only hold for these definitions and filters.
test('the requests ask for what the replies contain', () => {
  const count = ['count', 'OBJECTID', 'repairs'];
  const sum = ['sum', 'parts', 'parts_sum'];
  expect(statistics('totals')).toEqual([
    count,
    sum,
    ['avg', 'wait_min', 'wait_avg'],
    ['min', 'wait_min', 'wait_lowest'],
    ['max', 'wait_min', 'wait_highest'],
  ]);
  expect(statistics('by-zone')).toEqual([count, sum]);
  expect(statistics('nothing')).toEqual([count, sum]);
  expect(statistics('percentiles')).toEqual([
    ['PERCENTILE_CONT', 0.5, 'wait_min', 'wait_p50'],
    ['PERCENTILE_DISC', 0.9, 'wait_min', 'wait_p90'],
    ['PERCENTILE_CONT', 0.9, 'wait_min', 'wait_p90_cont'],
  ]);
  const all = 'OBJECTID,zone_code,zone_name,outcome,parts,wait_min,repaired_on';
  const page = (where: string, resultOffset: string) => ({
    f: 'json',
    where,
    outFields: all,
    orderByFields: 'OBJECTID',
    resultOffset,
    resultRecordCount: '100',
    returnGeometry: 'false',
  });
  const params = Object.fromEntries(
    requests.map((request) => {
      const { outStatistics: _, ...rest } = request.params ?? {};
      return [request.name, rest];
    }),
  );
  expect(params).toMatchObject({
    'page-1': page('1=1', '0'),
    'page-2': page('1=1', '100'),
    'page-3': page('1=1', '200'),
    failed: page("outcome = 'failed'", '0'),
    distinct: {
      where: '1=1',
      outFields: 'zone_code,zone_name',
      orderByFields: 'zone_code',
      returnDistinctValues: 'true',
    },
  });
  expect(params.totals).toEqual({ f: 'json', where: '1=1' });
  expect(params.percentiles).toEqual({ f: 'json', where: '1=1' });
  expect(params.nothing).toEqual({ f: 'json', where: 'parts > 100' });
  expect(params['by-zone']).toEqual({
    f: 'json',
    where: '1=1',
    groupByFieldsForStatistics: 'zone_code,zone_name',
    orderByFields: 'repairs DESC,zone_code',
  });
});

// The figures below were computed by a separate Python program, not by the generator.
test('the totals are the expected ones', async () => {
  expect(await rows('totals')).toEqual([
    {
      repairs: 240,
      parts_sum: 291,
      wait_avg: 2667 / 220,
      wait_lowest: 2,
      wait_highest: 21.75,
    },
  ]);
});
test('counts and sums of integers are big integers, other statistics are doubles', async () => {
  const types = async (name: string) =>
    Object.fromEntries(
      (await json(name)).fields.map((field: { name: string; type: string }) => [field.name, field.type]),
    );
  const totals = { repairs: 'esriFieldTypeBigInteger', parts_sum: 'esriFieldTypeBigInteger' };
  expect(await types('totals')).toEqual({
    ...totals,
    wait_avg: 'esriFieldTypeDouble',
    wait_lowest: 'esriFieldTypeDouble',
    wait_highest: 'esriFieldTypeDouble',
  });
  expect(await types('by-zone')).toMatchObject(totals);
  expect(await types('nothing')).toEqual(totals);
});
test('a sum over no row is null', async () => {
  expect(await rows('nothing')).toEqual([{ repairs: 0, parts_sum: null }]);
});
test('the percentiles are the expected ones', async () => {
  const [row] = await rows('percentiles');
  expect(row).toEqual({
    wait_p50: 12.5,
    wait_p90: 19.75,
    wait_p90_cont: expect.closeTo(19.775, 9),
  });
});
test('the zones are grouped, in descending order, with a group for the missing zone', async () => {
  expect((await rows('by-zone')).map(Object.values)).toEqual([
    ['Z04', 'Indigo', 51, 48],
    ['Z02', 'Cobalt', 45, 61],
    ['Z05', 'Ochre', 37, 31],
    ['Z06', 'Slate', 37, 59],
    ['Z03', 'Émeraude', 35, 37],
    ['Z01', 'Amber', 29, 41],
    [null, null, 6, 14],
  ]);
});
test('a complete answer can say that nothing is left', async () => {
  const { features, exceededTransferLimit } = await json('failed');
  const found = features.map((f: { attributes: { OBJECTID: number } }) => f.attributes.OBJECTID);
  expect(found).toEqual([16, 17, 18, 31, 49, 63, 72, 102, 120, 132, 134, 136, 143, 187, 195, 200]);
  expect(exceededTransferLimit).toBe(false);
});
test('the pages hold every row once, and only the last one ends the reading', async () => {
  const pages = await Promise.all(['page-1', 'page-2', 'page-3'].map(json));
  expect(pages.map((page) => page.exceededTransferLimit)).toEqual([true, true, undefined]);
  const all = pages.flatMap((page) => page.features.map((f: { attributes: object }) => f.attributes));
  expect(all.map((row) => row.OBJECTID)).toEqual(Array.from({ length: 240 }, (_, i) => i + 1));
  expect(all.reduce((total, row) => total + row.parts, 0)).toBe(291);
  expect(all.filter((row) => row.wait_min === null)).toHaveLength(20);
});
test('the feature service is asked the same questions as the map service', () => {
  const spec = (name: string) => requests.find((request) => request.name === name);
  for (const name of ['layer', 'totals', 'by-zone', 'page-1']) {
    const { path, ...rest } = spec(name) as RequestSpec;
    expect(spec(`feature-${name}`)).toEqual({
      ...rest,
      name: `feature-${name}`,
      path: path.replace('MapServer', 'FeatureServer'),
    });
  }
});
test('the feature service gives the same figures as the map service', async () => {
  expect(await rows('feature-totals')).toEqual(await rows('totals'));
  expect((await rows('feature-totals'))[0]).toMatchObject({ repairs: 240, parts_sum: 291 });
  expect(await rows('feature-by-zone')).toEqual(await rows('by-zone'));
  expect(await rows('feature-page-1')).toEqual(await rows('page-1'));
  const page = await json('feature-page-1');
  expect(page.features).toHaveLength(100);
  expect(page.exceededTransferLimit).toBe(true);
});
test('the answers of the feature service have their own shape', async () => {
  for (const name of ['feature-totals', 'feature-by-zone', 'feature-page-1']) {
    const answer = await json(name);
    expect(answer).toMatchObject({ objectIdFieldName: 'OBJECTID', globalIdFieldName: '' });
    expect(answer).not.toHaveProperty('displayFieldName');
    expect(answer).not.toHaveProperty('fieldAliases');
  }
  expect(await json('feature-layer')).toMatchObject({
    objectIdField: 'OBJECTID',
    editingInfo: { lastEditDate: Date.UTC(2025, 0, 2, 9, 30) },
  });
});
test('the other responses are present', async () => {
  expect((await json('layer')).maxRecordCount).toBe(100);
  const zones = (await rows('distinct')).map((row: { zone_code: string }) => row.zone_code);
  expect(zones).toEqual(['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', null]);
  const error = await fetchNamed('error');
  expect([error.status, (await error.json()).error.code]).toEqual([200, 400]);
});
test('the print response leads to a PDF file', async () => {
  const { url } = (await json('print')).results[0].value;
  const response = await replay(url);
  expect(response.headers.get('content-type')).toBe('application/pdf');
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.subarray(0, 14).toString('latin1')).toBe('%PDF-1.4\n%\xE2\xE3\xCF\xD3');
  const text = bytes.toString('latin1');
  const start = Number(/startxref\n(\d+)/.exec(text)?.[1]);
  expect(text.slice(start, start + 4)).toBe('xref');
});
test('the committed files are exactly what the generator produces', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'corpus-')), 'recordings');
  await recordSynthetic(dir);
  const files = (await readdir(dir)).sort();
  expect(files).toHaveLength(requests.length);
  expect((await readdir(RECORDINGS)).sort()).toEqual(files);
  for (const file of files) {
    expect(await readFile(join(RECORDINGS, file), 'utf8')).toBe(await readFile(join(dir, file), 'utf8'));
  }
});
test('a request without a synthetic reply is named', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'corpus-'));
  await expect(recordSynthetic(dir, [{ name: 'unknown', path: '/x' }])).rejects.toThrow(/^unknown: /);
});
