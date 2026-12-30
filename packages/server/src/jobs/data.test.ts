import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { type Block, type Definition, dataResultSchema, type Indicator } from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import {
  ADDED,
  chart,
  indicatorsOf,
  kpi,
  layersOf,
  pageWith,
  sixBlocks,
  table,
  ZONINGS,
} from '../testing/figures.ts';
import { type BlockFailed, type ReadDeps, readFigures } from './data.ts';

const TOKEN = 'token-of-the-job';
const SERVER = 'https://portal.example/server';
const lease = {
  freshToken: async () => ({ token: TOKEN }),
  refresh: async () => ({ token: 'token-renewed' }),
};
const settings = {
  zonings: ZONINGS,
  projection: 3035,
  thresholds: [],
  timeZone: 'Etc/UTC',
  indicators: [LOCATED],
};
const read = (definition: Definition, changes: Partial<ReadDeps> = {}) =>
  readFigures(definition, {
    ...{ lease, settings, trustedUrls: [SERVER], indicators: indicatorsOf(LOCATED, ADDED) },
    ...{ now: new Date('2026-01-15T10:00:00Z'), signal: new AbortController().signal },
    ...changes,
  });
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    ({ failure, block, code }: BlockFailed) => ({ failure, block, code }),
  );
const served = (layers = layersOf()) => {
  vi.stubGlobal('fetch', layers.fetch);
  return layers;
};
afterEach(() => {
  vi.unstubAllGlobals();
});

test('six blocks, four different requests: four queries', async () => {
  const layers = served();
  const { results } = await read(sixBlocks());
  expect(results.map(({ block }) => block)).toEqual(['total', 'again', 'zones', 'table', 'months', 'parts']);
  for (const { result } of results) dataResultSchema.parse(result);
  expect(results[0]?.result.total).toBe(80);
  expect(layers.queries()).toHaveLength(4);
});
test('a table typed on the page asks nothing: the renderer reads it in the definition', async () => {
  const layers = served();
  const typed = table('typed');
  typed.data = { from: 'table', table: 'cells', columns: [0] };
  const { results } = await read(pageWith(typed));
  expect(results).toEqual([]);
  expect(layers.calls).toEqual([]);
});
test('a threshold of the catalogue masks what the page shows, though its indicator has none', async () => {
  served();
  const thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
  const { results } = await read(pageWith(chart('zones')), { settings: { ...settings, thresholds } });
  const [{ result } = {}] = results;
  expect(result?.points.some(({ label }) => label.endsWith('ensemble'))).toBe(true);
  // Indigo has two repairs.
  expect(result?.points.map(({ value }) => value)).not.toContain(2);
  expect(result?.points.find(({ label }) => label === 'Indigo')).toBeUndefined();
});
test('an indicator of the block with a threshold is judged with the whole page', async () => {
  served();
  const indicators = indicatorsOf({ ...LOCATED, disclosureThreshold: 5 }, ADDED);
  const page = pageWith(chart('zones'), chart('months', { groupBy: { kind: 'time', unit: 'month' } }));
  expect(await failureOf(read(page, { indicators }))).toEqual({
    ...{ failure: 'source', block: 'months', code: 'protected-grouping' },
  });
});
test('a statistic of the author is read on a free layer, and never on one with a threshold', async () => {
  const layers = served();
  const own = { ...kpi('own'), data: ownData('own', { source: LOCATED.source }) } as Block;
  const { results } = await read(pageWith(own));
  expect(results).toMatchObject([{ block: 'own', result: { name: 'Prix', indicator: 'own.own@1' } }]);
  const before = layers.queries().length;
  const thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
  const guarded = { settings: { ...settings, thresholds } };
  expect(await failureOf(read(pageWith(own), guarded))).toEqual({
    ...{ failure: 'source', block: 'own', code: 'protected-request' },
  });
  expect(layers.queries()).toHaveLength(before);
  // Nor on one that the catalogue does not offer: nobody knows whose rows it has.
  const layerUrl = LOCATED.source.layerUrl.replace(/\d+$/, '9');
  const beside = { ...kpi('own'), data: ownData('own', { source: { layerUrl, label: 'Suivi' } }) } as Block;
  expect(await failureOf(read(pageWith(beside)))).toMatchObject({ code: 'protected-request' });
  const nothing = { settings: { ...settings, indicators: [] } };
  expect(await failureOf(read(pageWith(own), nothing))).toMatchObject({ code: 'protected-request' });
  expect(layers.queries()).toHaveLength(before);
  // Beside others, it stops them all.
  expect(await failureOf(read(pageWith(kpi('total'), own), guarded))).toMatchObject({ block: 'own' });
});
test('a token refused once is renewed, and the query sent again', async () => {
  const layers = layersOf();
  const refused: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const token = new URLSearchParams(String(init.body)).get('token') ?? '';
    if (token === 'token-renewed') return layers.fetch(url, init);
    refused.push(token);
    return Response.json({ error: { code: 498, message: 'Invalid token.', details: [] } });
  });
  const { results } = await read(pageWith(kpi('total')));
  expect(results[0]?.result.total).toBe(80);
  expect(new Set(refused)).toEqual(new Set([TOKEN]));
});
test.each<[string, Indicator, object]>([
  [
    'its layer',
    { ...LOCATED, source: { ...LOCATED.source, layerUrl: 'https://other.example/a/MapServer/0' } },
    {},
  ],
  [
    'the layer of its reference',
    {
      ...LOCATED,
      references: [
        {
          ...{ id: 'all', label: 'Tout', level: null },
          source: { layerUrl: 'https://portal.example/server-2/a/MapServer/0', label: 'Ailleurs' },
        },
      ],
    },
    { reference: 'all', entity: { level: 'zone', code: 'Z01' } },
  ],
])('another server is asked nothing: %s', async (_label, indicator, request) => {
  const { calls } = served();
  const failure = await failureOf(
    read(pageWith(kpi('total', request)), { indicators: indicatorsOf(indicator) }),
  );
  expect(failure).toEqual({ failure: 'source', block: 'total', code: 'untrusted-server' });
  expect(calls).toEqual([]);
});
test('nor for a zoning', async () => {
  const layers = served();
  const zonings = ZONINGS.map((one) => ({
    ...one,
    source: { ...one.source, layerUrl: one.source.layerUrl.replace('portal.example', 'other.example') },
  }));
  const definition = pageWith(chart('map', undefined, 'schematic-map'));
  expect(await failureOf(read(definition, { settings: { ...settings, zonings } }))).toMatchObject({
    ...{ failure: 'source', block: 'map' },
  });
  expect(layers.calls.filter(({ url }) => !url.startsWith(SERVER))).toEqual([]);
});
test('a cancellation during the queries stops everything, and nothing more is asked', async () => {
  const layers = layersOf();
  const stop = new AbortController();
  let asked = 0;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked++;
    if (!url.endsWith('/query')) return layers.fetch(url, init);
    // Never answers, whatever its signal says.
    setTimeout(() => stop.abort(new Error('cancelled')), 20);
    return new Promise(() => {});
  });
  const start = performance.now();
  await expect(read(sixBlocks(), { signal: stop.signal })).rejects.toThrow('cancelled');
  expect(performance.now() - start).toBeLessThan(1000);
  expect(asked).toBe(2);
});
test('no partial page: one more indicator, a reference or contours that fail stop it', async () => {
  const layers = layersOf();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    /Zones/.test(url)
      ? Response.json({ error: { code: 403, message: 'secret', details: [] } })
      : layers.fetch(url, init),
  );
  expect(await failureOf(read(pageWith(kpi('a'), chart('map', undefined, 'schematic-map'))))).toMatchObject({
    ...{ failure: 'source', block: 'map' },
  });
  served();
  const many = pageWith(table('t', { with: ['gone@4'], groupBy: { kind: 'time', unit: 'month' } }));
  expect(await failureOf(read(many))).toEqual({
    ...{ failure: 'source', block: 't', code: 'unknown-indicator' },
  });
});
test('the name of the entity, its reference and the contours of its zones', async () => {
  served();
  const page = pageWith(kpi('total', { reference: 'sector' }), chart('map', undefined, 'locator-map'));
  page.parameters.entity = { level: 'zone', code: 'Z03' };
  const { results, entityName } = await read(page);
  expect(entityName).toBe('Ochre');
  expect(results[0]).toMatchObject({ result: { total: 40 }, reference: { name: 'Son secteur', total: 48 } });
  expect(results[1]?.shapes?.zones.length).toBeGreaterThan(0);
  page.parameters.entity.code = 'Z99';
  expect(await failureOf(read(page))).toMatchObject({ failure: 'source', code: 'unknown-entity' });
});
test('20,000 rows fit in the memory of the service and hold it 50 ms at most; 25,000 are refused', async () => {
  const script = resolve(import.meta.dirname, '../testing/heavy-figures.ts');
  const { stdout } = await promisify(execFile)(process.execPath, [script]);
  const { megabytes, milliseconds, refused, read } = JSON.parse(stdout);
  expect(refused).toEqual({ failure: 'too-many-rows', block: 'heavy' });
  expect(read).toBe(20_000);
  expect(megabytes).toBeLessThan(300);
  expect(milliseconds).toBeLessThan(50);
}, 60_000);
