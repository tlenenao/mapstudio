import {
  type DataRequest,
  type DataResult,
  dataResultSchema,
  type Indicator,
  MAX_ZONES,
  neutralRequest,
  withPageThreshold,
} from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { type LayerCapabilities, parseCapabilities } from '../planner/capabilities.ts';
import { DataError, type DataScope, type PlannedQuery, planRequest } from '../planner/plan.ts';
import { generator, tablesUpTo } from '../testing/crossed.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import { answerQuery, type LayerRow } from '../testing/layer.ts';
import { buildRequest, type RequestSpec, replayFetch } from '../testing/recording.ts';
import { RECORDINGS, requests } from '../testing/synthetic.ts';
import { compute, type Table } from './compute.ts';

const recorded = async (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return (await replayFetch(RECORDINGS)(buildRequest(spec, 'https://portal.example'))).json();
};
const json = await recorded('layer');
const layer = parseCapabilities(json);
const pages = await Promise.all(['page-1', 'page-2', 'page-3'].map(recorded));
const repairs: LayerRow[] = pages.flatMap((page) =>
  page.features.map((feature: { attributes: LayerRow }) => feature.attributes),
);
const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'Europe/Berlin',
};
const ask = (groupBy: DataRequest['groupBy'], changes: Partial<DataRequest> = {}): DataRequest => ({
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy,
  compare: 'none',
  ...changes,
});
const alone = ask({ kind: 'none' });
const byZone = (limit: number, changes: Partial<DataRequest> = {}) =>
  ask({ kind: 'dimension', dimension: 'zone', limit }, changes);
const byTime = (unit: 'month' | 'quarter' | 'year', changes: Partial<DataRequest> = {}) =>
  ask({ kind: 'time', unit }, changes);

type Options = { rows?: LayerRow[]; layer?: LayerCapabilities; scope?: DataScope; tables?: Table[] };
function planOf(indicator: Indicator, request: DataRequest, options: Options = {}) {
  const plan = planRequest(indicator, request, options.layer ?? layer, options.scope ?? scope);
  if (plan.kind !== 'queries') throw new DataError('refused', plan.reason);
  return plan;
}
const answersOf = (queries: readonly PlannedQuery[], rows: LayerRow[], timeZone: string): Table[] =>
  queries.map(({ params }) => {
    const answer = answerQuery(rows, params, { maxRecordCount: Number.MAX_SAFE_INTEGER, timeZone });
    return 'features' in answer ? answer.features.map(({ attributes }) => attributes) : [];
  });
function resultOf(indicator: Indicator, request: DataRequest, options: Options = {}): DataResult {
  const plan = planOf(indicator, request, options);
  const tables = options.tables ?? answersOf(plan.queries, options.rows ?? repairs, plan.layerTimeZone);
  const input = { indicator, request, plan, tables, updatedAt: null, queriedAt: '2026-01-15T10:00:00.000Z' };
  const result = compute(input);
  // Whatever is computed must be accepted by the contract.
  expect(dataResultSchema.safeParse(result).error?.issues).toBe(undefined);
  return result;
}
const errorOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof DataError) return error.message;
    throw error;
  }
  return 'no error';
};
const values = (result: DataResult) => result.points.map(({ value }) => value);
const byKey = (result: DataResult) => Object.fromEntries(result.points.map(({ key, value }) => [key, value]));
const shown = (result: DataResult) =>
  result.points.map(({ key, value, masked }) => [key, masked ? 'masked' : value]);
const close = (value: number) => expect.closeTo(value, 9);
const strict = (indicator: Indicator, disclosureThreshold = 10): Indicator => ({
  ...indicator,
  disclosureThreshold,
});
const undated = (indicator: Indicator): Indicator => ({ ...indicator, date: null });
const DISTINCT: Indicator = {
  ...REPAIRS,
  measure: { kind: 'distinct', field: 'zone_code' },
  additivity: 'none',
};
const withoutPercentiles: LayerCapabilities = { ...layer, percentiles: false };

let nextId = 1;
/** `count` repairs of one zone on 1 June 2024; `changes` may depend on the rank. */
const make = (zone: string | null, count: number, changes: (rank: number) => LayerRow = () => ({})) =>
  Array.from(
    { length: count },
    (_, rank): LayerRow => ({
      OBJECTID: nextId++,
      zone_code: zone,
      zone_name: zone,
      outcome: 'fixed',
      parts: 1,
      wait_min: 5,
      repaired_on: Date.UTC(2024, 5, 1),
      ...changes(rank),
    }),
  );

describe('figures of the synthetic corpus', () => {
  test('totals', () => {
    expect(resultOf(REPAIRS, alone)).toEqual({
      indicator: 'repairs@1',
      name: 'Réparations',
      unit: '',
      decimals: 0,
      additivity: 'sum',
      direction: 'neutral',
      period: { from: '2024-01-01', to: '2024-12-31' },
      grouping: { kind: 'none' },
      compare: 'none',
      points: [],
      total: 240,
      source: { label: 'Suivi des réparations', updatedAt: null, queriedAt: '2026-01-15T10:00:00.000Z' },
    });
    expect(resultOf(PARTS, alone).total).toBe(291);
    expect(resultOf(WAIT_TIME, alone).total).toBeCloseTo(2667 / 220, 9);
    expect(resultOf(FAILURE_RATE, alone).total).toBeCloseTo((16 / 240) * 100, 9);
  });
  test('by month and by quarter', () => {
    const months = resultOf(REPAIRS, byTime('month'));
    expect(values(months)).toEqual([26, 22, 14, 13, 14, 22, 19, 32, 18, 21, 20, 19]);
    expect(months.points[1]).toEqual({ key: '2024-02', label: '2024-02', value: 22 });
    expect([months.total, months.grouping]).toEqual([240, { kind: 'time', unit: 'month' }]);
    const quarters = resultOf(REPAIRS, byTime('quarter'));
    expect(byKey(quarters)).toEqual({ '2024-Q1': 62, '2024-Q2': 49, '2024-Q3': 69, '2024-Q4': 60 });
    expect(byKey(resultOf(REPAIRS, byTime('year')))).toEqual({ '2024': 240 });
  });
  test('by zone, a tie being decided by the key', () => {
    const result = resultOf(REPAIRS, byZone(4));
    expect(result.points).toEqual([
      { key: 'Z04', label: 'Indigo', value: 51 },
      { key: 'Z02', label: 'Cobalt', value: 45 },
      { key: 'Z05', label: 'Ochre', value: 37 },
      { key: '__others__', label: 'Autres', value: 107 },
    ]);
    expect(result.grouping).toEqual({ kind: 'dimension', dimension: 'zone', name: 'Zone' });
    const all = resultOf(REPAIRS, byZone(7));
    expect(all.points.at(-1)).toEqual({ key: '__none__', label: 'Non renseigné', value: 6 });
  });
  test('the mean of the others is the mean of their rows', () => {
    expect(byKey(resultOf(WAIT_TIME, byZone(4)))).toEqual({
      Z04: expect.closeTo(11.3081, 4),
      Z02: expect.closeTo(12.6845, 4),
      Z05: expect.closeTo(11.8857, 4),
      __others__: close(12.32),
    });
  });
  test('a rate by zone', () => {
    expect(byKey(resultOf(FAILURE_RATE, byZone(7)))).toMatchObject({
      Z05: 0,
      Z06: expect.closeTo(13.5135, 4),
    });
  });
  test.each([
    ['computed by the layer', layer],
    ['from the rows', withoutPercentiles],
  ])('a percentile %s', (_, capabilities) => {
    expect(resultOf(WAIT_P90, alone, { layer: capabilities }).total).toBeCloseTo(19.775, 9);
    // Not the mean, nor the greatest, of the percentiles of the zones.
    expect(resultOf(WAIT_P90, byZone(7), { layer: capabilities }).total).toBeCloseTo(19.775, 9);
    expect(resultOf(WAIT_P90, byTime('quarter'), { layer: capabilities }).total).toBeCloseTo(19.775, 9);
    expect(errorOf(() => resultOf(WAIT_P90, byZone(4), { layer: capabilities }))).toBe(
      'refused: others-not-computable',
    );
  });
  test('distinct values: the group without a value does not count, and the total is the union', () => {
    expect(resultOf(DISTINCT, alone).total).toBe(6);
    const byOutcome = resultOf(DISTINCT, ask({ kind: 'dimension', dimension: 'outcome', limit: 2 }));
    expect([values(byOutcome), byOutcome.total]).toEqual([[6, 6], 6]);
    const months = resultOf(DISTINCT, byTime('quarter'));
    expect([values(months), months.total]).toEqual([[6, 6, 6, 6], 6]);
  });
  test('nothing found: a count is 0, a sum or a rate is null', () => {
    const none = { where: 'parts = 100' };
    expect(resultOf({ ...REPAIRS, ...none }, alone).total).toBe(0);
    expect(resultOf({ ...PARTS, ...none }, alone).total).toBe(null);
    expect(resultOf({ ...FAILURE_RATE, ...none }, alone).total).toBe(null);
    expect(resultOf({ ...WAIT_P90, ...none }, alone).total).toBe(null);
    expect(resultOf({ ...REPAIRS, ...none }, byZone(4)).points).toEqual([]);
    expect(values(resultOf({ ...PARTS, ...none }, byTime('quarter')))).toEqual([null, null, null, null]);
  });
});

describe('reading of the answers', () => {
  test('one code with two labels is one group, under its most frequent label', () => {
    const rows = [
      ...make('A', 2, () => ({ zone_name: 'Old', wait_min: 1 })),
      ...make('A', 3, () => ({ zone_name: 'New', wait_min: 6 })),
      ...make('B', 1),
    ];
    const count = resultOf(REPAIRS, byZone(4), { rows });
    expect(count.points[0]).toEqual({ key: 'A', label: 'New', value: 5 });
    expect(byKey(count)).toEqual({ A: 5, B: 1 });
    expect(byKey(resultOf(PARTS, byZone(4), { rows }))).toEqual({ A: 5, B: 1 });
    expect(byKey(resultOf(WAIT_TIME, byZone(4), { rows }))).toEqual({ A: 4, B: 5 });
    const outcomes: Indicator = { ...DISTINCT, measure: { kind: 'distinct', field: 'outcome' } };
    expect(byKey(resultOf(outcomes, byZone(4), { rows }))).toEqual({ A: 1, B: 1 });
    // From the rows a percentile stays exact; from the layer it cannot be merged.
    const exact = resultOf(WAIT_P90, byZone(4), { rows, layer: withoutPercentiles });
    expect(byKey(exact)).toEqual({ A: 6, B: 5 });
    expect(errorOf(() => resultOf(WAIT_P90, byZone(4), { rows }))).toBe('unexpected');
  });
  test('a mean over no value is null, and is not masked', () => {
    const rows = [...make('A', 4, () => ({ wait_min: null })), ...make('B', 20)];
    expect(byKey(resultOf(WAIT_TIME, byZone(4), { rows }))).toEqual({ A: null, B: 5 });
    expect(resultOf(strict(WAIT_TIME), byZone(4), { rows }).points).toEqual([
      { key: 'B', label: 'B', value: 5 },
      { key: 'A', label: 'A', value: null },
    ]);
  });
  test('a field of days', () => {
    const rows = [
      ...make('A', 1, () => ({ repaired_on: '2024-03-31' })),
      ...make('A', 2, () => ({ repaired_on: '2024-04-01' })),
    ];
    const daysOnly = {
      ...layer,
      fields: new Map(layer.fields).set('repaired_on', 'esriFieldTypeDateOnly'),
    };
    expect(values(resultOf(REPAIRS, byTime('quarter'), { rows, layer: daysOnly }))).toEqual([1, 2, 0, 0]);
  });
  test.each(['W. Europe Standard Time', 'Eastern Standard Time', 'Tokyo Standard Time'])(
    'days stored at midnight in %s stay in their month',
    (timeZone) => {
      const capabilities = parseCapabilities({ ...json, dateFieldsTimeReference: { timeZone } });
      const zone = capabilities.timeZones.get('repaired_on') as string;
      const rows = repairs.map((row) => ({
        ...row,
        repaired_on: Temporal.Instant.fromEpochMilliseconds(row.repaired_on as number)
          .toZonedDateTimeISO('UTC')
          .toPlainDate()
          .toZonedDateTime(zone).epochMilliseconds,
      }));
      expect(values(resultOf(REPAIRS, byTime('month'), { rows, layer: capabilities }))).toEqual([
        26, 22, 14, 13, 14, 22, 19, 32, 18, 21, 20, 19,
      ]);
    },
  );
  test('an indicator without a date names no period', () => {
    expect(resultOf(undated(REPAIRS), byZone(4)).period).toBe(null);
  });
  test('the period is the one that was read, not the one asked for', () => {
    const result = resultOf(REPAIRS, alone, { scope: { ...scope, today: '2024-05-14' } });
    expect(result.period).toEqual({ from: '2024-01-01', to: '2024-05-14' });
  });

  const total = (row: Record<string, unknown>) => [[row]] as Table[];
  test.each<[string, Indicator, Record<string, unknown>, number | string | null]>([
    ['a count written as a text', REPAIRS, { n: '51' }, 51],
    ['a text beyond exact integers', REPAIRS, { n: '9007199254740993' }, 'unexpected'],
    ['a number beyond exact integers', REPAIRS, { n: 2 ** 53 }, 'unexpected'],
    ['a missing count', REPAIRS, {}, 'unexpected'],
    ['a null count', REPAIRS, { n: null }, 'unexpected'],
    ['an empty text', REPAIRS, { n: '' }, 'unexpected'],
    ['a negative count', REPAIRS, { n: -1 }, 'unexpected'],
    ['a count that is not whole', REPAIRS, { n: 1.5 }, 'unexpected'],
    ['a sum written as a text', PARTS, { n: 3, c: '2', s: '12.5' }, 12.5],
    ['a negative sum', PARTS, { n: 3, c: 2, s: -4 }, -4],
    ['a sum that is not a number', PARTS, { n: 3, c: 2, s: 'NaN' }, 'unexpected'],
    ['NaN', PARTS, { n: 3, c: 2, s: Number.NaN }, 'unexpected'],
    ['an infinite sum', PARTS, { n: 3, c: 2, s: Number.POSITIVE_INFINITY }, 'unexpected'],
    ['a sum beyond exact integers', PARTS, { n: 3, c: 2, s: 1e300 }, 'unexpected'],
    ['a sum of nothing given as 0', PARTS, { n: 3, c: 0, s: 0 }, null],
    ['a sum without values', PARTS, { n: 3, c: 0, s: 7 }, 'unexpected'],
    ['values without a sum', PARTS, { n: 3, c: 2, s: null }, 'unexpected'],
    ['more values than rows', PARTS, { n: 3, c: 4, s: 7 }, 'unexpected'],
    ['values without a percentile', WAIT_P90, { n: 3, c: 2, p: null }, 'unexpected'],
  ])('%s', (_, indicator, row, expected) => {
    const run = () => resultOf(indicator, alone, { tables: total(row) }).total;
    if (expected === 'unexpected') expect(errorOf(run)).toBe('unexpected');
    else expect(run()).toBe(expected);
  });
  test('a total has exactly one row, and every query has its answer', () => {
    expect(errorOf(() => resultOf(REPAIRS, alone, { tables: [[]] }))).toBe('unexpected');
    expect(errorOf(() => resultOf(REPAIRS, alone, { tables: [[{ n: 1 }, { n: 1 }]] }))).toBe('unexpected');
    expect(errorOf(() => resultOf(REPAIRS, alone, { tables: [] }))).toBe('unexpected');
  });
  const zoneRow = (zone_code: unknown, n = 5, zone_name: unknown = 'A') => ({ zone_code, zone_name, n });
  test.each<[string, Record<string, unknown>[]]>([
    ['the same group twice', [zoneRow('A'), zoneRow('A')]],
    ['a missing key', [{ zone_name: 'A', n: 5 }]],
    ['a missing label', [{ zone_code: 'A', n: 5 }]],
    ['a key that is an object', [zoneRow({})]],
    // Two codes would become one.
    ['a code beyond exact integers', [zoneRow(2 ** 53)]],
    ['a code named like the others', [zoneRow('__others__')]],
    ['a code named like the missing one', [zoneRow('__none__')]],
  ])('%s is refused', (_, table) => {
    expect(errorOf(() => resultOf(REPAIRS, byZone(4), { tables: [table as Table] }))).toBe('unexpected');
  });
  test('a code named like a property of every object is an ordinary code', () => {
    const table = [zoneRow('constructor', 3), zoneRow('__proto__', 2)] as Table;
    expect(
      resultOf(REPAIRS, byZone(4), { tables: [table] }).points.map(({ key, value }) => [key, value]),
    ).toEqual([
      ['constructor', 3],
      ['__proto__', 2],
    ]);
  });
  test.each<[string, unknown]>([
    ['a day outside the period', Date.UTC(2023, 11, 31)],
    ['no day', null],
    ['a text that is not a day', 'yesterday'],
    ['a day that does not exist', '2024-02-31'],
    ['a moment that does not exist', 9e15],
    ['a moment that is not whole', 1.5],
  ])('%s is refused', (_, repaired_on) => {
    const tables = planOf(REPAIRS, byTime('month')).queries.map((_, index) =>
      index === 0 ? ([{ repaired_on, n: 1 }] as Table) : [],
    );
    expect(errorOf(() => resultOf(REPAIRS, byTime('month'), { tables }))).toBe('unexpected');
  });
  test('the same day in two slices is refused, not counted twice', () => {
    const day = [{ repaired_on: Date.UTC(2024, 0, 5), n: 1 }];
    const tables = planOf(REPAIRS, byTime('month')).queries.map((_, index) => (index < 2 ? day : []));
    expect(errorOf(() => resultOf(REPAIRS, byTime('month'), { tables }))).toBe('unexpected');
  });
  test('a field named like a statistic cannot be told from it', () => {
    const named = { ...layer, fields: new Map(layer.fields).set('N', 'esriFieldTypeInteger') };
    const dimensions = [{ id: 'zone', name: 'Zone', field: 'N', zoning: null }];
    const tables = [[{ N: 7, n: 7 }]];
    expect(errorOf(() => resultOf({ ...REPAIRS, dimensions }, byZone(4), { layer: named, tables }))).toBe(
      'unexpected',
    );
  });
  test('more periods than a result can hold are refused', () => {
    const request = byTime('month', { period: { kind: 'between', from: '1900-01-01', to: '2025-12-31' } });
    const wide = { ...layer, maxRecordCount: 2000 };
    expect(errorOf(() => resultOf(REPAIRS, request, { layer: wide }))).toBe('refused: too-many-rows');
  });
  test('a rate too large for a number is refused', () => {
    const rate: Indicator = {
      ...FAILURE_RATE,
      measure: {
        kind: 'rate',
        numerator: { kind: 'count' },
        denominator: { kind: 'sum', field: 'wait_min' },
        per: 100,
      },
    };
    const tables = [[{ n: 5 }], [{ n: 5, c: 5, s: 5e-324 }]];
    expect(errorOf(() => resultOf(rate, alone, { tables }))).toBe('unexpected');
  });
});

describe('the largest groups', () => {
  const rows = [
    ...make('Few', 12, () => ({ parts: 100, wait_min: 100 })),
    ...[90, 80, 70, 60].flatMap((count, rank) => make('BCEF'[rank] as string, count)),
  ];
  const keysOf = (indicator: Indicator) =>
    resultOf(indicator, byZone(4), { rows }).points.map(({ key }) => key);
  test('for a sum, those of the largest sums', () => {
    expect(resultOf(PARTS, byZone(4), { rows }).points.map(({ key, value }) => [key, value])).toEqual([
      ['Few', 1200],
      ['B', 90],
      ['C', 80],
      ['__others__', 130],
    ]);
    // Without others too, and a sum over nothing comes last.
    const more = [...rows, ...make('Z', 99, () => ({ parts: null }))];
    expect(resultOf(PARTS, byZone(9), { rows: more }).points.map(({ key }) => key)).toEqual([
      ...['Few', 'B', 'C', 'E', 'F', 'Z'],
    ]);
  });
  test('the result says how many groups the others hold, unless some values are protected', () => {
    const count = { ...REPAIRS, disclosureThreshold: null };
    const all = resultOf(count, byZone(50));
    const some = resultOf(count, byZone(4));
    expect(some.points).toHaveLength(4);
    expect(some.foldedGroups).toBe(all.points.length - 3);
    expect(all).not.toHaveProperty('foldedGroups');
    expect(resultOf({ ...REPAIRS, disclosureThreshold: 2 }, byZone(4))).not.toHaveProperty('foldedGroups');
  });
  test('for a mean and a rate, those of the most rows', () => {
    expect(keysOf(WAIT_TIME)).toEqual(['B', 'C', 'E', '__others__']);
    expect(keysOf(FAILURE_RATE)).toEqual(['B', 'C', 'E', '__others__']);
  });
});

describe('comparison', () => {
  const compared = (from: string, to: string) =>
    byTime('month', { compare: 'previous-period', period: { kind: 'between', from, to } });
  test('periods are paired by rank', () => {
    const result = resultOf(REPAIRS, compared('2024-04-01', '2024-06-30'));
    expect(result.points).toEqual([
      { key: '2024-04', label: '2024-04', value: 13, previous: 26 },
      { key: '2024-05', label: '2024-05', value: 14, previous: 22 },
      { key: '2024-06', label: '2024-06', value: 22, previous: 14 },
    ]);
    expect([result.total, result.previousTotal, result.compare]).toEqual([49, 62, 'previous-period']);
  });
  test('a period without a counterpart has no previous value', () => {
    // 1 February to 1 March: 30 days, that began in January, before them.
    const plan = planOf(REPAIRS, compared('2024-01-31', '2024-03-01'));
    expect(plan.previous).toEqual({ from: '2023-12-31', to: '2024-01-30' });
    const shorter = { ...plan, previous: { from: '2024-01-01', to: '2024-01-30' } };
    const result = compute({
      indicator: REPAIRS,
      request: compared('2024-01-31', '2024-03-01'),
      plan: shorter,
      tables: plan.queries.map(() => []),
      updatedAt: null,
      queriedAt: '2026-01-15T10:00:00.000Z',
    });
    expect(result.points.map(({ previous }) => previous)).toEqual([0, null, null]);
  });
  test('a group that only existed before is shown, and counts among the others', () => {
    const year = (value: number) => () => ({ repaired_on: Date.UTC(value, 5, 1) });
    const rows = [...make('A', 3), ...make('A', 2, year(2023)), ...make('Gone', 7, year(2023))];
    const request = (limit: number) => byZone(limit, { compare: 'previous-year' });
    expect(resultOf(REPAIRS, request(4), { rows }).points).toEqual([
      { key: 'A', label: 'A', value: 3, previous: 2 },
      { key: 'Gone', label: 'Gone', value: 0, previous: 7 },
    ]);
    const more = [...rows, ...make('B', 1)];
    expect(resultOf(REPAIRS, request(2), { rows: more }).points).toEqual([
      { key: 'A', label: 'A', value: 3, previous: 2 },
      { key: '__others__', label: 'Autres', value: 1, previous: 7 },
    ]);
    expect(resultOf(PARTS, request(4), { rows }).points[1]).toMatchObject({ value: null, previous: 7 });
  });
});

describe('disclosure', () => {
  test('the corpus: the smallest group and the next one', () => {
    const result = resultOf(strict(REPAIRS), byZone(7));
    expect(shown(result)).toEqual([
      ['Z04', 51],
      ['Z02', 45],
      ['Z05', 37],
      ['Z06', 37],
      ['Z03', 35],
      ['Z01', 'masked'],
      ['__none__', 'masked'],
    ]);
    expect([result.total, result.totalMasked]).toEqual([240, undefined]);
  });
  test('two small groups hide each other, at the end in the order of their keys', () => {
    const rows = [...make('D', 51), ...make('B', 6), ...make('A', 8), ...make('C', 29)];
    const result = resultOf(strict(REPAIRS), byZone(7), { rows });
    expect(shown(result)).toEqual([
      ['D', 51],
      ['C', 29],
      ['A', 'masked'],
      ['B', 'masked'],
    ]);
    expect(result.total).toBe(94);
  });
  test('a small total', () => {
    expect(resultOf(strict(REPAIRS), alone, { rows: make('A', 6) })).toMatchObject({
      total: null,
      totalMasked: true,
    });
  });
  test.each([WAIT_TIME, { ...PARTS, measure: { kind: 'sum', field: 'wait_min' } } as Indicator])(
    'fifty rows with a single value would give it away: $name',
    (indicator) => {
      const rows = [...make('A', 50, (rank) => (rank ? { wait_min: null } : {})), ...make('B', 60)];
      expect(shown(resultOf(strict(indicator), byZone(4), { rows }))).toEqual([
        ['A', 'masked'],
        ['B', 'masked'],
      ]);
    },
  );
  test('small groups go to the others, with the next ones until these can be shown', () => {
    const rows = [...make('A', 40), ...make('B', 30), ...make('C', 2), ...make('D', 2)];
    // Masking B and the others, 34 together, would tell that C and D are smaller than B.
    expect(shown(resultOf(strict(REPAIRS), byZone(3), { rows }))).toEqual([
      ['A', 40],
      ['__others__', 34],
    ]);
  });
  test('groups that cannot be shown even together are all masked, in the order of their keys', () => {
    // By size, C and B would come first, and tell that A is the smallest.
    const rows = [...make('C', 3), ...make('B', 2), ...make('A', 1)];
    const result = resultOf(strict(REPAIRS), byZone(2), { rows });
    expect(shown(result)).toEqual([
      ['A', 'masked'],
      ['B', 'masked'],
    ]);
    expect(result.totalMasked).toBe(true);
  });
  describe('distinct values', () => {
    const PARTS_SEEN: Indicator = { ...DISTINCT, measure: { kind: 'distinct', field: 'parts' } };
    /** `count` rows that hold `different` values, from `first`. */
    const holding = (zone: string, count: number, different: number, first = 0) =>
      make(zone, count, (rank) => ({ parts: first + (rank % different) }));
    test('many rows with few values are masked, and the next group with them', () => {
      const rows = [...holding('A', 40, 20), ...holding('B', 30, 15), ...holding('C', 12, 1)];
      const result = resultOf(strict(PARTS_SEEN), byZone(4), { rows });
      expect(shown(result)).toEqual([
        ['A', 20],
        ['B', 'masked'],
        ['C', 'masked'],
      ]);
      expect(result.total).toBe(20);
    });
    test('few rows are masked too, even without any value', () => {
      const rows = [
        ...holding('A', 40, 20),
        ...holding('B', 30, 15),
        ...make('C', 9, () => ({ parts: null })),
      ];
      expect(shown(resultOf(strict(PARTS_SEEN), byZone(4), { rows })).slice(1)).toEqual([
        ['B', 'masked'],
        ['C', 'masked'],
      ]);
    });
    test('a small total is masked, even over groups that add up to more', () => {
      const rows = [...holding('A', 40, 6), ...holding('B', 30, 6)];
      expect(resultOf(strict(PARTS_SEEN), byZone(4), { rows })).toMatchObject({
        total: null,
        totalMasked: true,
      });
      expect(resultOf(strict(PARTS_SEEN), alone, { rows }).totalMasked).toBe(true);
    });
    test('the others take groups until they hold enough different values', () => {
      const rows = [
        ...holding('A', 50, 40),
        ...holding('B', 40, 30),
        // Twelve values one by one, but the same six.
        ...holding('C', 30, 6),
        ...holding('D', 20, 6),
      ];
      expect(shown(resultOf(strict(PARTS_SEEN), byZone(3), { rows }))).toEqual([
        ['A', 40],
        ['__others__', 30],
      ]);
    });
  });
  test('a rate is judged on both of its counts', () => {
    const failed = (count: number) => (rank: number) => ({ outcome: rank < count ? 'failed' : 'fixed' });
    const rate = (count: number) =>
      resultOf(strict(FAILURE_RATE), alone, { rows: make('A', 60, failed(count)) });
    expect(rate(3)).toMatchObject({ total: null, totalMasked: true });
    expect([rate(0).total, rate(0).totalMasked]).toEqual([0, undefined]);
    expect(rate(15).total).toBe(25);
    // A small denominator hides a rate of zero.
    expect(resultOf(strict(FAILURE_RATE), alone, { rows: make('A', 6) }).total).toBe(null);
  });
  const year = (value: number) => () => ({ repaired_on: Date.UTC(value, 5, 1) });
  const versus = byZone(4, { compare: 'previous-year' });
  test('each series is judged on its own', () => {
    const rows = [
      ...make('A', 40),
      ...make('B', 30),
      ...make('C', 20),
      ...make('A', 5, year(2023)),
      ...make('B', 33, year(2023)),
      ...make('C', 44, year(2023)),
    ];
    const result = resultOf(strict(REPAIRS), versus, { rows });
    expect(result.points).toEqual([
      { key: 'A', label: 'A', value: 40, previous: null, previousMasked: true },
      { key: 'B', label: 'B', value: 30, previous: null, previousMasked: true },
      { key: 'C', label: 'C', value: 20, previous: 44 },
    ]);
    expect(result.previousTotal).toBe(82);
  });
  test('a masked point loses its comparison', () => {
    const rows = [
      ...make('A', 40),
      ...make('B', 4),
      ...make('A', 50, year(2023)),
      ...make('B', 60, year(2023)),
    ];
    expect(resultOf(strict(REPAIRS), versus, { rows }).points).toEqual([
      { key: 'A', label: 'A', value: null, previous: null, masked: true },
      { key: 'B', label: 'B', value: null, previous: null, masked: true },
    ]);
  });
  test('a group that was small before stays among the largest', () => {
    const sizes = { New: [500, 4], B: [90, 126], C: [80, 127], E: [70, 129], F: [60, 130] };
    const rows = Object.entries(sizes).flatMap(([zone, [now = 0, before = 0]]) => [
      ...make(zone, now),
      ...make(zone, before, year(2023)),
    ]);
    const pointsOf = (limit: number) =>
      resultOf(strict(REPAIRS), byZone(limit, { compare: 'previous-year' }), { rows }).points.map(
        ({ key, value, previous }) => [key, value, previous],
      );
    expect(pointsOf(4)).toEqual([
      ['New', 500, null],
      ['B', 90, null],
      ['C', 80, 127],
      ['__others__', 130, 259],
    ]);
    // B, hidden with New, is among the others: their total would give New away.
    expect(pointsOf(2)).toEqual([
      ['New', 500, null],
      ['__others__', 300, null],
    ]);
  });
  test('the others are compared if they hold all the groups to hide, and enough different values', () => {
    const before = (zone: string, count: number, different: number) =>
      make(zone, count, (rank) => ({ parts: rank % different, ...year(2023)() }));
    const rows = [
      ...[50, 40, 30].flatMap((count, rank) => make('ABC'[rank] as string, count, (n) => ({ parts: n }))),
      ...before('A', 50, 50),
      ...before('B', 12, 6),
      ...before('C', 12, 6),
    ];
    const othersOf = (measure: Indicator['measure']) =>
      resultOf(strict({ ...REPAIRS, measure }), byZone(2, { compare: 'previous-year' }), { rows }).points[1];
    expect(othersOf({ kind: 'count' })).toMatchObject({ value: 70, previous: 24 });
    // B and C hold the same six values.
    expect(othersOf({ kind: 'distinct', field: 'parts' })).toMatchObject({ value: 40, previous: null });
    const small = rows.slice(0, -6);
    const { points } = resultOf(strict(REPAIRS), byZone(2, { compare: 'previous-year' }), { rows: small });
    expect(points.map(({ previous }) => previous)).toEqual([50, 18]);
  });
  test('a small previous total is null', () => {
    const rows = [...make('A', 40), ...make('A', 4, year(2023))];
    const request = { ...alone, compare: 'previous-year' } as const;
    const result = resultOf(strict(REPAIRS), request, { rows });
    expect([result.total, result.previousTotal, result.totalMasked]).toEqual([40, null, undefined]);
  });
  test('without a threshold nothing is masked', () => {
    expect(resultOf(REPAIRS, alone, { rows: make('A', 1) }).total).toBe(1);
  });
});

/**
 * Every table of small counts, grouped by what a reader sees. The reader knows the rule, every zone, and that a
 * zone may be missing: a small count is given away if all the tables that look the same agree on it.
 */
describe('no small count can be deduced', () => {
  const ZONES = ['A', 'B', 'C', 'D'];
  // What one zone holds: the counts to protect, and its rows in the answer to each query of a series.
  type Holding = { counts: number[]; answers: Record<string, number | null>[][] };
  const upTo = (most: number) => Array.from({ length: most + 1 }, (_, value) => value);
  const answer = (n: number) => (n > 0 ? [{ n }] : []);
  const counts = (most: number) => upTo(most).map((n): Holding => ({ counts: [n], answers: [answer(n)] }));
  const rates = (most: number) =>
    upTo(most).flatMap((all) =>
      upTo(all).map((some): Holding => ({ counts: [some, all], answers: [answer(some), answer(all)] })),
    );
  // One row more than values, and sums that do not follow the counts.
  const sums = (most: number) =>
    upTo(most).flatMap((c) =>
      (c > 0 ? [-2, 0, 9] : [null]).map((s): Holding => ({ counts: [c], answers: [[{ n: c + 1, c, s }]] })),
    );
  // Every set of `size` values, disjoint or not, in as many rows, and in `more` rows more, without a value.
  const sets = (size: number, more: number) =>
    upTo(2 ** size - 1).flatMap((set) => {
      const rows = upTo(size - 1).flatMap((parts) => ((set >> parts) & 1 ? [{ parts, n: 1 }] : []));
      return [0, more].map(
        (empty): Holding => ({
          counts: [rows.length, rows.length + empty],
          answers: [[...rows, ...(empty ? [{ parts: null, n: empty }] : [])]],
        }),
      );
    });
  const KINDS = {
    count: { indicator: REPAIRS, terms: ['value'] },
    rate: { indicator: FAILURE_RATE, terms: ['numerator', 'denominator'] },
    sum: { indicator: PARTS, terms: ['value'] },
    distinct: {
      indicator: { ...REPAIRS, measure: { kind: 'distinct', field: 'parts' } } as Indicator,
      terms: ['value'],
    },
  } as const;
  type Case = {
    name: string;
    kind: keyof typeof KINDS;
    threshold: number;
    zones: number;
    holdings: Holding[];
    // 0: by month instead of by zone.
    limits: number[];
    // Compared with every table of `holdings`. The reader even knows these current ones.
    current?: Holding[][];
    // Compared, with every table on both sides.
    both?: true;
  };

  /** What gives a small count away, in all the tables of one series, or of two. */
  function givenAway({ kind, threshold, zones, holdings, both }: Case, limit: number, current?: Holding[]) {
    const { indicator, terms } = KINDS[kind];
    const byMonth = limit === 0;
    const compare = both || current ? 'previous-year' : 'none';
    const allSeries = compare === 'none' ? (['current'] as const) : (['current', 'previous'] as const);
    const queries = allSeries.flatMap((series) =>
      terms.map((term): PlannedQuery => {
        const { measure } = indicator;
        const simple = measure.kind === 'rate' ? ({ kind: 'count' } as const) : measure;
        return {
          series,
          term,
          measure: simple,
          bucket: null,
          shape: 'groups',
          groupFields: [
            byMonth ? { field: 'repaired_on', role: 'day' } : { field: 'zone_code', role: 'dimension' },
            ...(simple.kind === 'distinct' ? [{ field: simple.field, role: 'distinct' } as const] : []),
          ],
          params: {},
        };
      }),
    );
    const input = {
      indicator: strict(indicator, threshold),
      request: byMonth ? byTime('month', { compare }) : byZone(limit, { compare }),
      plan: {
        kind: 'queries' as const,
        period: { from: '2024-01-01', to: `2024-0${zones}-28` },
        previous: compare === 'none' ? null : { from: '2023-01-01', to: `2023-0${zones}-28` },
        layerTimeZone: 'UTC',
        queries,
      },
      updatedAt: null,
      queriedAt: '',
    };
    const rowsOf = (year: number, term: number, table: Holding[]) =>
      table.flatMap(({ answers }, zone) => {
        const key = byMonth ? { repaired_on: Date.UTC(year, zone, 1) } : { zone_code: ZONES[zone] as string };
        return (answers[term] ?? []).map((row) => ({ ...key, ...row }));
      });
    const drawn = both ? 2 * zones : zones;
    const seen = new Map<string, Set<number>[]>();
    for (let rank = 0; rank < holdings.length ** drawn; rank++) {
      const table = Array.from(
        { length: drawn },
        (_, place) => holdings[Math.floor(rank / holdings.length ** place) % holdings.length] as Holding,
      );
      const now = current ?? table.slice(0, zones);
      const before = current ? table : table.slice(zones);
      const tables = [
        ...terms.map((_, term) => rowsOf(2024, term, now)),
        ...(compare === 'none' ? [] : terms.map((_, term) => rowsOf(2023, term, before))),
      ];
      const { points, total, totalMasked, previousTotal } = compute({ ...input, tables });
      const view = JSON.stringify([points, total, totalMasked, previousTotal]);
      const hidden = table.flatMap((holding) => holding.counts);
      const possible = seen.get(view) ?? hidden.map(() => new Set<number>());
      for (const [index, count] of hidden.entries()) possible[index]?.add(count);
      seen.set(view, possible);
    }
    const small = (count: number) => count > 0 && count < threshold;
    return [...seen].flatMap(([view, possible]) =>
      possible.some((found) => found.size === 1 && [...found].some(small)) ? [view] : [],
    );
  }

  const large = (...all: number[]) => all.map((n): Holding => ({ counts: [n], answers: [answer(n)] }));
  const largeRates = (...all: [number, number][]) =>
    all.map(([some, n]): Holding => ({ counts: [], answers: [answer(some), answer(n)] }));
  const largeSets = (...all: number[]) =>
    all.map((size): Holding => ({ counts: [], answers: [upTo(size - 1).map((parts) => ({ parts, n: 1 }))] }));
  test.each<Case>([
    { name: 'counts', kind: 'count', threshold: 3, zones: 4, holdings: counts(7), limits: [0, 1, 2, 3, 4] },
    { name: 'counts', kind: 'count', threshold: 4, zones: 4, holdings: counts(7), limits: [2, 3, 4] },
    { name: 'counts', kind: 'count', threshold: 5, zones: 4, holdings: counts(8), limits: [2, 3, 4] },
    {
      name: 'two series',
      kind: 'count',
      threshold: 3,
      zones: 3,
      holdings: counts(4),
      limits: [0, 2, 3],
      both: true,
    },
    {
      name: 'two series',
      kind: 'count',
      threshold: 4,
      zones: 3,
      holdings: counts(4),
      limits: [2, 3],
      both: true,
    },
    {
      name: 'a series before a known one',
      kind: 'count',
      threshold: 4,
      zones: 4,
      holdings: counts(6),
      limits: [2, 3],
      current: [large(9, 8, 7, 6), large(6, 7, 8, 9), large(9, 8, 1, 1)],
    },
    { name: 'rates', kind: 'rate', threshold: 3, zones: 3, holdings: rates(5), limits: [0, 1, 2, 3] },
    { name: 'rates', kind: 'rate', threshold: 4, zones: 3, holdings: rates(7), limits: [0, 2, 3] },
    { name: 'rates', kind: 'rate', threshold: 3, zones: 4, holdings: rates(3), limits: [3] },
    {
      name: 'two series of rates',
      kind: 'rate',
      threshold: 3,
      zones: 2,
      holdings: rates(3),
      limits: [0, 1, 2],
      both: true,
    },
    {
      name: 'rates before known ones',
      kind: 'rate',
      threshold: 3,
      zones: 3,
      holdings: rates(5),
      limits: [2, 3],
      current: [
        largeRates([4, 9], [5, 8], [6, 7]),
        largeRates([6, 7], [5, 8], [4, 9]),
        largeRates([4, 9], [1, 8], [1, 7]),
      ],
    },
    { name: 'sums', kind: 'sum', threshold: 3, zones: 3, holdings: sums(5), limits: [0, 2, 3] },
    { name: 'sums', kind: 'sum', threshold: 3, zones: 4, holdings: sums(3), limits: [2, 3] },
    {
      name: 'different values',
      kind: 'distinct',
      threshold: 3,
      zones: 2,
      holdings: sets(5, 3),
      limits: [0, 1, 2],
    },
    {
      name: 'different values',
      kind: 'distinct',
      threshold: 3,
      zones: 3,
      holdings: sets(4, 3),
      limits: [2, 3],
    },
    {
      name: 'different values',
      kind: 'distinct',
      threshold: 4,
      zones: 2,
      holdings: sets(5, 4),
      limits: [1, 2],
    },
    {
      name: 'different values before known ones',
      kind: 'distinct',
      threshold: 3,
      zones: 3,
      holdings: sets(4, 3),
      limits: [2],
      current: [largeSets(9, 8, 7), largeSets(9, 2, 2)],
    },
    // The largest took 6 s on a fast machine.
  ])('$name, threshold $threshold, $zones zones', { timeout: 60_000 }, (some) => {
    for (const limit of some.limits)
      for (const current of some.current ?? [undefined]) expect(givenAway(some, limit, current)).toEqual([]);
  });
});

// The planned queries are answered by the synthetic layer; the expected figures come straight from the rows.
describe('against an independent computation', () => {
  type Simple = Exclude<Indicator['measure'], { kind: 'rate' }>;
  const pick = <T>(random: (limit: number) => number, items: readonly T[]) =>
    items[random(items.length)] as T;

  function naive(measure: Indicator['measure'], rows: LayerRow[]): number | null {
    if (measure.kind === 'rate') {
      const [top, bottom] = [naive(measure.numerator, rows), naive(measure.denominator, rows)];
      return top === null || !bottom ? null : (top / bottom) * measure.per;
    }
    const kept = measure.where ? rows.filter((row) => row.outcome === 'failed') : rows;
    if (measure.kind === 'count') return kept.length;
    const found = kept.map((row) => row[measure.field]).filter((value) => value !== null);
    if (measure.kind === 'distinct') return new Set(found).size;
    if (found.length === 0) return null;
    const numbers = (found as number[]).toSorted((a, b) => a - b);
    const sum = numbers.reduce((a, b) => a + b);
    if (measure.kind === 'sum') return sum;
    if (measure.kind === 'mean') return sum / numbers.length;
    const rank = measure.percentile * (numbers.length - 1);
    const below = numbers[Math.floor(rank)] as number;
    return below + ((numbers[Math.ceil(rank)] as number) - below) * (rank % 1);
  }
  const simple = (random: (limit: number) => number): Simple => {
    const where = random(3) === 0 ? { where: "outcome = 'failed'" } : {};
    return pick<Simple>(random, [
      { kind: 'count', ...where },
      { kind: 'sum', field: 'parts', ...where },
      { kind: 'mean', field: 'wait_min', ...where },
      { kind: 'distinct', field: 'parts', ...where },
      { kind: 'percentile', field: 'wait_min', percentile: pick(random, [0.1, 0.5, 0.9]), ...where },
    ]);
  };
  const near = (value: number | null | undefined) => (value == null ? value : expect.closeTo(value, 6));

  test.each(Array.from({ length: 400 }, (_, index) => index + 1))('seed %i', (seed) => {
    const random = generator(seed * 7919);
    for (let i = 0; i < 5; i++) random(2);
    const layerZone = pick(random, ['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo', '+01:00']);
    const precision = pick(random, ['day', 'instant'] as const);
    const zone = precision === 'day' ? layerZone : scope.timeZone;
    // Around both clock changes of 2023 and 2024, in Europe and in America.
    const [from, to] = pick(random, [
      ['2024-03-01', '2024-04-30'],
      ['2024-10-01', '2024-11-30'],
      ['2024-03-08', '2024-04-02'],
      ['2024-02-01', '2024-02-29'],
    ] as const);
    const rows = Array.from({ length: random(60) }, (_, index): LayerRow => {
      const day = Temporal.PlainDate.from(from)
        .add({ days: random(100) - 30 })
        .subtract({ years: random(2) });
      const midnight = day.toZonedDateTime(zone);
      const moment = precision === 'day' ? midnight : midnight.add({ minutes: random(1440) });
      const code = pick(random, ['A', 'B', 'B', 'C', 'D', null]);
      return {
        OBJECTID: index + 1,
        zone_code: code,
        zone_name: code && pick(random, [`${code} one`, `${code} two`]),
        outcome: pick(random, ['fixed', 'failed']),
        parts: pick(random, [null, 0, 0, 1, 2, -3]),
        wait_min: pick(random, [null, 0, 0.25, 7.5, 7.5, 21.75]),
        repaired_on: moment.epochMilliseconds,
      };
    });
    const measure: Indicator['measure'] =
      random(4) === 0
        ? { kind: 'rate', numerator: simple(random), denominator: simple(random), per: 100 }
        : simple(random);
    const indicator: Indicator = {
      ...REPAIRS,
      measure,
      date: { field: 'repaired_on', precision, finest: 'day' },
    };
    const compare = pick(random, ['none', 'previous-period', 'previous-year'] as const);
    const limit = 2 + random(5);
    const request = pick(random, [
      ask({ kind: 'none' }, { compare }),
      byZone(limit, { compare }),
      byTime(pick(random, ['month', 'quarter'] as const), { compare }),
    ]);
    const capabilities: LayerCapabilities = {
      ...layer,
      ...pick(random, [{}, { percentiles: false }, { statistics: false, percentiles: false }]),
      maxRecordCount: 20,
      timeZones: new Map([['repaired_on', layerZone]]),
    };
    const options = {
      rows,
      layer: capabilities,
      scope: { ...scope, period: { kind: 'between', from, to } as const },
    };

    const plan = planOf(indicator, request, options);
    const dayOf = (row: LayerRow) =>
      Temporal.Instant.fromEpochMilliseconds(row.repaired_on as number)
        .toZonedDateTimeISO(zone)
        .toPlainDate()
        .toString();
    const within = (range: { from: string; to: string } | null) =>
      range ? rows.filter((row) => dayOf(row) >= range.from && dayOf(row) <= range.to) : [];
    const [now, before] = [within(plan.period), within(plan.previous)];
    const both = compare !== 'none';
    const point = (key: string, current: LayerRow[], previous: LayerRow[] | null) => ({
      key,
      value: near(naive(measure, current)),
      ...(both ? { previous: previous && near(naive(measure, previous)) } : {}),
    });

    let run: () => DataResult = () => resultOf(indicator, request, options);
    const { groupBy } = request;
    let expected: object[] = [];
    if (groupBy.kind === 'time') {
      const keyOf = (day: string) =>
        groupBy.unit === 'month'
          ? day.slice(0, 7)
          : `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
      const keysOf = (range: { from: string; to: string } | null) => {
        const keys = new Set<string>();
        for (let day = range?.from ?? '9'; range && day <= range.to; ) {
          keys.add(keyOf(day));
          day = Temporal.PlainDate.from(day).add({ days: 1 }).toString();
        }
        return [...keys];
      };
      const old = keysOf(plan.previous);
      const of = (list: LayerRow[], key: string) => list.filter((row) => keyOf(dayOf(row)) === key);
      expected = keysOf(plan.period).map((key, rank) =>
        point(key, of(now, key), old[rank] === undefined ? null : of(before, old[rank])),
      );
    } else if (groupBy.kind === 'dimension') {
      // The rank follows the rows that the measure keeps: those of the denominator for a rate.
      const last = measure.kind === 'rate' ? measure.denominator : measure;
      const kept = (list: LayerRow[]) =>
        last.where ? list.filter((row) => row.outcome === 'failed').length : list.length;
      const every = measure.kind === 'rate' ? [measure.numerator, measure.denominator] : [measure];
      const seen = [...now, ...before].filter((row) =>
        every.some(({ where }) => !where || row.outcome === 'failed'),
      );
      const of = (list: LayerRow[], codes: unknown[]) => list.filter((row) => codes.includes(row.zone_code));
      const name = (code: unknown) => (code === null ? '__none__' : String(code));
      // For a sum, the rank follows the sums, and a sum over nothing comes last.
      const size = (code: unknown) =>
        measure.kind === 'sum' ? (naive(measure, of(now, [code])) ?? -1e9) : kept(of(now, [code]));
      const codes = [...new Set(seen.map((row) => row.zone_code))].sort(
        (a, b) => size(b) - size(a) || (name(a) < name(b) ? -1 : 1),
      );
      const top = codes.length > limit ? codes.slice(0, limit - 1) : codes;
      const rest = codes.slice(top.length);
      expected = top.map((code) => point(name(code), of(now, [code]), of(before, [code])));
      if (rest.length > 0) {
        expected.push(point('__others__', of(now, rest), of(before, rest)));
        if (every.some(({ kind }) => kind === 'percentile')) {
          // Two labels of one code, given by the layer, are refused first.
          expect(errorOf(run)).toMatch(
            capabilities.percentiles ? /^(refused: others-not-computable|unexpected)$/ : /^refused: others/,
          );
          return;
        }
      }
      // Two labels of one code: the percentile of the layer cannot be merged. The rows give it.
      const merged = every.some(({ kind }) => kind === 'percentile') && capabilities.percentiles;
      if (merged && errorOf(run) === 'unexpected') {
        const exact = { ...options, layer: { ...capabilities, percentiles: false } };
        run = () => resultOf(indicator, request, exact);
      }
    }
    const result = run();
    expect(result.points.map(({ label: _, ...rest }) => rest)).toEqual(expected);
    expect(result.total).toEqual(near(naive(measure, now)));
    expect(result.previousTotal).toEqual(both ? near(naive(measure, before)) : undefined);
  });
});

const byOutcome = { kind: 'dimension', dimension: 'outcome', limit: 4 } as const;
const sum = (all: (number | null | undefined)[]) => all.reduce<number>((total, n) => total + (n ?? 0), 0);
const shuffle = (random: (limit: number) => number, rows: Table): Table =>
  rows
    .map((row) => ({ row, draw: random(1e6) }))
    .sort((a, b) => a.draw - b.draw)
    .map(({ row }) => row);

describe('two groupings', () => {
  test('zone by outcome: the series add up to the points, which are those of one grouping', () => {
    for (const indicator of [REPAIRS, PARTS]) {
      const { split, series = [], ...crossed } = resultOf(indicator, byZone(7, { splitBy: byOutcome }));
      expect(crossed).toEqual(resultOf(indicator, byZone(7)));
      expect(split).toEqual({ kind: 'dimension', dimension: 'outcome', name: 'Issue' });
      // By their number for a count, by their sum for a sum.
      expect(series.map(({ key }) => key)).toEqual(
        indicator === PARTS ? ['replaced', 'fixed', 'failed'] : ['fixed', 'replaced', 'failed'],
      );
      for (const [rank, { value }] of crossed.points.entries())
        expect(sum(series.map(({ points }) => points[rank]?.value))).toBe(value);
      for (const { key, points } of series) {
        const rows = repairs.filter(({ outcome }) => outcome === key);
        const amount = indicator === PARTS ? sum(rows.map(({ parts }) => parts as number)) : rows.length;
        expect(sum(points.map(({ value }) => value))).toBe(amount);
      }
    }
  });
  test('24 months by outcome: an empty month is 0, and null for a mean', () => {
    const period = { kind: 'between', from: '2023-01-01', to: '2024-12-31' } as const;
    for (const indicator of [REPAIRS, PARTS]) {
      const { points, series = [] } = resultOf(indicator, byTime('month', { splitBy: byOutcome, period }));
      expect(series.map((one) => one.points.length)).toEqual([24, 24, 24]);
      expect(points[0]).toMatchObject({ key: '2023-01', value: indicator === REPAIRS ? 0 : null });
      for (const one of series) expect(one.points[0]).toEqual({ key: '2023-01', label: '2023-01', value: 0 });
    }
    const [mean] = resultOf(WAIT_TIME, byTime('month', { splitBy: byOutcome, period })).series ?? [];
    expect(mean?.points[0]?.value).toBe(null);
  });
  test('zone by quarter: the periods stay in order', () => {
    const splitBy = { kind: 'time', unit: 'quarter' } as const;
    const { split, series = [] } = resultOf(REPAIRS, byZone(7, { splitBy }));
    expect(split).toEqual(splitBy);
    expect(series.map(({ key }) => key)).toEqual(['2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4']);
    expect(series.map(({ points }) => sum(points.map(({ value }) => value)))).toEqual(
      values(resultOf(REPAIRS, byTime('quarter'))),
    );
  });
  test('15 values for 5 series: the largest four, and the others', () => {
    const rows = Array.from({ length: 15 }, (_, rank) =>
      ['A', 'B'].flatMap((zone) => make(zone, 20 - rank, () => ({ outcome: `o${rank + 10}` }))),
    ).flat();
    const splitBy = { ...byOutcome, limit: 5 };
    const { series = [] } = resultOf(REPAIRS, byZone(4, { splitBy }), { rows });
    expect(series.map(({ key }) => key)).toEqual(['o10', 'o11', 'o12', 'o13', '__others__']);
    expect(series.at(-1)).toEqual({
      key: '__others__',
      label: 'Autres',
      points: ['A', 'B'].map((key) => ({ key, label: key, value: 121 })),
    });
  });
  test('the others of both groupings, for a mean', () => {
    const { points, series = [] } = resultOf(WAIT_TIME, byZone(3, { splitBy: { ...byOutcome, limit: 2 } }));
    const top = points.map(({ key }) => key).slice(0, 2);
    const waits = repairs
      .filter(({ outcome, zone_code }) => outcome !== 'fixed' && !top.includes(String(zone_code)))
      .flatMap(({ wait_min }) => (wait_min === null ? [] : [wait_min as number]));
    expect(series.map(({ key }) => key)).toEqual(['fixed', '__others__']);
    expect(series[1]?.points[2]).toMatchObject({
      key: '__others__',
      value: close(sum(waits) / waits.length),
    });
  });
  test('a percentile: the points and the total are those of one grouping, by the layer or from the rows', () => {
    for (const some of [layer, withoutPercentiles]) {
      const { split, series, ...crossed } = resultOf(WAIT_P90, byZone(7, { splitBy: byOutcome }), {
        layer: some,
      });
      expect(crossed).toEqual(resultOf(WAIT_P90, byZone(7), { layer: some }));
      const [{ key = '' } = {}] = crossed.points;
      const waits = repairs
        .filter(({ outcome, zone_code }) => outcome === 'fixed' && zone_code === key)
        .flatMap(({ wait_min }) => (wait_min === null ? [] : [wait_min as number]))
        .sort((a, b) => a - b);
      const rank = 0.9 * (waits.length - 1);
      const [low = 0, high = 0] = [waits[Math.floor(rank)], waits[Math.ceil(rank)]];
      expect(series?.[0]?.points[0]).toEqual({
        ...{ key, label: expect.any(String), value: close(low + (high - low) * (rank % 1)) },
      });
    }
  });
  test('a percentile has no others, in either grouping', () => {
    const few = { ...byOutcome, limit: 2 };
    expect(errorOf(() => resultOf(WAIT_P90, byZone(7, { splitBy: few })))).toBe(
      'refused: split-not-computable',
    );
    expect(errorOf(() => resultOf(WAIT_P90, byZone(3, { splitBy: byOutcome })))).toBe(
      'refused: others-not-computable',
    );
  });
  test('distinct values of each cell', () => {
    const indicator: Indicator = { ...DISTINCT, measure: { kind: 'distinct', field: 'parts' } };
    const { points, series = [] } = resultOf(indicator, byZone(7, { splitBy: byOutcome }));
    for (const { key, points: cells } of series)
      for (const [rank, { value }] of cells.entries()) {
        const code = points[rank]?.key;
        const rows = repairs.filter((row) => row.outcome === key && (row.zone_code ?? '__none__') === code);
        expect(value).toBe(new Set(rows.map(({ parts }) => parts)).size);
      }
  });
  test('a mean with a comparison: each cell has its own', () => {
    const moved = repairs.map((row) => ({
      ...row,
      OBJECTID: Number(row.OBJECTID) + 1000,
      wait_min: row.wait_min === null ? null : Number(row.wait_min) * 2,
      repaired_on: Number(row.repaired_on) - 366 * 86_400_000,
    }));
    const request = byZone(7, { splitBy: byOutcome, compare: 'previous-year' });
    const { series = [] } = resultOf(WAIT_TIME, request, { rows: [...repairs, ...moved] });
    for (const { points } of series)
      for (const { value, previous } of points)
        expect(previous).toEqual(value === null ? null : close(value * 2));
  });
  test('periods in series are compared by rank', () => {
    const rows = [
      ...make('A', 6, () => ({ repaired_on: Date.UTC(2024, 7, 1) })),
      ...make('A', 4, () => ({ repaired_on: Date.UTC(2023, 7, 1) })),
    ];
    const splitBy = { kind: 'time', unit: 'quarter' } as const;
    const { series = [] } = resultOf(REPAIRS, byZone(3, { splitBy, compare: 'previous-year' }), { rows });
    expect(series.map(({ points }) => [points[0]?.value, points[0]?.previous])).toEqual([
      ...[
        [0, 0],
        [0, 0],
        [6, 4],
        [0, 0],
      ],
    ]);
  });
  test('the order of the answer changes nothing, masked or not: 100 draws', () => {
    const requests = [
      { indicator: strict(REPAIRS, 5), request: byZone(5, { splitBy: byOutcome, compare: 'previous-year' }) },
      {
        indicator: strict(FAILURE_RATE, 2),
        request: byTime('quarter', { splitBy: { kind: 'dimension', dimension: 'zone', limit: 4 } }),
      },
      { indicator: strict(PARTS, 10), request: byZone(4, { splitBy: { kind: 'time', unit: 'quarter' } }) },
    ];
    for (const { indicator, request } of requests) {
      const { queries, layerTimeZone } = planOf(indicator, request);
      const tables = answersOf(queries, repairs, layerTimeZone);
      const expected = resultOf(indicator, request, { tables });
      expect(expected.series?.flatMap(({ points }) => points).some(({ masked }) => masked)).toBe(true);
      for (let seed = 1; seed <= 100; seed++) {
        const random = generator(seed);
        const shuffled = tables.map((table) => shuffle(random, table));
        expect(resultOf(indicator, request, { tables: shuffled })).toEqual(expected);
      }
    }
  });
});

// The enumerations that take minutes, by hand.
const isLong = !!process.env.DISCLOSURE_LONG;
const LONG_MS = isLong ? 1_200_000 : 15_000;

describe('disclosure over two groupings', () => {
  const T = 5;
  const table = (counts: number[][]) =>
    counts.flatMap((line, i) =>
      line.flatMap((count, j) => make(`Z${i}`, count, () => ({ outcome: `o${j}` }))),
    );
  test('a hidden cell hides others in its row and in its column, never the points', () => {
    const rows = table([
      [12, 2, 30],
      [15, 18, 22],
      [9, 14, 27],
    ]);
    const request = byZone(5, { splitBy: byOutcome });
    const { points, series = [] } = resultOf(strict(REPAIRS, T), request, { rows });
    expect(points).toEqual(resultOf(REPAIRS, byZone(5), { rows }).points);
    const hidden = series.map((one) => one.points.filter(({ masked }) => masked).length);
    expect(hidden.toSorted()).toEqual([0, 2, 2]);
    for (const [rank] of points.entries())
      expect(series.filter((one) => one.points[rank]?.masked)).not.toHaveLength(1);
  });
  test('a series that is hidden as a whole comes last, in the order of the keys', () => {
    const rows = table([
      [30, 2, 40, 3],
      [30, 1, 40, 1],
    ]);
    const { series = [] } = resultOf(strict(REPAIRS, T), byZone(5, { splitBy: byOutcome }), { rows });
    expect(series.map(({ key }) => key)).toEqual(['o2', 'o0', 'o1', 'o3']);
    for (const { points } of series.slice(2)) for (const { masked } of points) expect(masked).toBe(true);
  });
  test('when the total is hidden and groups are left out, no cell is shown, not even a 0', () => {
    // Six zones of four: hidden, and the total with them. Of the two outcomes, twelve each, the first two zones
    // only have one: a 0 for the other would be the one figure of the table.
    const rows = table([...Array(3).fill([4, 0]), ...Array(3).fill([0, 4])]);
    const request = byZone(2, { splitBy: byOutcome });
    const result = resultOf(strict(REPAIRS, T), request, { rows });
    expect(result).toMatchObject({ total: null, totalMasked: true, series: [], seriesMasked: true });
  });
  test.each(['sum', 'mean'] as const)('0 for each of two hidden cells, %s: more are hidden', (kind) => {
    const counts = [
      [2, 9, 30],
      [9, 9, 30],
      [30, 30, 30],
    ];
    const indicator = strict({ ...PARTS, measure: { kind, field: 'parts' } }, T);
    const masked = (parts: number[][]) => {
      const rows = counts.flatMap((line, i) =>
        line.flatMap((count, j) =>
          make(`Z${i}`, count, (rank) => ({ outcome: `o${j}`, parts: rank > 0 ? 0 : (parts[i]?.[j] ?? 0) })),
        ),
      );
      const { series = [] } = resultOf(indicator, byZone(5, { splitBy: byOutcome }), { rows });
      const ofZone = ({ points }: (typeof series)[number]) => points.find(({ key }) => key === 'Z0');
      return series.flatMap((one) => (ofZone(one)?.masked ? [one.key] : [])).sort();
    };
    expect(masked([...Array(3).fill([5, 5, 6])])).toEqual(['o0', 'o1']);
    expect(
      masked([
        [0, 0, 6],
        [5, 5, 6],
        [6, 6, 6],
      ]),
    ).toContain('o2');
  });

  /** As above, but the reader also has the result of each grouping alone, and tries every table. */
  type Show = { indicator: Indicator; request: DataRequest; tablesOf: (counts: number[][]) => Table[] };
  function givenAway(tables: Iterable<number[][]>, { indicator, request, tablesOf }: Show): string[] {
    const { splitBy, groupBy } = request;
    const requests = [
      request,
      { ...request, splitBy: null },
      { ...request, groupBy: splitBy ?? groupBy, splitBy: null },
    ];
    const plans = requests.map((one) => planOf(indicator, one as DataRequest));
    const seen = new Map<string, { possible: Set<number>[]; alone: string }>();
    const byAlone = new Map<string, Set<number>[]>();
    for (const counts of tables) {
      const [crossed, ...alone] = requests.map((one, i) =>
        compute({
          ...{ indicator, request: one as DataRequest, plan: plans[i] as (typeof plans)[number] },
          ...{ tables: collapse(tablesOf(counts), i), updatedAt: null, queriedAt: '' },
        }),
      );
      const known = JSON.stringify(alone);
      const view = JSON.stringify([crossed, alone]);
      const all = counts.flat();
      const one = seen.get(view) ?? { possible: all.map(() => new Set<number>()), alone: known };
      const other = byAlone.get(known) ?? all.map(() => new Set<number>());
      for (const [place, count] of all.entries()) {
        one.possible[place]?.add(count);
        other[place]?.add(count);
      }
      seen.set(view, one);
      byAlone.set(known, other);
    }
    const isSmall = (count: number) => count > 0 && count < (indicator.disclosureThreshold ?? 0);
    return [...seen].flatMap(([view, { possible, alone }]) =>
      possible.some(
        (found, place) =>
          found.size === 1 &&
          isSmall([...found][0] as number) &&
          (byAlone.get(alone)?.[place]?.size ?? 0) > 1,
      )
        ? [view]
        : [],
    );
  }
  /** The groups of both fields, or of one of them. */
  const collapse = (tables: Table[], one: number): Table[] =>
    tables.map((rows) => {
      if (one === 0) return rows;
      const field = one === 1 ? 'zone_code' : 'outcome';
      const groups = Map.groupBy(rows, (row) => row[field] as string);
      return [...groups].map(([code, found]) => ({
        ...{ [field]: code, zone_name: code, n: sum(found.map(({ n }) => n as number)) },
      }));
    });
  const groupsOf = (counts: number[][]): Table =>
    counts.flatMap((line, i) =>
      line.flatMap((n, j) =>
        n > 0 ? [{ zone_code: `Z${i}`, zone_name: `Z${i}`, outcome: `o${j}`, n }] : [],
      ),
    );
  test.each([
    { height: 2, width: 2, most: 13, threshold: 3, limit: 4 },
    { height: 2, width: 3, most: 10, threshold: 3, limit: 4 },
    { height: 2, width: 3, most: 10, threshold: 3, limit: 2 },
    { height: 3, width: 2, most: 10, threshold: 4, limit: 4 },
  ])('counts, $height × $width up to $most, threshold $threshold, $limit groups', (some) => {
    const { height, width, most, threshold, limit } = some;
    const found = givenAway(tablesUpTo(height, width, most), {
      indicator: strict(REPAIRS, threshold),
      request: byZone(limit, { splitBy: { ...byOutcome, limit } }),
      tablesOf: (counts) => [groupsOf(counts)],
    });
    expect(found).toEqual([]);
  });
  /** Views of the crossed table alone that leave one small value for a cell, a row or a column. */
  function provenBy(tables: Iterable<number[][]>, { indicator, request, tablesOf }: Show): string[] {
    const plan = planOf(indicator, request);
    const seen = new Map<string, Set<number>[]>();
    for (const counts of tables) {
      const input = { indicator, request, plan, tables: tablesOf(counts) };
      const view = JSON.stringify(compute({ ...input, updatedAt: null, queriedAt: '' }));
      const lines = [...counts, ...(counts[0] ?? []).map((_, j) => counts.map((line) => line[j] as number))];
      const values = [...counts.flat(), ...lines.map(sum)];
      const possible = seen.get(view) ?? values.map(() => new Set<number>());
      for (const [place, value] of values.entries()) possible[place]?.add(value);
      seen.set(view, possible);
    }
    const isProven = (found: Set<number>) => {
      const [only = 0] = found;
      return found.size === 1 && only > 0 && only < (indicator.disclosureThreshold ?? 0);
    };
    return [...seen].flatMap(([view, possible]) => (possible.some(isProven) ? [view] : []));
  }
  test.each([
    { height: 1, width: 3, most: 14, threshold: 3, limit: 4 },
    { height: 1, width: 3, most: 20, threshold: 5, limit: 4 },
    { height: 2, width: 2, most: 16, threshold: 5, limit: 4 },
    { height: 2, width: 2, most: 12, threshold: 4, limit: 4 },
    { height: 2, width: 3, most: 8, threshold: 3, limit: 4 },
    { height: 2, width: 3, most: 8, threshold: 3, limit: 2 },
    { height: 3, width: 2, most: 8, threshold: 3, limit: 2 },
    // At 5, smaller totals would prove nothing. Minutes: DISCLOSURE_LONG=1 pnpm exec vitest run compute.test.ts
    ...(isLong
      ? [
          { height: 2, width: 3, most: 19, threshold: 5, limit: 4 },
          { height: 2, width: 3, most: 19, threshold: 5, limit: 2 },
          { height: 3, width: 4, most: 11, threshold: 3, limit: 4 },
          { height: 3, width: 4, most: 11, threshold: 4, limit: 4 },
          { height: 3, width: 4, most: 11, threshold: 5, limit: 4 },
        ]
      : []),
  ])(
    'the columns shown, $height × $width up to $most, threshold $threshold, $limit groups',
    (some) => {
      const { height, width, most, threshold, limit } = some;
      const found = provenBy(tablesUpTo(height, width, most), {
        indicator: strict(REPAIRS, threshold),
        request: byZone(limit, { splitBy: { ...byOutcome, limit } }),
        tablesOf: (counts) => [groupsOf(counts)],
      });
      expect(found).toEqual([]);
    },
    LONG_MS,
  );
  test.each([
    { now: [[0, 0, 0]], most: 9 },
    { now: [[9, 8, 0]], most: 9 },
    { now: [[1, 9, 9]], most: 9 },
    { now: [[1, 1, 0]], most: 9 },
    {
      now: [
        [9, 8, 0],
        [7, 9, 0],
      ],
      most: 6,
    },
  ])('the columns shown for $now, before up to $most', ({ now, most }) => {
    for (const limit of [2, 4]) {
      const found = provenBy(tablesUpTo(now.length, 3, most), {
        indicator: strict(REPAIRS, 3),
        request: byZone(4, { splitBy: { ...byOutcome, limit }, compare: 'previous-year' }),
        tablesOf: (counts) => [groupsOf(now), groupsOf(counts)],
      });
      expect(found).toEqual([]);
    }
  });
  // The value and the year before are hidden each for its own reason: small, beside a small one, or not at all.
  test.each([
    { split: true, width: 3, threshold: 3, most: 7 },
    { split: true, width: 2, threshold: 4, most: 13 },
    { split: false, width: 3, threshold: 3, most: 7 },
    { split: false, width: 2, threshold: 4, most: 13 },
  ])('both periods unknown, $width groups up to $most, threshold $threshold, crossed: $split', (some) => {
    const { split, width, threshold, most } = some;
    const lines = [...tablesUpTo(1, width, most)].flat();
    const years = lines.flatMap((now) => lines.map((before) => [now, before]));
    const indicator = strict(REPAIRS, threshold);
    const request = byZone(4, { compare: 'previous-year', ...(split ? { splitBy: byOutcome } : {}) });
    const plan = planOf(indicator, request);
    // The columns of one zone, or zones.
    const tablesOf = (counts: number[][]) =>
      counts.map((line) => groupsOf(split ? [line] : line.map((n) => [n])));
    expect(provenBy(years, { indicator, request, tablesOf })).toEqual([]);
    // A masked point says nothing of the year before, not even that it was small.
    const looks = new Set<string>();
    for (const counts of years) {
      const input = { indicator, request, plan, tables: tablesOf(counts), updatedAt: null, queriedAt: '' };
      const { points, series = [] } = compute(input);
      for (const { key, label, ...point } of [points, ...series.map((one) => one.points)].flat())
        if (point.masked) looks.add(JSON.stringify(point));
    }
    expect([...looks]).toEqual(['{"value":null,"previous":null,"masked":true}']);
  });
  test.each(['none', 'previous-year'] as const)('quarters, where a 0 is visible, compared: %s', (compare) => {
    const request = byZone(4, { splitBy: { kind: 'time', unit: 'quarter' }, compare });
    const indicator = strict(REPAIRS, 3);
    const { queries, layerTimeZone } = planOf(indicator, request);
    const year = compare === 'none' ? 2024 : 2023;
    const found = provenBy(tablesUpTo(1, 4, 7), {
      ...{ indicator, request },
      tablesOf: ([line = []]) => {
        const inQuarter = (n: number, i: number) =>
          make('Z0', n, () => ({ repaired_on: Date.UTC(year, 3 * i + 1, 5) }));
        return answersOf(queries, line.flatMap(inQuarter), layerTimeZone);
      },
    });
    expect(found).toEqual([]);
  });
  /** Cells of a rate: failures, then the rest. */
  const asRate = (n: number, place: number) => ({
    place: place >> 1,
    outcome: place % 2 ? 'fixed' : 'failed',
    n,
  });
  const asCount = (n: number, place: number) => ({ place, outcome: 'fixed', n });
  const TYPES = [
    { name: 'counts', indicator: REPAIRS, width: 3, cellOf: asCount, large: [9, 8, 7] },
    { name: 'sums', indicator: PARTS, width: 3, cellOf: asCount, large: [9, 8, 7] },
    { name: 'rates', indicator: FAILURE_RATE, width: 4, cellOf: asRate, large: [9, 8, 7, 9] },
  ];
  test.each(
    TYPES.flatMap((type) =>
      (['dimension', 'time'] as const).flatMap((kind) => [
        { ...type, kind, now: type.large },
        { ...type, kind, now: type.large.map((n, i) => (i < 2 ? n : 0)) },
        { ...type, kind, now: type.large.map((n, i) => (i < 2 ? n : 1)) },
      ]),
    ),
  )('$name before $now, columns: $kind', ({ indicator: model, width, cellOf, kind, now }) => {
    // The columns: zones, or quarters. The rows: one month, or one zone.
    const splitBy =
      kind === 'time'
        ? ({ kind, unit: 'quarter' } as const)
        : ({ kind, dimension: 'zone', limit: 4 } as const);
    const request =
      kind === 'time'
        ? byZone(4, { splitBy, compare: 'previous-year' })
        : byTime('year', { splitBy, compare: 'previous-year' });
    const rowsOf = (year: number, line: readonly number[]) =>
      line.flatMap((count, i) => {
        const { place, outcome, n } = cellOf(count, i);
        const month = kind === 'time' ? 3 * place + 1 : 5;
        return make(kind === 'time' ? 'Z0' : `Z${place}`, n, () => ({
          ...{ outcome, repaired_on: Date.UTC(year, month, 5) },
        }));
      });
    for (const threshold of [3, 4]) {
      const indicator = strict(model, threshold);
      const { queries, layerTimeZone } = planOf(indicator, request);
      const found = provenBy(tablesUpTo(1, width, 3 * threshold), {
        ...{ indicator, request },
        tablesOf: ([line = []]) =>
          answersOf(queries, [...rowsOf(2024, now), ...rowsOf(2023, line)], layerTimeZone),
      });
      expect(found).toEqual([]);
    }
  });
  test.each(['none', 'previous-year'] as const)(
    'protected, or empty: what is shown already said it, compared: %s',
    (compare) => {
      const request = byZone(4, { splitBy: byOutcome, compare });
      const indicator = strict(REPAIRS, 3);
      const plan = planOf(indicator, request);
      const befores = compare === 'none' ? [undefined] : [...tablesUpTo(1, 3, 4)];
      const states = new Map<string, Set<unknown>>();
      for (const counts of tablesUpTo(1, 3, 6))
        for (const before of befores) {
          const tables = [counts, ...(before ? [before] : [])].map(groupsOf);
          const input = { indicator, request, plan, tables, updatedAt: null, queriedAt: '' };
          const { seriesMasked, ...shown } = compute(input);
          const view = JSON.stringify(shown);
          states.set(view, (states.get(view) ?? new Set()).add(seriesMasked));
        }
      expect([...states].filter(([, found]) => found.size > 1)).toEqual([]);
      expect(new Set([...states.values()].flatMap((found) => [...found]))).toEqual(
        new Set([undefined, true]),
      );
    },
  );
  test('only the comparison protected: the columns of the period stay, without those of the year before', () => {
    const [now, before] = [[[9, 8, 0]], [[1, 1, 1]]].map(groupsOf) as [Table, Table];
    const request = byZone(4, { splitBy: byOutcome, compare: 'previous-year' });
    const result = resultOf(strict(REPAIRS, 3), request, { tables: [now, before] });
    expect(result).toMatchObject({ total: 17, previousTotal: 3 });
    expect(result).not.toHaveProperty('seriesMasked');
    expect(result.series?.map(({ key, points }) => [key, points])).toEqual(
      [
        ['o0', 9],
        ['o1', 8],
      ].map(([key, value]) => [
        key,
        [{ key: 'Z0', label: 'Z0', value, previous: null, previousMasked: true }],
      ]),
    );
  });
  test.each([null, 5])('no row at all is not a protected table, threshold %s', (disclosureThreshold) => {
    const request = byTime('quarter', { splitBy: byOutcome });
    const result = resultOf({ ...REPAIRS, disclosureThreshold }, request, { rows: [] });
    expect(result).toMatchObject({ total: 0, series: [] });
    expect(result).not.toHaveProperty('seriesMasked');
  });
  test('a crossed table without columns is still one, and says so', () => {
    const rows = make('Z0', 3, (rank) => ({ outcome: `o${rank}` }));
    const result = resultOf(strict(REPAIRS, 3), byZone(4, { splitBy: byOutcome }), { rows });
    expect(result).toMatchObject({ total: 3, split: { kind: 'dimension' }, series: [], seriesMasked: true });
    // Without a threshold, everything is shown.
    expect(resultOf(REPAIRS, byZone(4, { splitBy: byOutcome }), { rows }).series).toHaveLength(3);
  });
  test('counts before known ones, 2 × 2 up to 13, threshold 3', () => {
    const now = groupsOf([
      [9, 8],
      [7, 9],
    ]);
    const found = givenAway(tablesUpTo(2, 2, 13), {
      indicator: strict(REPAIRS, 3),
      request: byZone(4, { splitBy: byOutcome, compare: 'previous-year' }),
      tablesOf: (counts) => [now, groupsOf(counts)],
    });
    expect(found).toEqual([]);
  });
});

describe('every zone of a map', () => {
  // The rows of each zone: `few` for some of them, 10 to 49 for the others.
  const zones = (count: number, few: readonly number[] = []) =>
    Array.from({ length: count }, (_, i) => few[i] ?? 10 + ((i * 7) % 40));
  const tableOf = (counts: readonly number[]): Table =>
    counts.map((n, i) => ({ zone_code: `C${i}`, zone_name: `Zone ${i}`, n }));
  const every = byZone(MAX_ZONES + 1);
  const shown = (counts: readonly number[]) =>
    resultOf(strict(REPAIRS), every, { tables: [tableOf(counts)] });
  const hiddenIn = ({ points }: DataResult) => points.flatMap(({ key, masked }) => (masked ? [key] : []));

  test('2,000 of them, without any others, and their total', () => {
    const counts = zones(MAX_ZONES);
    const result = shown(counts);
    expect(byKey(result)).toEqual(Object.fromEntries(counts.map((n, i) => [`C${i}`, n])));
    expect(result.total).toBe(counts.reduce((sum, n) => sum + n, 0));
  });
  test('a single small one hides those that would give it away, and they come last', () => {
    const counts = zones(MAX_ZONES, [3]);
    const result = shown(counts);
    const hidden = hiddenIn(result);
    // The fifty zones of ten rows: equal ones go together.
    expect(new Set(hidden)).toEqual(
      new Set(['C0', ...counts.flatMap((n, i) => (n === 10 ? [`C${i}`] : []))]),
    );
    expect(result.points.slice(-hidden.length).map(({ key }) => key)).toEqual(hidden);
    expect(result.total).toBe(counts.reduce((sum, n) => sum + n, 0));
  });
  test('small ones that are enough together hide no other, and the total stays', () => {
    const result = shown(zones(800, [4, 6, 9]));
    expect(hiddenIn(result)).toEqual(['C0', 'C1', 'C2']);
    expect(result.totalMasked).toBeUndefined();
  });
  test('when nothing can protect them, neither they nor the total are shown', () => {
    const result = shown(zones(3, [1, 1, 1]));
    expect([hiddenIn(result).length, result.total, result.totalMasked]).toEqual([3, null, true]);
  });
  test('rows without a zone are one more group, and one zone too many is refused: never a part of them', () => {
    const table = tableOf(zones(MAX_ZONES));
    const none = { zone_code: null, zone_name: null, n: 12 };
    expect(resultOf(REPAIRS, every, { tables: [[...table, none]] }).points).toHaveLength(MAX_ZONES + 1);
    const more = tableOf(zones(MAX_ZONES + 2));
    expect(errorOf(() => resultOf(REPAIRS, every, { tables: [more] }))).toBe('refused: too-detailed');
  });
});

describe('the rows that a rate leaves out', () => {
  const rated = (failed: number, all: number, threshold = 5) => {
    const rows = [
      ...make('A', all, (rank) => ({ outcome: rank < failed ? 'failed' : 'fixed' })),
      ...make('B', 100, (rank) => ({ outcome: rank < 50 ? 'failed' : 'fixed' })),
    ];
    return resultOf(strict(FAILURE_RATE, threshold), byZone(5), { rows }).points.find(
      ({ key }) => key === 'A',
    );
  };
  test.each([
    [198, 200, true],
    [196, 200, true],
    [195, 200, undefined],
    [200, 200, undefined],
    [0, 200, undefined],
  ])('%i of %i, threshold 5: masked is %s', (failed, all, masked) => {
    expect(rated(failed, all)?.masked).toBe(masked);
  });
  test('they are judged when the numerator only adds a condition to the denominator', () => {
    const rows = make('A', 200, (rank) => ({ outcome: rank < 198 ? 'failed' : 'fixed' }));
    const maskedWith = (some: string, all: string) => {
      const measure: Indicator['measure'] = {
        ...{ kind: 'rate', per: 100 },
        numerator: { kind: 'count', where: some },
        denominator: { kind: 'count', where: all },
      };
      const indicator = strict({ ...FAILURE_RATE, measure }, 5);
      const plan = planOf(indicator, alone);
      const tables = [[{ n: 198 }], [{ n: rows.length }]];
      const input = { indicator, request: alone, plan, tables, updatedAt: null, queriedAt: '' };
      return compute(input).totalMasked;
    };
    expect(maskedWith("parts = 1 AND outcome = 'failed'", 'parts = 1')).toBe(true);
    expect(maskedWith('parts = 1', 'parts = 1')).toBe(true);
    expect(maskedWith("parts = 1 AND zone_code = 'A' OR outcome = 'failed'", 'parts = 1')).toBe(undefined);
    expect(maskedWith("outcome = 'failed'", 'parts = 1')).toBe(undefined);
  });
  test('they are judged in each cell too', () => {
    const rows = ['A', 'B', 'C'].flatMap((zone, i) =>
      [0, 1, 2].flatMap((quarter) =>
        make(zone, 100 + 10 * i + 20 * quarter, (rank) => ({
          outcome: rank < (i === 0 && quarter === 0 ? 98 : 50) ? 'failed' : 'fixed',
          repaired_on: Date.UTC(2024, 1 + 3 * quarter, 1),
        })),
      ),
    );
    const splitBy = { kind: 'time', unit: 'quarter' } as const;
    const { points, series = [] } = resultOf(strict(FAILURE_RATE, 5), byZone(5, { splitBy }), { rows });
    expect(points.some(({ masked }) => masked)).toBe(false);
    const masked = series.map((one) => one.points.filter((point) => point.masked).map(({ key }) => key));
    expect(masked[0]).toContain('A');
    expect(masked.map((keys) => keys.length).toSorted()).toEqual([0, 0, 2, 2]);
  });
});

test('a masked comparison says so, a missing one does not', () => {
  const rows = [
    ...make('A', 40),
    ...make('B', 30),
    ...make('A', 2, () => ({ repaired_on: Date.UTC(2023, 5, 1) })),
  ];
  const { points, previousTotalMasked } = resultOf(strict(REPAIRS), byZone(5, { compare: 'previous-year' }), {
    rows,
  });
  expect(points).toEqual([
    { key: 'A', label: 'A', value: 40, previous: null, previousMasked: true },
    { key: 'B', label: 'B', value: 30, previous: 0 },
  ]);
  expect(previousTotalMasked).toBe(true);
  // February has 29 days, compared with those before it: more periods on one side than on the other.
  const period = { kind: 'between', from: '2024-02-15', to: '2024-03-14' } as const;
  const uneven = resultOf(strict(REPAIRS), byTime('month', { compare: 'previous-period', period }), { rows });
  for (const point of uneven.points) expect(point.previousMasked).toBe(undefined);
});

describe('spread', () => {
  const spread = true;
  const waits = (...all: number[]) => make('A', all.length, (rank) => ({ wait_min: all[rank] as number }));
  test('five percentiles, never the least nor the greatest', () => {
    const rows = waits(...Array.from({ length: 101 }, (_, rank) => rank));
    const [point] = resultOf(WAIT_TIME, byZone(3, { spread }), { rows }).points;
    expect(point?.spread).toEqual({
      ...{ low: close(5), q1: close(25), median: close(50), q3: close(75), high: close(95) },
    });
  });
  test.each([
    [4, null, false],
    [5, null, true],
    // The mean and five percentiles of six values give each of them.
    [6, 3, false],
    [7, 3, true],
    [9, 10, false],
    [10, 10, true],
  ])('%i values, threshold %s: %s', (count, threshold, shown) => {
    const rows = [
      ...waits(...Array.from({ length: count }, (_, rank) => rank)),
      ...make('B', 40, (rank) => ({ wait_min: rank })),
    ];
    const indicator = { ...WAIT_TIME, disclosureThreshold: threshold };
    const points = resultOf(indicator, byZone(3, { spread }), { rows }).points;
    const point = points.find(({ key }) => key === 'A');
    expect(point?.spread !== undefined).toBe(shown);
    // Alone, without `withPageThreshold`, a zone of 6 stays there without its spread: it has 3 to 6 rows.
    expect(point?.masked).toBe(count < (threshold ?? 0) ? true : undefined);
  });
  test('by the layer and from the rows, the same to 1e-9', () => {
    for (const indicator of [WAIT_TIME, PARTS, WAIT_P90])
      for (const request of [byZone(7, { spread }), byTime('quarter', { spread })]) {
        const [byLayer, fromRows] = [layer, withoutPercentiles].map(
          (some) => resultOf(indicator, request, { layer: some }).points,
        );
        expect(byLayer?.some((point) => point.spread)).toBe(true);
        for (const [rank, { spread: found, value }] of (byLayer ?? []).entries()) {
          const other = fromRows?.[rank];
          expect(value).toEqual(close(other?.value as number));
          expect(Object.values(found ?? {})).toEqual(Object.values(other?.spread ?? {}).map(close));
        }
      }
  });
  test('the others have none, whoever computes them, and the values are those without a spread', () => {
    for (const some of [layer, withoutPercentiles]) {
      const { points } = resultOf(WAIT_TIME, byZone(3, { spread }), { layer: some });
      expect(points.map((point) => point.spread !== undefined)).toEqual([true, true, false]);
      const expected = resultOf(WAIT_TIME, byZone(3)).points.map(({ value }) => close(value as number));
      expect(points.map(({ value }) => value)).toEqual(expected);
    }
  });
  test('two labels of one code: percentiles of the layer cannot be merged', () => {
    const rows = [
      ...make('A', 9, () => ({ zone_name: 'one' })),
      ...make('A', 8, () => ({ zone_name: 'two' })),
    ];
    const [point] = resultOf(WAIT_TIME, byZone(3, { spread }), { rows }).points;
    expect(point).toEqual({ key: 'A', label: 'one', value: 5 });
  });
  test('percentiles that are not in order are not read', () => {
    const request = byZone(3, { spread });
    const row = { zone_code: 'A', zone_name: 'A', n: 9, c: 9, s: 9, p05: 1, p25: 2, p50: 3, p75: 4 };
    const read = (p95: number | null) => resultOf(WAIT_TIME, request, { tables: [[{ ...row, p95 }]] });
    expect(read(5).points[0]?.spread?.high).toBe(5);
    expect(errorOf(() => read(3))).toBe('unexpected');
    expect(errorOf(() => read(null))).toBe('unexpected');
  });
});

describe('a period under way', () => {
  test('the year so far, on 14 March, against the same days of the year before', () => {
    const rows = [
      ...make('A', 3, () => ({ repaired_on: Date.UTC(2025, 2, 14) })),
      ...make('A', 2, () => ({ repaired_on: Date.UTC(2024, 2, 14) })),
      ...make('A', 9, () => ({ repaired_on: Date.UTC(2024, 2, 15) })),
    ];
    const request = byZone(3, { compare: 'previous-year', period: { kind: 'year', year: 2025 } });
    const result = resultOf(REPAIRS, request, { rows, scope: { ...scope, today: '2025-03-14' } });
    expect(result).toMatchObject({ provisional: true, period: { from: '2025-01-01', to: '2025-03-14' } });
    // What it is compared with is as short, and the result says so.
    expect(result.previousPeriod).toEqual({ from: '2024-01-01', to: '2024-03-14' });
    expect(result.points).toEqual([{ key: 'A', label: 'A', value: 3, previous: 2 }]);
  });
  test('the last complete year is not provisional', () => {
    const period = { kind: 'last-complete', unit: 'year' } as const;
    expect(resultOf(REPAIRS, byZone(3, { period }))).not.toHaveProperty('provisional');
  });
});

describe('what an indicator with a threshold tells besides its values', () => {
  const T = 5;
  const failing = (zone: string, count: number, failures: number) =>
    make(zone, count, (rank) => ({ outcome: rank < failures ? 'failed' : 'fixed' }));
  test('the order of the rates does not follow the number of rows once a group is hidden', () => {
    const rows = [
      ...failing('A', 40, 10),
      ...failing('B', 30, 15),
      ...failing('C', 12, 2),
      ...failing('D', 13, 9),
    ];
    const keys = (one: Indicator) => resultOf(one, byZone(7), { rows }).points.map(({ key }) => key);
    expect(shown(resultOf(strict(FAILURE_RATE, T), byZone(7), { rows }))).toEqual([
      ...[
        ['B', 50],
        ['A', 25],
      ],
      ...['C', 'D'].map((key) => [key, 'masked']),
    ]);
    // Without a threshold, or with nothing to hide, the largest zones first.
    expect(keys(FAILURE_RATE)).toEqual(['A', 'B', 'D', 'C']);
    expect(keys(strict(FAILURE_RATE, 2))).toEqual(['A', 'B', 'D', 'C']);
  });
  test('hidden groups are in the order of their labels', () => {
    const rows = [
      ...make('1', 2, () => ({ zone_name: 'Verger' })),
      ...make('2', 4, () => ({ zone_name: 'Écluse' })),
      ...make('3', 3, () => ({ zone_name: 'Moulin' })),
      ...make('4', 30),
    ];
    expect(shown(resultOf(strict(REPAIRS, T), byZone(7), { rows })).map(([key]) => key)).toEqual([
      ...['4', '2', '3', '1'],
    ]);
  });
  test('the order of the columns of a table does not tell which one has the most rows', () => {
    const counts = [
      [10, 2, 30, 12],
      [11, 20, 40, 13],
      [12, 21, 50, 14],
    ];
    const rows = counts.flatMap((line, i) =>
      line.flatMap((count, j) => make(`Z${i}`, count, () => ({ outcome: `o${j}` }))),
    );
    const request = byZone(7, { splitBy: { ...byOutcome, limit: 7 } });
    const keysOf = (one: Indicator) => resultOf(one, request, { rows }).series?.map(({ key }) => key);
    expect(keysOf(strict(REPAIRS, T))).toEqual(['o0', 'o1', 'o2', 'o3']);
    expect(keysOf(REPAIRS)).toEqual(['o2', 'o1', 'o3', 'o0']);
  });
  test('whether a zone has a spread does not tell that it has few rows: it is hidden', () => {
    const rows = [...make('A', 6), ...make('B', 7), ...make('C', 30), ...make('D', 40)];
    // The threshold of the page contains that of the spread.
    const [ofPage = WAIT_TIME] = withPageThreshold([{ indicator: strict(WAIT_TIME, T), spread: true }]);
    const { points, disclosureThreshold } = resultOf(ofPage, byZone(7, { spread: true }), { rows });
    expect(disclosureThreshold).toBe(7);
    for (const { masked, spread } of points) expect(masked === true).toBe(spread === undefined);
    expect(points.map(({ masked }) => masked === true)).toEqual([false, false, true, true]);
    // Nothing changes when it is not asked for.
    expect(shown(resultOf(strict(WAIT_TIME, T), byZone(7), { rows }))).toHaveLength(4);
    expect(resultOf(strict(WAIT_TIME, T), byZone(7), { rows }).points.some(({ masked }) => masked)).toBe(
      false,
    );
  });
});
