import { type DataRequest, type Indicator, MAX_ZONES, neutralRequest } from '@mapstudio/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DataError, DataScope } from '../planner/plan.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import { answerQuery, type LayerRow } from '../testing/layer.ts';
import { replayFetch } from '../testing/recording.ts';
import { RECORDINGS } from '../testing/synthetic.ts';
import { createDataClient, type DataClientDeps, queryKey } from './client.ts';
import { type ComputeInput, compute, type Table } from './compute.ts';
import type { WorkerMessage } from './compute.worker.ts';

type Json = Record<string, unknown>;
type Call = { url: string; init: RequestInit; params: Record<string, string> };
type Answer = (call: Call, index: number) => unknown;

const TOKEN = 'secret-token-1';
const NOW = Date.UTC(2026, 0, 15, 10);
const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'Europe/Berlin',
};
const alone: DataRequest = {
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'none' },
  compare: 'none',
};
const byZone: DataRequest = { ...alone, groupBy: { kind: 'dimension', dimension: 'zone', limit: 10 } };
const byMonth: DataRequest = { ...alone, groupBy: { kind: 'time', unit: 'month' } };
const never = new AbortController().signal;

const replay = replayFetch(RECORDINGS);
const description: Json = await (
  await replay(REPAIRS.source.layerUrl, { method: 'POST', body: new URLSearchParams({ f: 'json' }) })
).json();
const describedAs = (changes: Json, advanced: Json = {}): Json => ({
  ...description,
  ...changes,
  advancedQueryCapabilities: { ...(description.advancedQueryCapabilities as Json), ...advanced },
});
// Without statistics everything is computed from the rows.
const ROWS_ONLY = describedAs({}, { supportsStatistics: false });
const EDITED = describedAs({ editingInfo: { lastEditDate: Date.UTC(2025, 0, 2, 9, 30) } });

let calls: Call[];
/** Replaces fetch. An answer that is not a Response is sent as JSON. */
function serve(answer: Answer) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call = {
      url: String(url),
      init,
      params: Object.fromEntries(new URLSearchParams(String(init.body))),
    };
    calls.push(call);
    const body = await answer(call, calls.length - 1);
    return body instanceof Response ? body : Response.json(body);
  });
}
const isQuery = ({ url }: Call) => url.endsWith('/query');
const queriesSent = () => calls.filter(isQuery).map(({ params }) => params);
const make = (count: number): LayerRow[] =>
  Array.from({ length: count }, (_, rank) => ({
    OBJECTID: rank + 1,
    zone_code: `Z${rank % 3}`,
    zone_name: `Zone ${rank % 3}`,
    outcome: 'fixed',
    parts: 1,
    wait_min: rank % 7,
    repaired_on: Date.UTC(2024, 5, 1),
  }));
/** A layer that holds these rows, `maxRecordCount` at a time. */
const layerOf =
  (
    rows: LayerRow[],
    described: Json = description,
    change: (body: Json, call: Call) => unknown = (body) => body,
  ): Answer =>
  (call) =>
    isQuery(call)
      ? change(answerQuery(rows, call.params, { maxRecordCount: described.maxRecordCount as number }), call)
      : described;
/** Counts, then gives these pages whatever is asked. */
const paged = (count: unknown, pages: Json[], described: Json = ROWS_ONLY): Answer => {
  let next = 0;
  return (call) => {
    if (!isQuery(call)) return described;
    return call.params.returnCountOnly ? { count } : pages[Math.min(next++, pages.length - 1)];
  };
};
const rowsPage = (ids: number[], more = false): Json => ({
  features: ids.map((OBJECTID) => ({ attributes: { OBJECTID } })),
  ...(more ? { exceededTransferLimit: true } : {}),
});

const setup = (changes: Partial<DataClientDeps> = {}) =>
  createDataClient({
    thresholds: () => [],
    tokens: {
      freshToken: async () => ({ token: TOKEN }),
      refresh: async () => ({ token: 'secret-token-2' }),
    },
    trustedUrls: ['https://portal.example/server'],
    now: () => NOW,
    ...changes,
  });
const run = (indicator: Indicator, request = alone, signal = never, client = setup()) =>
  client.run(indicator, request, scope, signal);
const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => error.message,
  );
const settle = () => new Promise((resolve) => setImmediate(resolve));
const logs = ['log', 'info', 'warn', 'error', 'debug'] as const;

beforeEach(() => {
  calls = [];
  for (const name of logs) vi.spyOn(console, name).mockImplementation(() => {});
});
afterEach(() => {
  for (const name of logs) expect(console[name]).not.toHaveBeenCalled();
  for (const { url, init } of calls) {
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
    expect(url).not.toMatch(/secret|\?/);
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('the days of a layer with a time zone of Windows wait for its table, and are asked for again without it', async () => {
  const described = describedAs({ dateFieldsTimeReference: { timeZone: 'W. Europe Standard Time' } });
  serve(layerOf(make(3), described));
  const client = setup();
  vi.doMock('../planner/windows-zones.json', () => {
    throw new Error('not loaded');
  });
  expect(await errorOf(run(REPAIRS, alone, never, client))).toBe('unreachable');
  expect(queriesSent()).toEqual([]);
  vi.doUnmock('../planner/windows-zones.json');
  expect((await run(REPAIRS, alone, never, client)).total).toBe(3);
});

describe('on the recordings', () => {
  beforeEach(() => serve(({ url, init }) => replay(url, init)));
  const pointsOf = async (indicator: Indicator, request: DataRequest) =>
    Object.fromEntries((await run(indicator, request)).points.map(({ key, value }) => [key, value]));
  const close = (value: number) => expect.closeTo(value, 9);

  test('totals', async () => {
    expect(await run(REPAIRS)).toMatchObject({
      total: 240,
      period: { from: '2024-01-01', to: '2024-12-31' },
      source: { updatedAt: null, queriedAt: '2026-01-15T10:00:00.000Z' },
    });
    expect((await run(PARTS)).total).toBe(291);
    expect((await run(WAIT_TIME)).total).toBeCloseTo(2667 / 220, 9);
    expect((await run(FAILURE_RATE)).total).toBeCloseTo((16 / 240) * 100, 9);
    expect((await run(WAIT_P90)).total).toBeCloseTo(19.775, 9);
  });
  test('by month and by zone', async () => {
    const months = await run(REPAIRS, byMonth);
    expect(months.points.map(({ value }) => value)).toEqual([26, 22, 14, 13, 14, 22, 19, 32, 18, 21, 20, 19]);
    expect(await pointsOf(REPAIRS, byZone)).toEqual({
      Z04: 51,
      Z02: 45,
      Z05: 37,
      Z06: 37,
      Z03: 35,
      Z01: 29,
      __none__: 6,
    });
    expect(await pointsOf(FAILURE_RATE, byZone)).toMatchObject({ Z05: 0, Z06: close((5 / 37) * 100) });
  });
  test('three pages give the 240 rows', async () => {
    // The recorded layer has percentiles: only its description changes here.
    const described = describedAs({}, { supportsPercentileStatistics: false });
    serve((call) => (isQuery(call) ? replay(call.url, call.init) : described));
    expect((await run(WAIT_P90)).total).toBeCloseTo(19.775, 9);
    expect(queriesSent().map(({ returnCountOnly, resultOffset }) => [returnCountOnly, resultOffset])).toEqual(
      [
        ['true', undefined],
        [undefined, undefined],
        [undefined, '100'],
        [undefined, '200'],
      ],
    );
  });
});

describe('fingerprint', () => {
  test('it is the last edit, and nothing is counted', async () => {
    serve(() => EDITED);
    const client = setup();
    const first = await client.fingerprint(REPAIRS, never);
    expect(await client.fingerprint(REPAIRS, never)).toBe(first);
    expect(queriesSent()).toEqual([]);
    serve(() => describedAs({ editingInfo: { lastEditDate: Date.UTC(2025, 0, 2, 9, 31) } }));
    expect(await client.fingerprint(REPAIRS, never)).not.toBe(first);
  });
  test('otherwise the number of rows and the latest date', async () => {
    const rows = make(5);
    const client = setup();
    const read = (some: LayerRow[]) => {
      serve(layerOf(some));
      return client.fingerprint(REPAIRS, never);
    };
    const first = await read(rows);
    expect(await read(rows)).toBe(first);
    expect(queriesSent()).toHaveLength(2);
    expect(await read(make(6))).not.toBe(first);
    expect(await read(rows.map((row) => ({ ...row, repaired_on: Date.UTC(2024, 5, 2) })))).not.toBe(first);
    expect(await read([])).not.toBe(first);
  });
  test.each([
    ['no date', { ...REPAIRS, date: null }, description],
    [
      'a date that the layer does not have',
      { ...REPAIRS, date: { field: 'gone', precision: 'day', finest: 'day' } },
      description,
    ],
    ['no statistics', REPAIRS, ROWS_ONLY],
  ] as [string, Indicator, Json][])(
    'otherwise the number of rows alone: %s',
    async (_, indicator, described) => {
      serve(layerOf(make(5), described));
      const client = setup();
      const first = await client.fingerprint(indicator, never);
      expect(queriesSent()).toEqual([expect.objectContaining({ where: '1=1', returnCountOnly: 'true' })]);
      serve(layerOf(make(6), described));
      expect(await client.fingerprint(indicator, never)).not.toBe(first);
    },
  );
  test('it reads the layer again, and what it learnt serves the next queries', async () => {
    const client = setup();
    serve(layerOf(make(5)));
    expect((await run(REPAIRS, alone, never, client)).source.updatedAt).toBe(null);
    await run(REPAIRS, alone, never, client);
    expect(calls.filter((call) => !isQuery(call))).toHaveLength(1);
    serve(layerOf(make(5), EDITED));
    await client.fingerprint(REPAIRS, never);
    expect((await run(REPAIRS, alone, never, client)).source.updatedAt).toBe('2025-01-02T09:30:00.000Z');
    expect(calls.filter((call) => !isQuery(call))).toHaveLength(2);
  });
  test('simultaneous requests read the layer once; one that leaves does not stop the other', async () => {
    serve(layerOf(make(5)));
    const client = setup();
    const leaving = new AbortController();
    const first = errorOf(run(REPAIRS, alone, leaving.signal, client));
    const others = [run(REPAIRS, alone, never, client), run(PARTS, alone, never, client)];
    leaving.abort();
    expect(await first).toBe('aborted');
    expect((await Promise.all(others)).map(({ total }) => total)).toEqual([5, 5]);
    expect(calls.filter((call) => !isQuery(call))).toHaveLength(1);
  });
  test('a feature service whose time zone is unknown is told that it is understood', async () => {
    const indicator = {
      ...REPAIRS,
      source: { ...REPAIRS.source, layerUrl: REPAIRS.source.layerUrl.replace('MapServer', 'FeatureServer') },
    };
    serve(layerOf(make(5), describedAs({ datesInUnknownTimezone: true }, { supportsStatistics: false })));
    const client = setup();
    await client.fingerprint(indicator, never);
    await run(indicator, alone, never, client);
    expect(queriesSent()).toHaveLength(3);
    for (const params of queriesSent()) expect(params.timeReferenceUnknownClient).toBe('true');
  });
  test.each([{ count: -1 }, { count: 1.5 }, { count: null }, {}])(
    'a count that is not one is refused: %j',
    async (body) => {
      serve((call) => (isQuery(call) ? body : ROWS_ONLY));
      expect(await errorOf(setup().fingerprint(REPAIRS, never))).toBe('unexpected');
    },
  );
});

test('the key of the cache changes with everything that changes the result', () => {
  const key = (...args: Parameters<typeof queryKey>) => JSON.stringify(queryKey(...args));
  const first = key(REPAIRS, alone, scope, 'a');
  expect(key(structuredClone(REPAIRS), alone, { ...scope }, 'a')).toBe(first);
  const others = [
    key(PARTS, alone, scope, 'a'),
    key({ ...REPAIRS, disclosureThreshold: 10 }, alone, scope, 'a'),
    key(REPAIRS, byZone, scope, 'a'),
    key(REPAIRS, alone, { ...scope, today: '2026-01-16' }, 'a'),
    key(REPAIRS, alone, { ...scope, entity: { level: 'zone', code: 'Z01' } }, 'a'),
    key(REPAIRS, alone, scope, 'b'),
  ];
  expect(new Set([first, ...others]).size).toBe(7);
});
test('the same filter, written in another order, is the same question', () => {
  const filtered = (values: string[]): DataRequest => ({
    ...alone,
    filter: {
      match: 'all',
      groups: [{ match: 'all', conditions: [{ op: 'in', dimension: 'outcome', values }] }],
    },
  });
  const key = (request: DataRequest) => JSON.stringify(queryKey(REPAIRS, request, scope, 'a'));
  expect(key(filtered(['a', 'b']))).toBe(key(filtered(['b', 'a'])));
  expect(key(filtered(['a']))).not.toBe(key(alone));
});
test.each([
  [8.7e15, null],
  [-1, null],
  [Date.UTC(10_000, 0, 1), null],
  ['2025-01-02', null],
  [Date.UTC(2025, 0, 2), '2025-01-02T00:00:00.000Z'],
])('a last edit of %s is shown as %s', async (lastEditDate, shown) => {
  serve(layerOf(make(1), describedAs({ editingInfo: { lastEditDate } })));
  expect((await run(REPAIRS)).source.updatedAt).toBe(shown);
});
test('the source is dated by its data, not by a change to the layer', async () => {
  const editingInfo = { lastEditDate: Date.UTC(2025, 6, 15), dataLastEditDate: Date.UTC(2023, 8, 18) };
  serve(layerOf(make(1), describedAs({ editingInfo })));
  expect((await run(REPAIRS)).source.updatedAt).toBe('2023-09-18T00:00:00.000Z');
});
test('a refusal of the planner is an error, and nothing is queried', async () => {
  serve(() => description);
  const request: DataRequest = { ...alone, groupBy: { kind: 'dimension', dimension: 'gone', limit: 3 } };
  expect(await errorOf(run(REPAIRS, request))).toBe('refused: unknown-dimension');
  expect(queriesSent()).toEqual([]);
});

describe('rows and pages', () => {
  test('too many rows: refused after the count, without reading any', async () => {
    serve(paged(100_001, [rowsPage([1])]));
    expect(await errorOf(run(REPAIRS))).toBe('refused: too-many-rows');
    expect(queriesSent()).toHaveLength(1);
  });
  test('the limit is for all the queries of a request together', async () => {
    serve(paged(60_000, [rowsPage([1])]));
    expect(await errorOf(run(FAILURE_RATE))).toBe('refused: too-many-rows');
    expect(queriesSent().map(({ returnCountOnly }) => returnCountOnly)).toEqual(['true', 'true']);
  });
  test('only the columns to compute reach the computation', async () => {
    const seen: ComputeInput[] = [];
    const spy = async (input: ComputeInput) => {
      seen.push(input);
      return compute(input);
    };
    serve(layerOf(make(3), ROWS_ONLY, (body) => body));
    await run(WAIT_TIME, byZone, never, setup({ compute: spy }));
    expect(Object.keys(seen[0]?.tables[0]?.[0] ?? {}).sort()).toEqual(['wait_min', 'zone_code', 'zone_name']);
    expect(JSON.stringify(seen)).not.toContain('secret');
  });
  test('the flag of a cut answer is also read in `properties`', async () => {
    const cut = { ...rowsPage([1, 2]), properties: { exceededTransferLimit: true } };
    serve(paged(3, [cut, rowsPage([3])]));
    expect((await run(REPAIRS)).total).toBe(3);
    expect(queriesSent().at(-1)?.resultOffset).toBe('2');
  });
  test.each<[string, Json, DataRequest, string]>([
    [
      'rows',
      describedAs({}, { supportsStatistics: false, supportsPagination: false }),
      alone,
      'refused: no-pagination',
    ],
    // `supportsPagination` says nothing about groups.
    ['groups', description, byZone, 'refused: no-pagination'],
    [
      'groups, announced',
      describedAs({}, { supportsPaginationOnAggregatedQueries: true }),
      byZone,
      'no error',
    ],
  ])('a cut answer is never a result: %s', async (_, described, request, expected) => {
    serve(layerOf(make(5), { ...described, maxRecordCount: 2 }));
    expect(await errorOf(run(REPAIRS, request))).toBe(expected);
  });
  test.each<[string, unknown, Json[]]>([
    ['an empty page that says there are more', 3, [rowsPage([1], true), rowsPage([], true)]],
    ['a row without its number', 1, [{ features: [{ attributes: {} }] }]],
    ['a number that is not one', 1, [{ features: [{ attributes: { OBJECTID: null } }] }]],
    ['no list', 1, [{}]],
    ['a list of something else', 1, [{ features: [null] }]],
    ['no attributes', 1, [{ features: [{}] }]],
  ])('%s', async (_, count, pages) => {
    serve(paged(count, pages));
    expect(await errorOf(run(REPAIRS))).toBe('unexpected');
    expect(calls.length).toBeLessThan(6);
  });
  test.each<[string, Json]>([
    ['a missing column', { zone_code: 'Z1', zone_name: 'Z1' }],
    ['a nested value', { zone_code: 'Z1', zone_name: { secret: 1 }, n: 1 }],
    ['a boolean', { zone_code: true, zone_name: 'Z1', n: 1 }],
  ])('groups with %s', async (_, attributes) => {
    serve((call) => (isQuery(call) ? { features: [{ attributes }] } : description));
    expect(await errorOf(run(REPAIRS, byZone))).toBe('unexpected');
  });
  test('more groups than can be held', async () => {
    const features = Array.from({ length: 100_001 }, (_, code) => ({
      attributes: { zone_code: code, zone_name: null, n: 1 },
    }));
    serve((call) => (isQuery(call) ? { features } : description));
    expect(await errorOf(run(REPAIRS, byZone))).toBe('refused: too-many-rows');
  });
  test('100,001 rows for two groupings: refused after the count, and no value comes out', async () => {
    const splitBy = { kind: 'dimension', dimension: 'outcome', limit: 3 } as const;
    serve(paged(100_001, [rowsPage([1])]));
    const failure = run(REPAIRS, { ...byZone, splitBy });
    await expect(failure).rejects.toMatchObject({ code: 'refused', reason: 'too-many-rows' });
    expect(queriesSent()).toHaveLength(1);
  });
  test('two groupings, page by page', async () => {
    const splitBy = { kind: 'time', unit: 'quarter' } as const;
    const described = describedAs({ maxRecordCount: 2 }, { supportsPaginationOnAggregatedQueries: true });
    serve(layerOf(make(30), described));
    const request = { ...byZone, splitBy, period: { kind: 'between', from: '2024-04-01', to: '2024-09-30' } };
    const instants: Indicator = {
      ...REPAIRS,
      date: { field: 'repaired_on', precision: 'instant', finest: 'day' },
    };
    const { points, series } = await run(instants, request as DataRequest);
    expect(points.map(({ value }) => value)).toEqual([10, 10, 10]);
    expect(series?.map((one) => one.points.map(({ value }) => value))).toEqual([
      [10, 10, 10],
      [0, 0, 0],
    ]);
  });
  describe('every zone of a map, 300 at a time', () => {
    const rows = make(800).map((row, i) => ({ ...row, zone_code: `C${i}`, zone_name: `Zone ${i}` }));
    const everyZone = { ...byZone, groupBy: { ...byZone.groupBy, limit: MAX_ZONES + 1 } } as DataRequest;
    const paging = { supportsPaginationOnAggregatedQueries: true };
    test('all the pages are read', async () => {
      serve(layerOf(rows, describedAs({ maxRecordCount: 300 }, paging)));
      const { points, total } = await run(REPAIRS, everyZone);
      expect([new Set(points.map(({ key }) => key)).size, points.length, total]).toEqual([800, 800, 800]);
      expect(queriesSent().map(({ resultOffset }) => resultOffset)).toEqual([
        undefined,
        '300',
        '600',
        undefined,
      ]);
    });
    test('a layer that cannot give the next page is refused, whether it says that it cut or not', async () => {
      serve(
        layerOf(rows, describedAs({ maxRecordCount: 300 }, { supportsPaginationOnAggregatedQueries: false })),
      );
      expect(await errorOf(run(REPAIRS, everyZone))).toBe('refused: no-pagination');
      const silent = (body: Json) => ({ ...body, exceededTransferLimit: false });
      serve(layerOf(rows, describedAs({ maxRecordCount: 300 }, paging), silent));
      expect(await errorOf(run(REPAIRS, everyZone))).toBe('changed');
    });
  });
  test('groups that never end', async () => {
    let next = 0;
    const described = describedAs({}, { supportsPaginationOnAggregatedQueries: true });
    serve((call) => {
      if (!isQuery(call)) return described;
      const attributes = { zone_code: `${next++}`, zone_name: null, n: 1 };
      return { features: [{ attributes }], exceededTransferLimit: true };
    });
    expect(await errorOf(run(REPAIRS, byZone))).toBe('refused: too-many-rows');
    expect(calls.length).toBeLessThan(1100);
  });
});

describe('a layer that changes while it is read', () => {
  const PAGED = describedAs({ maxRecordCount: 2 }, { supportsPaginationOnAggregatedQueries: true });
  const groupsPage = (groups: [string, number][], more = false): Json => ({
    features: groups.map(([zone_code, n]) => ({ attributes: { zone_code, zone_name: null, n } })),
    ...(more ? { exceededTransferLimit: true } : {}),
  });
  const firstRows = () => queriesSent().filter((sent) => !sent.returnCountOnly && !sent.resultOffset);

  test.each<[string, number, Json[]]>([
    ['a row given twice', 3, [rowsPage([1, 2], true), rowsPage([2])]],
    ['the same page for ever', 300, [rowsPage([1, 2], true)]],
    ['fewer rows than counted', 3, [rowsPage([1, 2])]],
    ['more rows than counted', 1, [rowsPage([1, 2])]],
    ['more pages than counted rows', 1, [rowsPage([1], true), rowsPage([2], true), rowsPage([3], true)]],
  ])('%s: read again once, then an error', async (_, count, pages) => {
    let answer = paged(count, pages);
    serve((call, index) => {
      // Each reading starts with the description.
      if (!isQuery(call)) answer = paged(count, pages);
      return answer(call, index);
    });
    expect(await errorOf(run(REPAIRS))).toBe('changed');
    expect(firstRows()).toHaveLength(2);
    expect(calls.length).toBeLessThan(12);
  });
  test.each<[string, number, Json[]]>([
    [
      'cut, without saying so',
      9,
      [
        groupsPage([
          ['A', 4],
          ['B', 3],
        ]),
      ],
    ],
    [
      'one group lost between two pages',
      9,
      [
        groupsPage(
          [
            ['A', 4],
            ['B', 3],
          ],
          true,
        ),
        groupsPage([['D', 1]]),
      ],
    ],
    [
      'one group given twice in place of another',
      9,
      [
        groupsPage(
          [
            ['A', 4],
            ['B', 3],
          ],
          true,
        ),
        groupsPage([['B', 2]]),
      ],
    ],
  ])('groups %s', async (_, count, pages) => {
    let answer = paged(count, pages, PAGED);
    serve((call, index) => {
      if (!isQuery(call)) answer = paged(count, pages, PAGED);
      return answer(call, index);
    });
    expect(await errorOf(run(REPAIRS, byZone))).toBe('changed');
    expect(firstRows()).toHaveLength(2);
  });
  test('the groups are compared with the number of rows of the same condition', async () => {
    serve(layerOf(make(7), PAGED));
    expect((await run(REPAIRS, byZone)).total).toBe(7);
    const counted = queriesSent().filter((sent) => sent.returnCountOnly);
    expect(counted).toHaveLength(1);
    expect(counted[0]?.where).toBe(queriesSent()[0]?.where);
    expect(counted[0]).not.toHaveProperty('outStatistics');
    expect(counted[0]).not.toHaveProperty('groupByFieldsForStatistics');
    expect(counted[0]).not.toHaveProperty('orderByFields');
  });
  test('a list that does not fill its page costs nothing more', async () => {
    serve(layerOf(make(7), { ...PAGED, maxRecordCount: 4 }));
    expect((await run(REPAIRS, byZone)).total).toBe(7);
    expect(queriesSent()).toHaveLength(1);
  });
  test('a slice of days that fills its page is whole', async () => {
    const rows = make(366).map((row, day) => ({ ...row, repaired_on: Date.UTC(2024, 0, 1 + day) }));
    serve(layerOf(rows, describedAs({ maxRecordCount: 366 })));
    expect((await run(REPAIRS, byMonth)).total).toBe(366);
    expect(queriesSent().map(({ returnCountOnly }) => returnCountOnly)).toEqual([undefined, 'true']);
  });
  test('the second reading starts from the description, and its figures are the only ones', async () => {
    const edited = Date.UTC(2025, 0, 2);
    const after = { ...ROWS_ONLY, editingInfo: { lastEditDate: edited } };
    let described = 0;
    serve((call, index) => {
      if (!isQuery(call)) described++;
      const answer = described < 2 ? paged(3, [rowsPage([1, 2])]) : layerOf(make(5), after);
      return answer(call, index);
    });
    const result = await run(REPAIRS);
    expect(result.total).toBe(5);
    expect(result.source.updatedAt).toBe(new Date(edited).toISOString());
    expect(described).toBe(2);
  });
  test('the other requests of the first reading are stopped before the second', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    let stopped: unknown;
    serve((call, index) => {
      if (isQuery(call) && stopped) return layerOf(make(5), ROWS_ONLY)(call, index);
      if (!isQuery(call)) {
        if (index > 0) stopped = signals.map((signal) => signal?.aborted);
        return ROWS_ONLY;
      }
      if (call.params.returnCountOnly) return { count: 3 };
      signals.push(call.init.signal);
      return signals.length === 1 ? rowsPage([1, 2]) : new Promise(() => {});
    });
    expect((await run(FAILURE_RATE)).total).toBe(0);
    expect(stopped).toEqual([true, true]);
  });
  // The first reading: description, count, page.
  test.each([3, 4, 5])('cancelled at request %i, in the second reading', async (rank) => {
    const controller = new AbortController();
    const answer = paged(3, [rowsPage([1, 2])]);
    serve((call, index) => {
      if (index < rank) return answer(call, index);
      controller.abort();
      return new Promise(() => {});
    });
    expect(await errorOf(run(REPAIRS, alone, controller.signal))).toBe('aborted');
    await settle();
    expect(calls).toHaveLength(rank + 1);
  });
});

describe('failures', () => {
  test('one failure stops the other requests of the same run', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    serve((call) => {
      if (!isQuery(call)) return description;
      signals.push(call.init.signal);
      // The numerator fails while the denominator is on its way.
      return signals.length === 1 ? { error: { code: 400 } } : new Promise(() => {});
    });
    expect(await errorOf(run(FAILURE_RATE))).toBe('query');
    expect(signals.map((signal) => signal?.aborted)).toEqual([expect.any(Boolean), true]);
  });
  test('a token refused during a run is renewed once for all its requests', async () => {
    const refresh = vi.fn(async () => ({ token: 'secret-token-2' }));
    const tokens = { freshToken: async () => ({ token: TOKEN }), refresh };
    const answer = layerOf(make(5));
    serve((call, index) => {
      const late = isQuery(call) && call.params.token === TOKEN;
      return late ? { error: { code: 498 } } : answer(call, index);
    });
    expect(await errorOf(run(FAILURE_RATE, alone, never, setup({ tokens })))).toBe('no error');
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  test('a description that is not one', async () => {
    serve(() => ({ name: 'Repairs' }));
    expect(await errorOf(run(REPAIRS))).toBe('unexpected');
  });
});

describe('describe', () => {
  test('the fields of a layer, whatever the end of its address', async () => {
    serve(() => description);
    const { fields } = await setup().describe(`${REPAIRS.source.layerUrl}/`, never);
    expect(fields.get('repaired_on')).toBe('esriFieldTypeDate');
    expect(calls.map(({ url }) => url)).toEqual([REPAIRS.source.layerUrl]);
  });
  test('a layer that is not one', async () => {
    serve(() => ({ name: 'Repairs' }));
    expect(await errorOf(setup().describe(REPAIRS.source.layerUrl, never))).toBe('unexpected');
  });
});

describe('cancellation', () => {
  /** Cancels when the nth request arrives; it is then never answered. */
  const cancelAt = async (rank: number, start: (signal: AbortSignal) => Promise<unknown>, answer: Answer) => {
    const controller = new AbortController();
    serve((call, index) => {
      if (index < rank) return answer(call, index);
      controller.abort();
      return new Promise(() => {});
    });
    const error = await errorOf(start(controller.signal));
    const sent = calls.length;
    await settle();
    expect(calls).toHaveLength(sent);
    return [error, sent];
  };
  const rowsOnly = layerOf(make(250), ROWS_ONLY);
  test.each([
    ['description', 0],
    ['count', 1],
    ['first page', 2],
    ['second page', 3],
  ])('during the %s: nothing more is sent', async (_, rank) => {
    expect(await cancelAt(rank, (signal) => run(REPAIRS, alone, signal), rowsOnly)).toEqual([
      'aborted',
      rank + 1,
    ]);
  });
  test('during a fingerprint', async () => {
    const start = (signal: AbortSignal) => setup().fingerprint(REPAIRS, signal);
    expect(await cancelAt(1, start, rowsOnly)).toEqual(['aborted', 2]);
  });
  test('during the computation: rejected at once, and its late result is dropped', async () => {
    serve(layerOf(make(3)));
    const controller = new AbortController();
    let finish = () => {};
    const client = setup({
      compute: (input) =>
        new Promise((resolve) => {
          finish = () => resolve(compute(input));
          controller.abort();
        }),
    });
    const error = errorOf(run(REPAIRS, alone, controller.signal, client));
    expect(await error).toBe('aborted');
    finish();
  });
  // The cancellation comes a few steps after the end of the computation, before the caller has the result.
  test.each([0, 1, 2])('late results and late errors are dropped, %i steps later', async (steps) => {
    serve(layerOf(make(3)));
    for (const fails of [false, true]) {
      const controller = new AbortController();
      const client = setup({
        compute: async (input) => {
          let later = Promise.resolve();
          for (let step = 0; step < steps; step++) later = later.then(() => {});
          void later.then(() => controller.abort());
          if (fails) throw new Error('stopped');
          return compute(input);
        },
      });
      expect(await errorOf(run(REPAIRS, alone, controller.signal, client))).toBe('aborted');
    }
  });
  // The session can give a token to a second caller just after the sign-out.
  test('signing out: one signal stops everything, and a late token goes nowhere', async () => {
    serve(() => description);
    const given: ((token: { token: string }) => void)[] = [];
    const tokens = {
      freshToken: () => new Promise<{ token: string }>((resolve) => given.push(resolve)),
      refresh: async () => ({ token: TOKEN }),
    };
    const client = setup({ tokens });
    const session = new AbortController();
    const all = [
      ...Array.from({ length: 6 }, () => client.run(REPAIRS, alone, scope, session.signal)),
      client.fingerprint(PARTS, session.signal),
    ].map(errorOf);
    await settle();
    session.abort();
    expect(await Promise.all(all)).toEqual(Array(7).fill('aborted'));
    for (const give of given) give({ token: TOKEN });
    await settle();
    expect(calls).toEqual([]);
  });
});

describe('where the computation runs', () => {
  class FakeWorker {
    static made: FakeWorker[] = [];
    static act: (worker: FakeWorker, input: ComputeInput) => void = () => {};
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    terminated = 0;
    slices: { table: number; rows: Table }[] = [];
    address: string;
    options: unknown;
    constructor(address: URL, options: unknown) {
      this.address = address.pathname;
      this.options = options;
      FakeWorker.made.push(this);
    }
    /** Puts the slices together, like the real one, and acts once it has them all. */
    postMessage(message: WorkerMessage) {
      const { table, rows, input } = structuredClone(message) as {
        [K in 'table' | 'rows' | 'input']?: never;
      };
      if (input === undefined) this.slices.push({ table: table ?? -1, rows: rows ?? [] });
      else FakeWorker.act(this, { ...(input as ComputeInput), tables: this.tables() });
    }
    tables(): Table[] {
      const ranks = [...new Set(this.slices.map(({ table }) => table))];
      return ranks.map((rank) => this.slices.flatMap(({ table, rows }) => (table === rank ? rows : [])));
    }
    terminate() {
      this.terminated++;
    }
  }
  const described = { ...ROWS_ONLY, maxRecordCount: 5000 };
  beforeEach(() => {
    FakeWorker.made = [];
    vi.stubGlobal('Worker', FakeWorker);
  });
  test('up to 2,000 rows in the page, beyond in a Worker', async () => {
    FakeWorker.act = (worker, input) => worker.onmessage?.({ data: { result: compute(input) } });
    serve(layerOf(make(2000), described));
    expect((await run(REPAIRS)).total).toBe(2000);
    expect(FakeWorker.made).toEqual([]);
    serve(layerOf(make(2001), described));
    expect((await run(REPAIRS)).total).toBe(2001);
    expect(FakeWorker.made).toMatchObject([{ options: { type: 'module' }, terminated: 1 }]);
    expect(FakeWorker.made[0]?.address).toMatch(/\/compute\.worker\.ts$/);
  });
  test.each<[string, (worker: FakeWorker) => void, string]>([
    [
      'a refusal',
      (worker) => worker.onmessage?.({ data: { code: 'refused', reason: 'others-not-computable' } }),
      'refused: others-not-computable',
    ],
    ['a crash', (worker) => worker.onerror?.(), 'unexpected'],
    ['a message that cannot be read', (worker) => worker.onmessageerror?.(), 'unexpected'],
  ])('%s', async (_, act, expected) => {
    FakeWorker.act = act;
    serve(layerOf(make(2001), described));
    expect(await errorOf(run(REPAIRS))).toBe(expected);
    expect(FakeWorker.made).toMatchObject([{ terminated: 1 }]);
  });
  test('a message that cannot be sent', async () => {
    FakeWorker.act = () => {
      throw new Error('could not be cloned');
    };
    serve(layerOf(make(2001), described));
    expect(await errorOf(run(REPAIRS))).toBe('unexpected');
  });
  test('a Worker that the page may not start', async () => {
    vi.stubGlobal('Worker', function refused() {
      throw new Error('Content Security Policy');
    });
    serve(layerOf(make(2001), described));
    expect(await errorOf(run(REPAIRS))).toBe('unexpected');
  });
  // Copying 100,000 rows at once holds a slow page for 100 ms.
  test('the rows leave in slices, and the page can act between two of them', async () => {
    let turns = 0;
    const between: number[] = [];
    const timer = setInterval(() => turns++, 0);
    vi.spyOn(FakeWorker.prototype, 'postMessage').mockImplementation(function (this: FakeWorker, message) {
      between.push(turns);
      if ('rows' in message) this.slices.push(message);
      else if ('input' in message)
        this.onmessage?.({ data: { result: compute({ ...message.input, tables: this.tables() }) } });
    });
    serve(layerOf(make(50_000), { ...ROWS_ONLY, maxRecordCount: 50_000 }));
    expect((await run(REPAIRS)).total).toBe(50_000);
    clearInterval(timer);
    expect(FakeWorker.made[0]?.slices.map(({ rows }) => rows.length)).toEqual([20_000, 20_000, 10_000]);
    expect(new Set(between).size).toBeGreaterThan(1);
  });
  test('cancelling between two slices sends no more of them', async () => {
    const controller = new AbortController();
    const post = vi.spyOn(FakeWorker.prototype, 'postMessage').mockImplementation(() => controller.abort());
    serve(layerOf(make(50_000), { ...ROWS_ONLY, maxRecordCount: 50_000 }));
    expect(await errorOf(run(REPAIRS, alone, controller.signal))).toBe('aborted');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(post).toHaveBeenCalledTimes(1);
  });
  test('cancelling stops the Worker', async () => {
    const controller = new AbortController();
    FakeWorker.act = () => controller.abort();
    serve(layerOf(make(2001), described));
    expect(await errorOf(run(REPAIRS, alone, controller.signal))).toBe('aborted');
    expect(FakeWorker.made).toMatchObject([{ terminated: 1 }]);
  });
});

describe('what real servers answer', () => {
  const values = (cells: readonly (number | null)[]): LayerRow[] =>
    make(cells.length).map((row, rank) => ({
      ...{ ...row, zone_code: 'Z1', zone_name: 'Slate' },
      wait_min: cells[rank] ?? null,
    }));
  const byZoneSpread: DataRequest = { ...byZone, spread: true };

  // ArcGIS Online: 123.80000000000001, then 123.8.
  test('percentiles that only the rounding puts out of order are read', async () => {
    serve(
      layerOf(values(Array(8).fill(1)), description, (body) => {
        for (const { attributes } of (body.features ?? []) as { attributes: Json }[])
          if ('p05' in attributes) attributes.p05 = 1.0000000000000002;
        return body;
      }),
    );
    const { points } = await run(WAIT_TIME, byZoneSpread);
    expect(points[0]?.spread?.q1).toBeCloseTo(1);
  });

  // ArcGIS Server 10.9.1 announces the percentiles, and fails when a query asks another statistic before them.
  test.each([
    ['a percentile', WAIT_P90, byZone],
    ['the spread of a mean', WAIT_TIME, byZoneSpread],
  ])('%s is computed from the rows when the server fails on its own', async (_, indicator, request) => {
    const rows = make(30);
    const failing = (body: Json, { params }: Call) =>
      params.outStatistics?.includes('PERCENTILE') ? { error: { code: 500, message: 'Error' } } : body;
    serve(layerOf(rows));
    const expected = await run(indicator, request);
    calls = [];
    serve(layerOf(rows, description, failing));
    const client = setup();
    const { points, total } = await run(indicator, request, never, client);
    expect({ points, total }).toEqual({ points: expected.points, total: expected.total });
    // Once is enough to know, even when the layer is described again.
    await client.fingerprint(indicator, never);
    calls = [];
    await run(indicator, request, never, client);
    expect(queriesSent().filter(({ outStatistics }) => outStatistics)).toEqual([]);
  });
  test('a query that fails without a percentile is not sent again', async () => {
    serve(layerOf(make(3), description, () => ({ error: { code: 500 } })));
    expect(await errorOf(run(REPAIRS))).toBe('query');
    expect(queriesSent()).toHaveLength(1);
  });

  // The data of a file, behind a map service: `count` of a field also counts the rows where it is empty.
  describe('a server that counts the empty values', () => {
    const plain = describedAs({}, { supportsPercentileStatistics: undefined });
    const counting = (body: Json, { params }: Call) => {
      if (params.outStatistics)
        for (const { attributes } of body.features as { attributes: Json }[]) attributes.c = attributes.n;
      return body;
    };
    const rowsRead = () => queriesSent().filter(({ outFields }) => outFields);
    test.each<[(number | null)[], number | null]>([
      [[4, null, null, 2], 3],
      [[null, null], null],
      [[4, 2], 3],
    ])('an empty value never enters a mean, and no row is read: %j', async (cells, mean) => {
      serve(layerOf(values(cells), plain, counting));
      const { total, points } = await run(WAIT_TIME, byZone);
      expect([total, points[0]]).toEqual([mean, expect.objectContaining({ value: mean })]);
      expect(rowsRead()).toEqual([]);
    });
    test('an empty value that comes later in the session does not enter either', async () => {
      const client = setup();
      serve(layerOf(values([4, 2]), plain, counting));
      expect((await run(WAIT_TIME, alone, never, client)).total).toBe(3);
      serve(layerOf(values([4, 2, null, null]), plain, counting));
      expect((await run(WAIT_TIME, alone, never, client)).total).toBe(3);
      // Shown once: not asked again.
      calls = [];
      expect((await run(WAIT_TIME, alone, never, client)).total).toBe(3);
      expect(queriesSent()).toHaveLength(2);
    });
    test('a sum keeps the statistics of the server, over many months and many rows', async () => {
      const rows = make(100_001).map((row, rank) => ({ ...row, parts: rank === 0 ? null : 1 }));
      serve(layerOf(rows, plain, counting));
      const period = { kind: 'between', from: '2019-01-01', to: '2024-12-31' } as const;
      const { total } = await setup().run(PARTS, byMonth, { ...scope, period }, never);
      expect(total).toBe(100_000);
      expect(rowsRead()).toEqual([]);
    });
    test('nor when it announces percentiles and fails to give them', async () => {
      const rows = values([4, null, 4, null]).map((row, rank) => ({
        ...row,
        repaired_on: Date.UTC(rank < 2 ? 2024 : 2023, 5, 1),
      }));
      serve(
        layerOf(rows, description, (body, call) =>
          call.params.outStatistics?.includes('PERCENTILE')
            ? { error: { code: 500, message: 'Error' } }
            : counting(body, call),
        ),
      );
      expect(await run(WAIT_TIME, { ...byZoneSpread, compare: 'previous-year' })).toMatchObject({
        ...{ total: 4, previousTotal: 4 },
      });
    });
    test('a row that comes between the two answers has everything read again', async () => {
      let first = true;
      serve(
        layerOf(values([4, null, 2]), plain, (body, call) => {
          const isFilled = call.params.where?.includes('IS NOT NULL');
          const { features } = counting(body, call) as { features: { attributes: Json }[] };
          if (isFilled && first && features[0]) features[0].attributes.n = 9;
          if (isFilled) first = false;
          return body;
        }),
      );
      expect((await run(WAIT_TIME)).total).toBe(3);
      expect(first).toBe(false);
    });
  });

  test('the codes of a field are shown with the names that the layer gives them', async () => {
    const fields = (description.fields as Json[]).map((field) =>
      field.name === 'zone_code'
        ? { ...field, domain: { type: 'codedValue', codedValues: [{ code: 'Z0', name: 'Slate' }, {}] } }
        : field,
    );
    serve(layerOf(make(3), { ...description, fields }));
    const bare = { id: 'zone', name: 'Zone', field: 'zone_code', zoning: null };
    const { points } = await run({ ...REPAIRS, dimensions: [bare] }, byZone);
    expect(points.map(({ key, label }) => [key, label])).toEqual([
      ['Z0', 'Slate'],
      ['Z1', 'Z1'],
      ['Z2', 'Z2'],
    ]);
  });
  test('a code whose name is blank is shown itself', async () => {
    serve(layerOf(values([1]).map((row) => ({ ...row, zone_name: ' ' }))));
    expect((await run(REPAIRS, byZone)).points).toMatchObject([{ key: 'Z1', label: 'Z1' }]);
  });
  // Null, empty and blank: whoever fills the table makes no difference between them.
  const uncoded = [null, '', ' '].map((zone_code, rank) => ({
    ...{ zone_code, zone_name: rank === 2 ? ' ' : null },
    ...{ OBJECTID: 100 + rank, outcome: 'fixed', parts: 1, wait_min: [1, 2, 9][rank] ?? null },
    repaired_on: Date.UTC(2024, 5, 1),
  }));
  test.each<[string, Indicator, DataRequest, number]>([
    ['a count', REPAIRS, byZone, 3],
    ['a mean', WAIT_TIME, byZone, 4],
    ['a percentile', { ...WAIT_P90, measure: { ...WAIT_P90.measure, percentile: 0.5 } as never }, byZone, 2],
    ['the spread of a mean', WAIT_TIME, byZoneSpread, 4],
  ])('the rows without a code are one group: %s', async (_, indicator, request, value) => {
    serve(layerOf([...make(3), ...uncoded]));
    const { points } = await run(indicator, request);
    expect(points).toHaveLength(4);
    expect(points.filter(({ key }) => !key.startsWith('Z'))).toEqual([
      expect.objectContaining({ key: '__none__', label: 'Non renseigné', value }),
    ]);
  });
});
