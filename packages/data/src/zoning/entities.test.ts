import { type DataRequest, neutralRequest, newDefinition, sourcesOf, type Zoning } from '@mapstudio/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DataError, DataScope } from '../planner/plan.ts';
import { createDataClient } from '../runtime/client.ts';
import type { LayerRow } from '../testing/layer.ts';
import {
  LOCATED,
  layerAnswer,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  ZONE_ROWS,
  ZONES,
} from '../testing/zonings.ts';
import { entitiesOf } from './entities.ts';

type Call = { url: string; init: RequestInit; params: Record<string, string> };
let calls: Call[];
type Options = Parameters<typeof layerAnswer>[3];
function serve(
  rows: readonly LayerRow[],
  options: Options = {},
  change: (body: Record<string, unknown>, call: Call) => unknown = (body) => body,
) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const call = { url, init, params: Object.fromEntries(new URLSearchParams(String(init.body))) };
    calls.push(call);
    const body = await change(layerAnswer(rows, call.params, url.endsWith('/query'), options), call);
    return body instanceof Response ? body : Response.json(body);
  });
}
beforeEach(() => {
  calls = [];
});
afterEach(() => {
  for (const { init } of calls) expect(init.method).toBe('POST');
  vi.unstubAllGlobals();
});
const never = new AbortController().signal;
const client = () =>
  createDataClient({
    thresholds: () => [],
    tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
    trustedUrls: [],
    now: () => 0,
    zonings: [ZONES],
  });
const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => error.message,
  );
const read = (zoning: Zoning = ZONES, signal = never) => client().entities(zoning, signal);
const queries = () => calls.filter(({ url }) => url.endsWith('/query')).map(({ params }) => params);

test('the entities, by name in French; without a name, by code', async () => {
  serve(ZONE_ROWS);
  const found = await read();
  expect(found.map(({ name }) => name)).toEqual([
    'Amber',
    'Cobalt',
    'Émeraude',
    'Indigo',
    'Ochre',
    'Slate',
    'Z07',
  ]);
  expect(found[2]).toEqual({
    code: 'Z02',
    name: 'Émeraude',
    parent: 'S1',
    denominators: { residents: 3000 },
  });
  for (const params of queries()) expect(params).toMatchObject({ where: '1=1', returnGeometry: 'false' });
  expect(queries().at(-1)?.outFields).toBe('OBJECTID,code,name,sector_code,residents');
});
test('three pages give one list, in the same order whatever that of the layer', async () => {
  serve(ZONE_ROWS);
  const once = await read();
  calls = [];
  serve(ZONE_ROWS.toReversed(), { maxRecordCount: 3 });
  expect(await read()).toEqual(once);
  expect(queries().map(({ resultOffset }) => resultOffset)).toEqual([undefined, undefined, '3', '6']);
});
test('numbers are codes too, and numbers written as texts are denominators', async () => {
  const rows = [
    { OBJECTID: 1, code: 12, name: '  ', sector_code: 3, residents: '2040' },
    { OBJECTID: 2, code: 7, name: 5, sector_code: null, residents: null },
  ];
  serve(rows);
  expect(await read()).toEqual([
    { code: '12', name: '12', parent: '3', denominators: { residents: 2040 } },
    { code: '7', name: '5', parent: null, denominators: { residents: null } },
  ]);
  serve(rows.map(({ OBJECTID, code, name }) => ({ OBJECTID, code, name })));
  expect(await read({ ...ZONES, parent: null, denominators: [] })).toMatchObject([
    { parent: null, denominators: {} },
    {},
  ]);
});
test.each<[string, LayerRow[]]>([
  ['given twice', [{ code: 'Z01' }, { code: 'Z01' }]],
  ['given twice, as a text and as a number', [{ code: '1' }, { code: 1 }]],
  ['given twice, but for spaces', [{ code: 'Z01' }, { code: 'Z01 ' }]],
  ['one of ours', [{ code: '__others__' }]],
  ['one of ours', [{ code: '__none__' }]],
])('a code %s is refused', async (_, rows) => {
  serve(rows.map((row, i) => ({ OBJECTID: i + 1, name: 'x', sector_code: 'S1', residents: 1, ...row })));
  expect(await errorOf(read())).toBe('unexpected');
});
test.each([null, '', '  '])(
  'a row without a code (%j) is set aside, and the others are read',
  async (code) => {
    const more = [1, 2].map((i) => ({ OBJECTID: 100 + i, code, name: 'x', sector_code: 'S1', residents: 5 }));
    serve([...ZONE_ROWS, ...more]);
    const found = await read();
    expect(found.filter((row) => row.code)).toHaveLength(ZONE_ROWS.length);
    expect(found.filter((row) => !row.code)).toEqual(
      Array(2).fill({ code: '', name: 'x', parent: 'S1', denominators: { residents: 5 } }),
    );
  },
);
test('a denominator that is not a number is refused', async () => {
  serve(ZONE_ROWS.map((row) => ({ ...row, residents: 'many' })));
  expect(await errorOf(read())).toBe('unexpected');
});
test('a field that the layer does not have is refused before any query', async () => {
  serve(ZONE_ROWS);
  expect(await errorOf(read({ ...ZONES, nameField: 'gone' }))).toBe('refused: unknown-field');
  expect(queries()).toEqual([]);
});
test('more than 40,000 entities are refused after the count', async () => {
  for (const [count, expected] of [
    [40_001, 'refused: too-many-entities'],
    [40_000, 'changed'],
  ] as const) {
    calls = [];
    serve(ZONE_ROWS, {}, (body, { params }) => (params.returnCountOnly ? { count } : body));
    expect(await errorOf(read())).toBe(expected);
  }
  serve(ZONE_ROWS, {}, (body, { params }) => (params.returnCountOnly ? { count: 40_001 } : body));
  calls = [];
  await errorOf(read());
  expect(queries()).toHaveLength(1);
});
test('a list that is denied is not taken for the data', async () => {
  serve(ZONE_ROWS, {}, () => ({ error: { code: 403 } }));
  expect(await errorOf(read())).toBe('denied: entities-denied');
});
test('the table is read once for the session, and again after a failure', async () => {
  serve(ZONE_ROWS, {}, () => ({ error: { code: 500 } }));
  const session = client();
  expect(await errorOf(session.entities(ZONES, never))).toBe('query');
  serve(ZONE_ROWS);
  calls = [];
  const [one, two] = await Promise.all([session.entities(ZONES, never), session.entities(ZONES, never)]);
  expect(two).toBe(one);
  expect(await session.entities(structuredClone(ZONES), never)).toBe(one);
  expect(calls).toHaveLength(3);
});
test('a cancelled reading ends at once; its requests stop with the last one who waits', async () => {
  let started = () => {};
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const signals: AbortSignal[] = [];
  let answer = () => {};
  serve(ZONE_ROWS, {}, (body, { url, init }) => {
    if (!url.endsWith('/query')) return body;
    signals.push(init.signal as AbortSignal);
    started();
    return new Promise((resolve) => {
      answer = () => resolve(body);
    });
  });
  const session = client();
  const [first, second] = [new AbortController(), new AbortController()];
  const both = [first, second].map(({ signal }) => errorOf(session.entities(ZONES, signal)));
  await waiting;
  first.abort();
  expect(await both[0]).toBe('aborted');
  expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
  second.abort();
  expect(await both[1]).toBe('aborted');
  expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
  answer();
  calls = [];
  expect(await errorOf(session.entities(ZONES, first.signal))).toBe('aborted');
  expect(calls).toEqual([]);
  serve(ZONE_ROWS);
  expect(await session.entities(ZONES, never)).toHaveLength(7);
});

describe('beyond 2,000 entities, in the Worker', () => {
  const made: { terminated: boolean }[] = [];
  /** The real code of the Worker, in this page. */
  class LocalWorker {
    terminated = false;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor() {
      made.push(this);
      vi.stubGlobal('postMessage', (data: unknown) =>
        queueMicrotask(() => this.onmessage?.({ data: structuredClone(data) })),
      );
    }
    postMessage(data: unknown) {
      (globalThis as unknown as { onmessage: (event: object) => void }).onmessage({
        data: structuredClone(data),
      });
    }
    terminate() {
      this.terminated = true;
    }
  }
  beforeEach(async () => {
    made.length = 0;
    vi.resetModules();
    vi.stubGlobal('onmessage', null);
    await import('../runtime/compute.worker.ts');
    vi.stubGlobal('Worker', LocalWorker);
  });
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      OBJECTID: i + 1,
      code: `C${i}`,
      name: `Zone ${(i * 7919) % count}`,
      sector_code: 'S1',
      residents: i,
    }));
  test('the same list, in several slices', async () => {
    serve(many(2000), { maxRecordCount: 5000 });
    expect(await read()).toHaveLength(2000);
    expect(made).toEqual([]);
    const rows = many(12_000);
    serve(rows, { maxRecordCount: 5000 });
    expect(await read()).toEqual(
      entitiesOf(
        ZONES,
        rows.map(({ OBJECTID: _, ...row }) => row),
      ),
    );
    expect(made).toMatchObject([{ terminated: true }]);
    // As in the service, which has none.
    vi.stubGlobal('Worker', undefined);
    expect(await read()).toHaveLength(12_000);
    expect(made).toHaveLength(1);
  });
  test('a code given twice is refused there too', async () => {
    serve([...many(2500), { ...many(1)[0], OBJECTID: 9999 } as LayerRow], { maxRecordCount: 5000 });
    expect(await errorOf(read())).toBe('unexpected');
    expect(made).toMatchObject([{ terminated: true }]);
  });
});

test('a request that asks for a denominator is normalised, or refused before any query', async () => {
  const repairs = repairsIn([
    ['Z04', 51],
    ['Z05', 49],
    ['Z01', 4],
    [null, 2],
  ]);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const call = { url, init, params: Object.fromEntries(new URLSearchParams(String(init.body))) };
    calls.push(call);
    const rows = url.startsWith(ZONES.source.layerUrl) ? ZONE_ROWS : repairs;
    return Response.json(layerAnswer(rows, call.params, url.endsWith('/query')));
  });
  const scope: DataScope = {
    period: { kind: 'year', year: 2024 },
    entity: null,
    today: '2026-01-15',
    timeZone: 'UTC',
  };
  const request: DataRequest = {
    ...neutralRequest(),
    indicator: 'repairs@1',
    groupBy: { kind: 'dimension', dimension: 'zone', limit: 9 },
    compare: 'none',
    normaliseBy: 'residents',
  };
  const session = client();
  const pointsOf = async (more: Partial<DataRequest>, threshold: number | null = null) => {
    const indicator = { ...LOCATED, disclosureThreshold: threshold };
    const result = await session.run(indicator, { ...request, ...more }, scope, never);
    return [result.total, ...result.points.map(({ key, value }) => [key, value])];
  };
  expect(await pointsOf({})).toEqual([
    (106 * 1000) / 12_500,
    ['Z04', 25],
    ['Z05', 25],
    ['Z01', 4],
    ['__none__', null],
  ]);
  const others = { groupBy: { kind: 'dimension', dimension: 'zone', limit: 3 } } as const;
  // Two repairs without a zone are among them.
  expect((await pointsOf(others)).at(-1)).toEqual(['__others__', null]);
  // With a threshold, by name: Amber, Cobalt, Émeraude, Indigo, Ochre, Slate, Z07, and the two repairs without any.
  // Nobody knows how many live out of the list, nor whether the two repairs are of a zone without any.
  expect(await pointsOf({}, 5)).toEqual([
    (106 * 1000) / 12_500,
    ['Z04', 25],
    ['Z05', 25],
    ['Z01', null],
    ['Z02', null],
    ['Z03', null],
    ['Z06', null],
  ]);
  const one = { entity: { level: 'zone', code: 'Z04' }, groupBy: { kind: 'none' } } as const;
  expect(await pointsOf(one)).toEqual([25]);
  calls = [];
  const all = session.run(LOCATED, { ...request, groupBy: { kind: 'none' } }, scope, never);
  expect(await errorOf(all)).toBe('refused: not-normalisable');
  expect(calls).toEqual([]);
});

test('every layer that a request reads is a source of the page: its editions open only to who reads them all', async () => {
  const elsewhere = { layerUrl: 'https://portal.example/server/rest/services/Synthetic/All/MapServer/0' };
  const located = {
    ...LOCATED,
    references: LOCATED.references.map((one) => ({ ...one, source: { ...LOCATED.source, ...elsewhere } })),
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const call = { url, init, params: Object.fromEntries(new URLSearchParams(String(init.body))) };
    calls.push(call);
    const tables = { [ZONES.source.layerUrl]: ZONE_ROWS, [SECTORS.source.layerUrl]: SECTOR_ROWS };
    const rows = tables[url.replace('/query', '')] ?? repairsIn([['Z04', 9]]);
    return Response.json(layerAnswer(rows, call.params, url.endsWith('/query')));
  });
  const zonings = [ZONES, SECTORS];
  const by = (dimension: string) => ({ kind: 'dimension' as const, dimension, limit: 9 });
  const inSector = { entity: { level: 'sector', code: 'S2' } };
  const inZone = { entity: { level: 'zone', code: 'Z04' } };
  const read = new Set<string>();
  for (const [threshold, more] of [
    [null, { groupBy: by('zone'), normaliseBy: 'residents' }],
    [null, { groupBy: by('zone'), normaliseBy: 'residents', ...inSector }],
    [null, { ...inZone, normaliseBy: 'residents', reference: 'sector' }],
    [null, { ...inZone, reference: 'all' }],
    [5, { groupBy: by('zone') }],
  ] as const) {
    const request: DataRequest = {
      ...neutralRequest(),
      ...{ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none', ...more },
    };
    const page = newDefinition('page-1');
    const block = { type: 'chart', data: { from: 'catalogue', request } };
    page.pages[0]?.blocks.push(block as unknown as (typeof page.pages)[0]['blocks'][0]);
    const session = createDataClient({
      thresholds: () => [],
      tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
      ...{ trustedUrls: [], now: () => 0, zonings },
    });
    const scope: DataScope = {
      ...{ period: { kind: 'year', year: 2024 }, entity: null, today: '2026-01-15', timeZone: 'UTC' },
    };
    calls = [];
    const indicator = { ...located, disclosureThreshold: threshold };
    await session.run(indicator, request, scope, never);
    if (request.reference) await session.reference(indicator, request, scope, never);
    const asked = new Set(calls.map(({ url }) => url.replace('/query', '')));
    const sources = sourcesOf(page, [indicator], zonings);
    for (const url of asked) expect(sources, JSON.stringify(more)).toContain(url);
    for (const url of asked) read.add(url);
  }
  expect(read.size).toBe(4);
});
