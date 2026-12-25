import { describe, expect, test } from 'vitest';
import { byMonth, groups, masked, resultOf } from '../charts/testing/index.ts';
import {
  type DataPoint,
  type DataResult,
  dataResultSchema,
  type Entity,
  type Indicator,
} from '../schema/index.ts';
import { protect, type Shown, type Zones } from './protect.ts';
import { FAILURE_RATE, FAILURES, MINUTES, REGION_OF, REPAIRS } from './testing/index.ts';
import { withPageThreshold } from './threshold.ts';

const free = (indicator: Indicator): Indicator => ({ ...indicator, disclosureThreshold: null });
const NONE = { grouping: { kind: 'none' }, points: [] } as const;
const ZONE = { kind: 'dimension', dimension: 'zone', name: 'Zone' } as const;
const KIND = { kind: 'dimension', dimension: 'kind', name: 'Type' } as const;
const YEAR = { from: '2020-01-01', to: '2020-12-31' };
const QUARTER_1 = { from: '2020-01-01', to: '2020-03-31' };
const thresholdOf = ({ disclosureThreshold }: Indicator): Partial<DataResult> =>
  disclosureThreshold === null ? {} : { disclosureThreshold };
const block = (indicator: Indicator, changes: Partial<DataResult>, entity: Entity | null = null): Shown => ({
  indicator,
  entity,
  result: resultOf({
    ...{ period: YEAR, additivity: indicator.additivity, unit: indicator.unit },
    ...thresholdOf(indicator),
    ...changes,
  }),
});
const figure = (indicator: Indicator, total: number | null, changes: Partial<DataResult> = {}) =>
  block(indicator, {
    ...{ ...NONE, points: [] },
    total,
    ...(total === null ? { totalMasked: true } : {}),
    ...changes,
  });
const zones = (values: Record<string, number | null>, others?: number): DataPoint[] => [
  ...Object.entries(values).map(([key, value]) =>
    value === null ? masked(key) : { key, label: key, value },
  ),
  ...(others === undefined ? [] : [{ key: '__others__', label: 'Autres', value: others }]),
];
/** What was masked, by block, as `added` tells it. The results must agree with it, and with the schema. */
function maskedIn(page: Record<string, Shown>, zonings: readonly Zones[] = []) {
  const indicators = withPageThreshold(
    Object.values(page).map(({ indicator }) => ({ indicator, spread: false })),
  );
  const shown = new Map(
    Object.entries(page).map(([id, one], i) => {
      const indicator = indicators[i] as Indicator;
      return [id, { ...one, indicator, result: { ...one.result, ...thresholdOf(indicator) } }];
    }),
  );
  const { results, added } = protect(shown, zonings);
  expect([...results.keys()]).toEqual([...shown.keys()]);
  const found = Object.fromEntries(added.map(({ block, keys }) => [block, keys]));
  for (const [id, { result }] of shown) {
    const after = results.get(id) as DataResult;
    expect(dataResultSchema.parse(after)).toEqual(after);
    if (!found[id]) expect(after).toBe(result);
  }
  // A second time, nothing more. The order of the blocks does not matter.
  const again = new Map(
    [...shown].map(([id, one]) => [id, { ...one, result: results.get(id) as DataResult }]),
  );
  expect(protect(again, zonings)).toEqual({ results, added: [], unchecked: [] });
  const reversed = protect(new Map([...shown].reverse()), zonings);
  expect(new Map([...reversed.results].reverse())).toEqual(results);
  return found;
}

describe('a page whose blocks were computed with several thresholds', () => {
  const at = (threshold: number | null) => ({ ...REPAIRS, disclosureThreshold: threshold });
  const points = zones({ A: 40, B: 30, C: 20 });
  test('the others are masked whole, and told', () => {
    const page = new Map([
      ['strict', figure(at(11), 400)],
      ['low', block({ ...FAILURES, disclosureThreshold: 5 }, { points, total: 90 })],
      ['none', block({ ...MINUTES, disclosureThreshold: null }, { points, total: 90 })],
    ]);
    const { results, unchecked } = protect(page);
    expect(unchecked).toEqual(['low', 'none']);
    expect(results.get('strict')).toBe(page.get('strict')?.result);
    for (const id of unchecked)
      expect(results.get(id)).toMatchObject({
        ...{ total: null, totalMasked: true },
        points: ['A', 'B', 'C'].map((key) => ({ key, value: null, masked: true })),
      });
  });
  test('what counts is the threshold of the computation, not that of the indicator given with it', () => {
    const own = { ...figure(at(null), 400), indicator: at(5) };
    expect(protect(new Map([['late', own]])).unchecked).toEqual(['late']);
    // A spread was computed: 7 is the least for all.
    const spread = { low: 1, q1: 2, median: 3, q3: 4, high: 5 };
    const [first, ...others] = points as [DataPoint, ...DataPoint[]];
    const box = block(at(5), { points: [{ ...first, spread }, ...others], total: 90 });
    const page = new Map([
      ['box', box],
      ['count', figure(at(5), 90)],
    ]);
    expect(protect(page).unchecked).toEqual(['box', 'count']);
  });
  test('a typed table has none, and another layer has its own', () => {
    const elsewhere = {
      ...at(null),
      source: { ...REPAIRS.source, layerUrl: 'https://portal.example/other/0' },
    };
    const page = new Map([
      ['strict', figure(at(11), 400)],
      ['typed', figure(at(null), 3, { typed: true })],
      ['elsewhere', figure(elsewhere, 3)],
    ]);
    expect(protect(page)).toMatchObject({ added: [], unchecked: [] });
  });
  test('one layer has several addresses', () => {
    const url = (layerUrl: string, one = REPAIRS) => ({ ...one, source: { layerUrl, label: 'Atelier' } });
    const service = 'https://portal.example/server/rest/services/Repairs';
    const zone = (code: string) => ({ entity: { level: 'zone', code } });
    const two = {
      a: block(url(`${service}/FeatureServer/0`), { points: zones({ C: 40, A: null, B: null }), total: 60 }),
      b: { ...figure(url(`${service.toUpperCase()}/MapServer/0/`), 12), ...zone('A') },
    };
    expect(maskedIn(two)).toEqual({ b: ['*'] });
  });
});

describe('one cell in several blocks', () => {
  test('nothing changes without a threshold on the page', () => {
    const page = { a: figure(free(REPAIRS), 3), b: figure(free(FAILURES), 1) };
    expect(maskedIn(page)).toEqual({});
  });

  test('a zone masked in a block is masked in the others', () => {
    const points = zones({ C: 40, D: 12, A: null, B: null });
    const all = zones({ C: 40, D: 12, B: 6, A: 5 });
    const page = { a: block(REPAIRS, { points, total: 63 }), b: block(REPAIRS, { points: all, total: 63 }) };
    expect(maskedIn(page)).toEqual({ b: ['A', 'B'] });
  });

  test('the figure of a zone is the point of this zone', () => {
    const entity = { level: 'zone', code: 'A' };
    const page = {
      a: block(REPAIRS, { points: zones({ C: 40, A: null, B: null }), total: 60 }),
      b: { ...figure(REPAIRS, 12), entity },
    };
    expect(maskedIn(page)).toEqual({ b: ['*'] });
  });

  test('a zone of a region is the same zone alone', () => {
    const page = {
      a: block(
        REPAIRS,
        { points: zones({ C: 40, A: null, B: null }), total: 60 },
        { level: 'region', code: 'R' },
      ),
      b: { ...figure(REPAIRS, 12), entity: { level: 'zone', code: 'A' } },
    };
    expect(maskedIn(page)).toEqual({ b: ['*'] });
  });

  test('a condition on one value is the group of this value', () => {
    const outcome = { id: 'outcome', name: 'Issue', field: 'outcome', zoning: null };
    const repairs = { ...REPAIRS, dimensions: [...REPAIRS.dimensions, outcome] };
    const grouping = { kind: 'dimension', dimension: 'outcome', name: 'Issue' } as const;
    const points = zones({ done: 40, failed: null, lost: null });
    const page = { a: block(repairs, { grouping, points, total: 52 }), b: figure(free(FAILURES), 8) };
    expect(maskedIn(page)).toEqual({ b: ['*'] });
  });

  test('a comparison masked on one side is the value of another block', () => {
    const compared = { compare: 'previous-year', previousTotal: null, previousTotalMasked: true } as const;
    const page = {
      a: figure(REPAIRS, 40, { ...compared, period: { from: '2021-01-01', to: '2021-12-31' } }),
      b: figure(REPAIRS, 30),
    };
    expect(maskedIn(page)).toEqual({ b: ['*'] });
    const opposite = {
      a: figure(REPAIRS, 40, {
        ...compared,
        previousTotal: 30,
        period: { from: '2021-01-01', to: '2021-12-31' },
      }),
      b: figure(REPAIRS, null),
    };
    delete opposite.a.result.previousTotalMasked;
    expect(maskedIn(opposite)).toEqual({ a: ['previous:*'] });
  });

  test('other rows are other cells', () => {
    const elsewhere = {
      ...REPAIRS,
      source: { ...REPAIRS.source, layerUrl: 'https://portal.example/other/0' },
    };
    const page = {
      a: figure(REPAIRS, null),
      layer: figure(elsewhere, 40),
      period: figure(REPAIRS, 40, { period: { from: '2019-01-01', to: '2019-12-31' } }),
      condition: figure({ ...REPAIRS, where: "kind = 'x' OR kind = 'y'" }, 40),
      date: figure({ ...REPAIRS, date: null }, 90, { period: null }),
    };
    expect(maskedIn(page)).toEqual({});
  });

  test('a typed table belongs to its author', () => {
    const page = { a: figure(REPAIRS, 40), b: figure(REPAIRS, 3, { typed: true }) };
    expect(maskedIn(page)).toEqual({});
  });
});

describe('the strictest threshold of the page', () => {
  test('a count without a threshold follows that of a rate', () => {
    const rate = figure(FAILURE_RATE, null);
    expect(maskedIn({ rate, count: figure(free(FAILURES), 3) })).toEqual({ count: ['*'] });
  });
  test('it holds for the counts of other rows too, and not for zeros', () => {
    const strict = { ...REPAIRS, disclosureThreshold: 11 };
    const points = zones({ A: 40, B: 30, C: 9, D: 0 });
    const page = { a: figure(strict, 400), b: block(FAILURES, { points, total: 79 }) };
    // The smallest of the others goes with it.
    expect(maskedIn(page)).toEqual({ b: ['B', 'C'] });
  });
  test('neither the mean, nor the sum, nor the values of a few rows are shown', () => {
    const mean: Indicator = {
      ...free(REPAIRS),
      measure: { kind: 'mean', field: 'minutes' },
      additivity: 'ratio',
    };
    const sum: Indicator = { ...free(REPAIRS), measure: { kind: 'sum', field: 'minutes' } };
    const median: Indicator = {
      ...free(REPAIRS),
      measure: { kind: 'percentile', field: 'minutes', percentile: 0.5 },
      additivity: 'none',
    };
    const page = {
      count: figure(REPAIRS, null),
      mean: figure(mean, 40),
      sum: figure(sum, 120),
      median: figure(median, 38),
    };
    expect(maskedIn(page)).toEqual({ mean: ['*'], sum: ['*'], median: ['*'] });
    // A sum and its mean give the number of values.
    expect(maskedIn({ other: figure(FAILURES, 50), mean: page.mean, sum: page.sum })).toEqual({
      mean: ['*'],
      sum: ['*'],
    });
    const many = figure(sum, 4000);
    expect(maskedIn({ other: figure(FAILURES, 50), mean: page.mean, sum: many })).toEqual({});
  });
});

describe('groups and periods', () => {
  test('a hidden month does not come back from its quarter', () => {
    const months = byMonth([40, null, 38], { period: QUARTER_1, total: null, totalMasked: true });
    months.points[1] = { ...masked('2020-02') };
    const page = {
      months: { ...block(REPAIRS, {}), result: months },
      quarter: figure(REPAIRS, 81, { period: QUARTER_1 }),
    };
    const { results, added } = protect(new Map(Object.entries(page)));
    const { points, totalMasked } = results.get('months') as DataResult;
    const unknowns = [totalMasked, ...points.map((point) => point.masked)].filter(Boolean);
    expect(unknowns.length).toBeGreaterThanOrEqual(2);
    expect(added).not.toEqual([]);
    // The quarter is the total that the months hide.
    expect(maskedIn(page)).toEqual({ quarter: ['*'] });
    // One figure for each month: the smallest of the others goes, not the quarter.
    const month = (total: number | null, key: string, last: number) =>
      figure(REPAIRS, total, { period: { from: `2020-${key}-01`, to: `2020-${key}-${last}` } });
    const figures = { a: month(40, '01', 31), b: month(null, '02', 29), c: month(38, '03', 31) };
    expect(maskedIn({ ...figures, quarter: page.quarter })).toEqual({ c: ['*'] });
  });

  test('periods that overlap give nothing, unless their difference is small', () => {
    const until = (month: string, days: number) => ({ from: '2020-01-01', to: `2020-${month}-${days}` });
    const page = (total: number) => ({
      a: figure(REPAIRS, 50, { period: until('06', 30) }),
      b: figure(REPAIRS, total, { period: until('07', 31) }),
      c: figure(REPAIRS, 70, { period: { from: '2020-03-01', to: '2020-09-30' } }),
    });
    expect(maskedIn(page(60))).toEqual({});
    // Two repairs in July.
    expect(maskedIn(page(52))).toEqual({ b: ['*'] });
  });

  test('two lists cut at different ranks do not give a zone that one of them hides', () => {
    // C, D and E together, then D and E: C is the difference.
    const few = block(REPAIRS, { points: zones({ A: 50, B: 40 }, 19), total: 109 });
    const more = block(REPAIRS, { points: zones({ A: 50, B: 40, C: 16 }, 3), total: 109 });
    expect(maskedIn({ few, more })).toEqual({ more: ['C', '__others__'] });
    const hidden = block(REPAIRS, {
      points: zones({ A: 50, B: 40, C: null, D: null }),
      total: null,
      totalMasked: true,
    });
    const cut = block(REPAIRS, { points: zones({ A: 50, B: 40, C: 16 }, 9), total: 115 });
    // Without its total, the first list may lack a zone: what is left is not D alone.
    expect(maskedIn({ hidden, cut })).toEqual({ cut: ['*', 'C'] });
  });

  test('two equations together', () => {
    // A + B = 20 in the year, by zone; by kind and zone, A and B are each cut in two.
    const series = [
      { key: 'x', label: 'x', points: zones({ A: null, B: null }) },
      { key: 'y', label: 'y', points: zones({ A: null, B: 7 }) },
    ];
    const crossed = block(REPAIRS, { points: zones({ A: 12, B: 15 }), total: 27, split: KIND, series });
    // B in x is 8, so A in x is 1.
    const kinds = block(REPAIRS, { grouping: KIND, points: zones({ x: 9, y: 18 }), total: 27 });
    const found = maskedIn({ crossed, kinds });
    expect(found.crossed).toContain('y/B');
  });

  test('several masked counts, too small together', () => {
    const points = zones({ A: 40, B: 12, C: null, D: null });
    expect(maskedIn({ list: block(REPAIRS, { points, total: 55 }) })).toEqual({ list: ['B'] });
    expect(maskedIn({ list: block(REPAIRS, { points, total: 65 }) })).toEqual({});
  });

  test('distinct values do not add up', () => {
    const distinct: Indicator = {
      ...REPAIRS,
      measure: { kind: 'distinct', field: 'bike' },
      additivity: 'none',
    };
    const page = {
      list: block(distinct, { points: zones({ A: 40, B: null }), total: null, totalMasked: true }),
      other: figure(distinct, 40, { period: QUARTER_1 }),
    };
    expect(maskedIn(page)).toEqual({});
  });
});

describe('rates', () => {
  test('a rate beside its denominator gives its numerator', () => {
    const failures = block(FAILURES, { points: zones({ C: 20, A: null, B: null }), total: 35 });
    const repairs = block(REPAIRS, { points: zones({ C: 100, B: 60, A: 50 }), total: 210 });
    const rates = block(free(FAILURE_RATE), { points: zones({ C: 20, B: 15, A: 12 }), total: 100 / 6 });
    expect(maskedIn({ failures, repairs, rates })).toEqual({ rates: ['A', 'B'] });
    expect(maskedIn({ repairs, rates: { ...rates, indicator: FAILURE_RATE } })).toEqual({});
    // 2 of 50.
    const low = block(free(FAILURE_RATE), { points: zones({ C: 20, B: 15, A: 4 }), total: 1500 / 105 });
    expect(maskedIn({ repairs, low }).low).toEqual(expect.arrayContaining(['A']));
  });

  test('an empty group of a crossed table does not give a numerator that no block shows', () => {
    // Failures among repairs: A 9/221 and 0/0, B 2/64 and 4/114.
    const at3 = (indicator: Indicator): Indicator => ({ ...indicator, disclosureThreshold: 3 });
    const share = (some: number, all: number) => (100 * some) / all;
    const byZone = block(at3(FAILURE_RATE), {
      points: zones({ A: share(9, 221), B: share(6, 178) }),
      total: share(15, 399),
    });
    const byKind = block(at3(FAILURE_RATE), {
      ...{ grouping: KIND, total: share(15, 399) },
      points: zones({ x: share(11, 285), y: share(4, 114) }),
    });
    const crossed = block(at3(REPAIRS), {
      ...{ points: zones({ A: 221, B: 178 }), total: 399, split: KIND },
      series: [
        { key: 'x', label: 'x', points: zones({ A: 221, B: 64 }) },
        { key: 'y', label: 'y', points: zones({ A: 0, B: 114 }) },
      ],
    });
    expect(maskedIn({ byZone, byKind, crossed })).not.toEqual({});
    // One of the two rates alone gives nothing.
    expect(maskedIn({ byZone, crossed })).toEqual({});
    expect(maskedIn({ byKind, crossed })).toEqual({});
    // The number of repairs in each group of both is not on this page: a known limit.
    const counts = block(at3(REPAIRS), { points: zones({ A: 221, B: 178 }), total: 399 });
    const kinds = block(at3(REPAIRS), { grouping: KIND, points: zones({ x: 285, y: 114 }), total: 399 });
    expect(maskedIn({ byZone, byKind, counts, kinds })).toEqual({});
  });

  test('nothing changes when both terms are shown', () => {
    const page = {
      rate: figure(FAILURE_RATE, 20),
      failures: figure(FAILURES, 20),
      repairs: figure(REPAIRS, 100),
    };
    expect(maskedIn(page)).toEqual({});
  });

  test('what a rate leaves out is a count too', () => {
    const page = { rate: figure(free(FAILURE_RATE), 98), repairs: figure(REPAIRS, 100) };
    expect(maskedIn(page)).toEqual({ rate: ['*'] });
  });

  test('a masked rate is not computed again from its terms', () => {
    const page = {
      rate: figure(FAILURE_RATE, null),
      failures: figure(FAILURES, 20),
      repairs: figure(REPAIRS, 100),
    };
    expect(maskedIn(page)).toEqual({ failures: ['*'] });
  });

  test('a zero gives a masked rate without any denominator', () => {
    const rate = block(FAILURE_RATE, { points: zones({ C: 20, A: null, B: null }), total: 10 });
    const failures = block(FAILURES, { points: zones({ C: 20, B: 6, A: 0 }), total: 26 });
    expect(maskedIn({ rate, failures }).failures).toContain('A');
    // All of them failed, or none.
    for (const total of [0, 100]) {
      const all = block(FAILURE_RATE, { points: zones({ A: null, B: null }), total });
      expect(maskedIn({ all })).toEqual({ all: ['*'] });
    }
    // Zeros beside masked rates leave the total to a single zone.
    const last = block(FAILURE_RATE, {
      points: zones({ C: 0, D: 0, A: null }),
      total: null,
      totalMasked: true,
    });
    const counts = block(REPAIRS, { points: zones({ C: 50, D: 40, A: 8 }), total: 98 });
    const found = maskedIn({ last, counts, total: figure(FAILURES, 7) });
    expect(found).toEqual({ total: ['*'] });
  });

  test('a rate of nothing says that there is nothing', () => {
    const rate = block(free(FAILURE_RATE), {
      points: [...zones({ C: 20, B: 15, D: 10 }), { key: 'A', label: 'A', value: null }],
      total: 18,
    });
    const repairs = block(REPAIRS, { points: zones({ C: 60, B: null, D: null }), total: 100 });
    expect(maskedIn({ rate, repairs })).toEqual({ rate: ['B', 'D'] });
  });

  test('a rate of 1/7 has a denominator of 7, 14, 21…', () => {
    // A and B: 7a + 13b = 20, so 7 and 13, and 1 of 7.
    const points = zones({ A: 100 / 7, B: 500 / 13 });
    const rate = block(free(FAILURE_RATE), { points, total: 30 });
    expect(maskedIn({ rate, repairs: figure(REPAIRS, 20) })).toHaveProperty('rate');
  });

  test('a numerator that is not a part of the denominator', () => {
    const perVisit: Indicator = {
      ...free(FAILURE_RATE),
      measure: {
        kind: 'rate',
        numerator: { kind: 'sum', field: 'parts' },
        denominator: { kind: 'count' },
        per: 1,
      },
    };
    const page = { rate: figure(perVisit, 2.5), repairs: figure(REPAIRS, 40) };
    expect(maskedIn(page)).toEqual({});
    expect(maskedIn({ ...page, repairs: figure(REPAIRS, null) })).toEqual({ rate: ['*'] });
  });
});

describe('the terms of a rate that is shown', () => {
  const rates = (A: number, total: number) =>
    block(FAILURE_RATE, { points: zones({ A, B: null }), total: total * 100 });
  test('each of them is 0, or not small', () => {
    // Five failures at least in A: one in B.
    expect(maskedIn({ all: figure(REPAIRS, 12), rates: rates(50, 6 / 12) })).not.toEqual({});
    expect(maskedIn({ all: figure(REPAIRS, 14), rates: rates(50, 7 / 14) })).toEqual({});
    // Five repairs at least without a failure in A: one in B.
    expect(maskedIn({ all: figure(REPAIRS, 36), rates: rates(500 / 6, 30 / 36) })).not.toEqual({});
  });
});

describe('what a mask changes', () => {
  test('the value, its comparison and its spread, then its rank', () => {
    const spread = { low: 1, q1: 2, median: 3, q3: 4, high: 5 };
    const points: DataPoint[] = groups(3, 40, 6, 30).map((point) => ({ ...point, previous: 20, spread }));
    // The least with a spread.
    const at7 = { ...REPAIRS, disclosureThreshold: 7 };
    const page = new Map([
      ['a', block(at7, { points, total: 79, compare: 'previous-year', previousTotal: 80 })],
      ['b', figure(at7, 50, { period: QUARTER_1 })],
    ]);
    const { results, added } = protect(page);
    expect(added).toEqual([{ block: 'a', keys: ['G0', 'G2'] }]);
    expect(results.get('a')?.points).toEqual([
      points[1],
      points[3],
      { key: 'G0', label: 'Zone 0', value: null, previous: null, masked: true },
      { key: 'G2', label: 'Zone 2', value: null, previous: null, masked: true },
    ]);
    // The input is left as it was.
    expect(page.get('a')?.result.points).toEqual(points);
  });

  test('a comparison alone, and a total with its comparison', () => {
    const compared = { compare: 'previous-year', previousTotal: 3 } as const;
    const { results, added } = protect(
      new Map([
        ['a', figure(REPAIRS, 40, compared)],
        ['b', figure(REPAIRS, 50, { period: QUARTER_1 })],
        ['c', figure(FAILURES, 3, { ...compared, previousTotal: 40 })],
      ]),
    );
    expect(added).toEqual([
      { block: 'a', keys: ['previous:*'] },
      { block: 'c', keys: ['*'] },
    ]);
    expect(results.get('a')).toMatchObject({ total: 40, previousTotal: null, previousTotalMasked: true });
    expect(results.get('c')).toMatchObject({
      ...{ total: null, totalMasked: true },
      ...{ previousTotal: null, previousTotalMasked: true },
    });
  });

  test('periods keep their order; series follow the points, those that are hidden last', () => {
    const quarter = (values: number[]): DataPoint[] =>
      values.map((value, i) => ({ key: `2020-0${i + 1}`, label: `${i}`, value }));
    const series = [
      { key: 'x', label: 'x', points: quarter([2, 1, 4]) },
      { key: 'y', label: 'y', points: quarter([20, 30, 40]) },
      { key: 'z', label: 'z', points: quarter([50, 60, 70]) },
    ];
    const months = block(REPAIRS, {
      ...{ grouping: { kind: 'time', unit: 'month' }, period: QUARTER_1, split: KIND, series },
      ...{ points: quarter([72, 91, 114]), total: 277 },
    });
    const { results } = protect(
      new Map([
        ['a', months],
        ['b', figure(REPAIRS, 500)],
      ]),
    );
    const after = results.get('a') as DataResult;
    expect(after.points.map(({ key }) => key)).toEqual(['2020-01', '2020-02', '2020-03']);
    expect(after.series?.map(({ key }) => key)).toEqual(['z', 'x', 'y']);
    expect(after.series?.[1]?.points.every(({ masked }) => masked)).toBe(true);
    expect(dataResultSchema.safeParse(after).success).toBe(true);
  });

  test('values divided by a number of the zoning follow their count', () => {
    const points = zones({ C: 4, B: 3.1, A: 2.2 });
    const perHead = block(REPAIRS, { points, total: 3, additivity: 'ratio', unit: 'pour 1 000' });
    const counts = block(REPAIRS, { points: zones({ C: 40, B: null, A: null }), total: 60 });
    expect(maskedIn({ perHead, counts })).toEqual({ perHead: ['A', 'B'] });
    // They stand for the count itself, for a reader who knows the zones.
    const half = (total: number | null, from: string, to: string) =>
      figure(REPAIRS, total, { period: { from, to } });
    const page = {
      first: half(null, '2020-01-01', '2020-06-30'),
      second: half(30, '2020-07-01', '2020-12-31'),
      year: figure(REPAIRS, 3, { additivity: 'ratio', unit: 'pour 1 000' }),
    };
    expect(maskedIn(page)).toEqual({ second: ['*'] });
  });
});

describe('a group that is named has rows', () => {
  const at3 = (one: Indicator): Indicator => ({ ...one, disclosureThreshold: 3 });
  /** One type, by zone. */
  const table = (kind: Record<string, number | null>, columns: Record<string, DataPoint>, total: number) =>
    block(free(REPAIRS), {
      ...{ grouping: KIND, split: ZONE, points: zones(kind), total },
      series: Object.entries(columns).map(([key, point]) => ({ key, label: key, points: [point] })),
    });
  const x = (value: number | null): DataPoint => zones({ x: value })[0] as DataPoint;

  test('a column of a table', () => {
    const count = figure(at3(REPAIRS), 13);
    // 3 repairs in 3 zones.
    const page = { count, table: table({ x: 13 }, { A: x(10), B: x(null), C: x(null), D: x(null) }, 13) };
    expect(maskedIn(page)).not.toEqual({});
    // One more, and nobody knows which zone has 2 of them.
    const more = {
      count: figure(at3(REPAIRS), 14),
      table: table({ x: 14 }, { A: x(10), B: x(null), C: x(null), D: x(null) }, 14),
    };
    expect(maskedIn(more)).toEqual({});
  });

  test('« Autres » are two groups at least', () => {
    const table3 = (total: number) =>
      table({ x: total }, { A: x(10), B: x(null), __others__: x(null) }, total);
    expect(maskedIn({ count: figure(at3(REPAIRS), 13), table: table3(13) })).not.toEqual({});
    expect(maskedIn({ count: figure(at3(REPAIRS), 14), table: table3(14) })).toEqual({});
  });

  test('a column of a comparison, in one of the two periods', () => {
    const versus = { compare: 'previous-year', period: YEAR } as const;
    const hidden = { ...x(null), previous: null };
    const page = (before: DataPoint) => {
      const shown = table({ x: 13 }, { A: { ...x(10), previous: 5 }, B: before, C: before, D: before }, 13);
      const points = [{ ...(x(13) as DataPoint), previous: 5 }];
      return {
        count: figure(at3(REPAIRS), 13, { ...versus, previousTotal: 5 }),
        table: { ...shown, result: { ...shown.result, ...versus, points, previousTotal: 5 } },
      };
    };
    // Nothing was there the year before: 1, 1 and 1.
    expect(maskedIn(page(hidden))).not.toEqual({});
  });

  test('a row of a comparison, in one of the two periods', () => {
    const february = { from: '2020-02-01', to: '2020-02-29' };
    const january = { from: '2020-01-01', to: '2020-01-31' };
    const hidden = { value: null, previous: null, masked: true } as const;
    const list = (...keys: string[]) =>
      block(at3(REPAIRS), {
        ...{ compare: 'previous-period', period: february, previousPeriod: january },
        ...{ total: null, totalMasked: true, previousTotal: null, previousTotalMasked: true },
        points: [
          { key: 'A', label: 'A', value: 0, previous: null, previousMasked: true },
          ...keys.map((key) => ({ key, label: key, ...hidden })),
        ],
      });
    const page = (count: number, ...keys: string[]) => ({
      list: list(...keys),
      quarter: figure(at3(REPAIRS), count, { period: QUARTER_1 }),
    });
    // 3 repairs in 3 zones: A in January, B and C in February, nothing in March.
    expect(maskedIn(page(3, 'B', 'C'))).not.toEqual({});
    expect(maskedIn(page(4, 'B', 'C'))).toEqual({});
    // « Autres » are two of them.
    expect(maskedIn(page(4, 'B', '__others__'))).not.toEqual({});
  });

  test('what a hidden point is compared with may be nothing', () => {
    const hidden = { value: null, previous: null, masked: true } as const;
    const points = ['A', 'B', 'C'].map((key) => ({ key, label: key, ...hidden }));
    const versus = { compare: 'previous-year', period: YEAR } as const;
    const totals = { total: null, totalMasked: true, previousTotal: 0 } as const;
    // 1, 1 and 1, none of them in 2019: to suppose the reverse must not hide the rest.
    const list = block(at3(REPAIRS), { ...versus, ...totals, points });
    expect(maskedIn({ list, count: figure(at3(REPAIRS), 3) })).not.toEqual({});
  });

  test('nothing the year before is still told beside a total that the page hides', () => {
    const february = { period: { from: '2020-02-01', to: '2020-02-29' }, compare: 'previous-year' } as const;
    const after = (previousTotal: number) => {
      // 2 repairs in January and March.
      const page = new Map([
        ['quarter', figure(at3(REPAIRS), 12, { period: QUARTER_1 })],
        ['february', figure(at3(REPAIRS), 10, { ...february, previousTotal })],
      ]);
      return protect(page).results.get('february');
    };
    expect(after(0)).toMatchObject({ total: null, totalMasked: true, previousTotal: 0 });
    expect(after(8)).toMatchObject({ total: null, totalMasked: true, previousTotalMasked: true });
  });

  const HALF = { from: '2020-01-01', to: '2020-06-30' };
  const inJanuary = { period: { from: '2020-01-01', to: '2020-01-31' } };
  const costs = (...values: (number | null)[]) =>
    block(free(MINUTES), {
      ...{ grouping: { kind: 'time', unit: 'month' }, period: HALF, total: 60 },
      points: values.map((value, i) => ({ key: `2020-0${i + 1}`, label: `${i + 1}`, value })),
    });

  test('a sum of 0 has rows', () => {
    const page = (count: number) => ({
      half: figure(at3(REPAIRS), count, { period: HALF }),
      january: figure(at3(REPAIRS), 10, inJanuary),
      costs: costs(60, 0, 0, 0, null, null),
    });
    // 1, 1 and 1.
    expect(maskedIn(page(13))).not.toEqual({});
    expect(maskedIn(page(14))).toEqual({});
  });

  test('without any sum there are no rows', () => {
    const hidden = { value: null, masked: true } as const;
    const page = (count: number, march: number | null) => {
      const one = costs(60, null, march);
      const [january, february, last] = one.result.points as [DataPoint, DataPoint, DataPoint];
      const points = [january, { ...february, ...hidden }, last];
      return {
        quarter: figure(at3(REPAIRS), count, { period: QUARTER_1 }),
        january: figure(at3(REPAIRS), 8, inJanuary),
        february: figure(at3(REPAIRS), null, { period: { from: '2020-02-01', to: '2020-02-29' } }),
        costs: { ...one, result: { ...one.result, points, total: null, totalMasked: true as const } },
      };
    };
    // The 4 others are all in February.
    expect(maskedIn(page(12, null))).not.toEqual({});
    // Three of them at least are in March, and one in February.
    expect(maskedIn(page(12, 0))).not.toEqual({});
    expect(maskedIn(page(13, 0))).toEqual({});
  });

  test('what is hidden of a sum is not a sum of nothing', () => {
    const page = (repairs: number) => ({
      half: figure(at3(REPAIRS), repairs, { period: HALF }),
      january: figure(free(FAILURE_RATE), 100 / 3, inJanuary),
      february: figure(at3(MINUTES), null, { period: { from: '2020-02-01', to: '2020-02-29' } }),
    });
    // One in 3 of 3 repairs in January, since February has some of the 6.
    expect(maskedIn(page(6))).not.toEqual({});
    // Of 3 or 6.
    expect(maskedIn(page(9))).toEqual({});
  });

  test('distinct values have as many rows', () => {
    const machines: Indicator = { ...REPAIRS, measure: { kind: 'distinct', field: 'machine' } };
    const page = (count: number) => ({
      count: figure(at3(REPAIRS), count),
      costs: block(at3(MINUTES), {
        ...{ points: zones({ A: 900, B: null, C: null }), total: null, totalMasked: true },
      }),
      machines: { ...figure(free(machines), 8), entity: { level: 'zone', code: 'A' } },
    });
    // 8, 1 and 1.
    expect(maskedIn(page(10))).not.toEqual({});
    expect(maskedIn(page(11))).toEqual({});
  });
});

describe('a result that contradicts itself is masked whole, and told', () => {
  const x = zones({ x: 40, y: 50 });
  const table: Partial<DataResult> = {
    ...{ grouping: KIND, split: ZONE, points: x, total: 90 },
    series: [{ key: 'A', label: 'A', points: x }],
  };
  const [first, second] = x as [DataPoint, DataPoint];
  const months = { grouping: { kind: 'time', unit: 'month' }, period: QUARTER_1 } as const;
  test.each<[string, Partial<DataResult>]>([
    ['cells of a row that the points do not have', { ...table, points: [first] }],
    ['fewer cells than rows', { ...table, series: [{ key: 'A', label: 'A', points: [first] }] }],
    ['cells in another order', { ...table, series: [{ key: 'A', label: 'A', points: [second, first] }] }],
    ['columns of nothing', { ...table, split: undefined }],
    ['a column twice', { ...table, series: [...(table.series ?? []), ...(table.series ?? [])] }],
    ['a row twice', { points: [first, first], total: 80 }],
    ['rows without a grouping', { grouping: { kind: 'none' }, points: x }],
    ['a month out of the period', { ...months, points: zones({ '2020-04': 40 }), total: 40 }],
    ['months without a period', { ...months, period: null, points: zones({ '2020-01': 40 }), total: 40 }],
    ['a period that ends before it starts', { period: { from: '2020-12-31', to: '2020-01-01' }, points: x }],
    ['a masked point with its value', { points: [{ ...first, masked: true }, second] }],
    ['a masked comparison with its value', { points: [{ ...first, previous: 2, previousMasked: true }] }],
    ['a masked total with its value', { points: x, totalMasked: true }],
    ['a masked former total with its value', { points: x, previousTotal: 4, previousTotalMasked: true }],
    ['columns beside the mark of a hidden table', { ...table, seriesMasked: true }],
    ['a number that is not one', { points: [{ ...first, value: Number.NaN }, second] }],
  ])('%s', (_, changes) => {
    const odd = block(REPAIRS, { total: 90, ...changes });
    const beside = figure(REPAIRS, 70, { period: { from: '2018-01-01', to: '2018-12-31' } });
    const page = new Map(Object.entries({ beside, odd }));
    const { results, added, unchecked } = protect(page);
    expect(unchecked).toEqual(['odd']);
    expect(added).toMatchObject([{ block: 'odd' }]);
    const after = results.get('odd') as DataResult;
    expect(JSON.stringify(after)).not.toMatch(/40|50|90|"previous":\d/);
    expect(after).toMatchObject({ total: null, totalMasked: true });
    expect(results.get('beside')).toBe(beside.result);
    expect(protect(new Map([['odd', { ...odd, result: after }]])).results.get('odd')).toEqual(after);
  });
});

test('blocks computed at different moments may contradict each other', () => {
  const list = block(REPAIRS, { points: zones({ C: 40, A: null, B: null }), total: 30 });
  expect(maskedIn({ list })).toEqual({});
  // One masked zone alone: what is left is wrong, but still says what to hide.
  const one = block(REPAIRS, { points: zones({ C: 40, D: 9, A: null }), total: 30 });
  expect(maskedIn({ one })).toEqual({ one: ['D'] });
});

test('a period under way is compared with the days that the result tells', () => {
  // As the planner cuts them: the quarter until today, and as many days of the one before.
  const now = figure(free(REPAIRS), 14, {
    period: { from: '2026-07-01', to: '2026-07-15' },
    compare: 'previous-period',
    previousPeriod: { from: '2026-04-01', to: '2026-04-15' },
    previousTotal: 25,
    provisional: true,
  });
  const april = figure(REPAIRS, 28, { period: { from: '2026-04-01', to: '2026-04-30' } });
  // The end of April is 3.
  expect(maskedIn({ now, april })).toEqual({ now: ['previous:*'] });
  const other = figure(REPAIRS, 28, { period: { from: '2026-06-16', to: '2026-06-30' } });
  expect(maskedIn({ now, other })).toEqual({});
});

describe('zones and what holds them', () => {
  const tables: Zones[] = [
    {
      id: 'zone',
      parent: 'region',
      entities: Object.entries({ A: 'R1', B: 'R1', C: 'R1', D: 'R2', E: 'R2' }).map(([code, parent]) => ({
        code,
        parent,
      })),
    },
    {
      id: 'region',
      parent: 'country',
      entities: [
        { code: 'R1', parent: 'all' },
        { code: 'R2', parent: 'all' },
      ],
    },
    { id: 'country', parent: null, entities: [{ code: 'all', parent: null }] },
  ];
  const at = (level: string, code: string, total: number | null) => ({
    ...figure(REPAIRS, total),
    entity: { level, code },
  });

  test('a region gives the zone that a list hides', () => {
    const list = block(REPAIRS, { points: zones({ A: 40, B: 30, C: null, D: null }), total: 82 });
    const region = at('region', 'R1', 73);
    expect(maskedIn({ list, region }, tables)).not.toEqual({});
    expect(maskedIn({ list, region })).toEqual({});
    // Nothing is found of a zone in a region that holds others too.
    const other = at('region', 'R2', 12);
    expect(
      maskedIn(
        { list: block(REPAIRS, { points: zones({ A: 40, D: null, E: null }, 30), total: 82 }), other },
        tables,
      ),
    ).toEqual({});
  });

  test('a region gives what its zones shown apart leave', () => {
    const page = { a: at('zone', 'A', 40), b: at('zone', 'B', 57), region: at('region', 'R1', 100) };
    expect(maskedIn(page, tables)).toEqual({ a: ['*'] });
    expect(maskedIn({ ...page, region: at('region', 'R1', 120) }, tables)).toEqual({});
    // Without the list of its zones, no one knows that the region holds more.
    expect(maskedIn(page)).toEqual({});
  });

  test('two references of one zone: the region from everything leaves the other region', () => {
    const page = {
      zone: at('zone', 'A', 40),
      region: at('region', 'R1', 97),
      everything: figure(REPAIRS, 100),
    };
    expect(maskedIn(page, tables)).toEqual({ region: ['*'] });
    expect(maskedIn({ ...page, everything: at('country', 'all', 100) }, tables)).toEqual({ region: ['*'] });
    expect(maskedIn({ ...page, everything: figure(REPAIRS, 110) }, tables)).toEqual({});
  });

  test('every row is supposed to be in one of the regions', () => {
    const minutes: Indicator = { ...REPAIRS, measure: { kind: 'sum', field: 'minutes' } };
    const mean: Indicator = {
      ...REPAIRS,
      ...{ measure: { kind: 'mean', field: 'minutes' }, additivity: 'ratio' },
    };
    const page = {
      all: figure(minutes, 248),
      first: { ...figure(minutes, 240), entity: { level: 'region', code: 'R1' } },
      second: { ...figure(mean, 4), entity: { level: 'region', code: 'R2' } },
    };
    // 8 minutes are 2 repairs of 4.
    expect(maskedIn(page, tables)).not.toEqual({});
    // Nothing is known of a region that the table does not have.
    expect(
      maskedIn({ ...page, second: { ...page.second, entity: { level: 'region', code: 'R9' } } }, tables),
    ).toEqual({});
  });

  test('what a region leaves out limits its zones, and the failures elsewhere', () => {
    const kinds = { grouping: KIND } as const;
    const zone = { level: 'zone', code: 'A' };
    const first = { level: 'region', code: 'R1' };
    const page = {
      // x and y are 6 together; the region has 8 of x and z, so that x is 1.
      zone: {
        ...block(REPAIRS, { ...kinds, points: zones({ z: 7, x: null, y: null }), total: 13 }),
        entity: zone,
      },
      region: { ...block(REPAIRS, { ...kinds, points: zones({ y: 9 }, 8), total: 17 }), entity: first },
    };
    expect(maskedIn(page, tables)).not.toEqual({});
    // 5 failures of 16 repairs, or 10 of 32: these would leave 7 failures elsewhere, but no repairs.
    const rates = {
      all: figure(REPAIRS, 32),
      failures: figure(FAILURES, 17),
      second: { ...figure(FAILURE_RATE, null), entity: { level: 'region', code: 'R2' } },
      region: { ...figure(FAILURE_RATE, (5 / 16) * 100), entity: first },
    };
    expect(maskedIn(rates, tables)).not.toEqual({});
  });

  test('a zone that no block names is one too, when its region has few of them', () => {
    const [first, second] = ['R1', 'R2'].map((code) => ({ level: 'region', code }));
    const byKind = (one: Indicator, values: Record<string, number>, total: number) =>
      block(one, { grouping: KIND, points: zones(values), total });
    const page = {
      zones: block(REPAIRS, { points: zones({ E: 59, C: 38 }, 37), total: 134 }),
      e: { ...byKind(REPAIRS, { x: 46, y: 13 }, 59), entity: { level: 'zone', code: 'E' } },
      region: { ...figure(REPAIRS, 70), entity: second as Entity },
      failures: { ...byKind(FAILURES, { y: 24, x: 6 }, 30), entity: second as Entity },
      first: { ...figure(REPAIRS, 64), entity: first as Entity },
      rates: block(FAILURE_RATE, { points: zones({ C: null, E: null }), total: null, totalMasked: true }),
    };
    // 13 failures of y at most in E, and 11 at most in D, which has 11 repairs: 24 are all of them.
    expect(maskedIn(page, tables)).not.toEqual({});
  });

  test('where this is false, nothing else comes back', () => {
    // 10 repairs have no region: 40 + 50 is not 100. What is found without the regions stays masked.
    const page = {
      all: figure(REPAIRS, 100),
      first: at('region', 'R1', 40),
      second: at('region', 'R2', 50),
      a: block(REPAIRS, { points: zones({ A: 30, B: null, C: null }, 60), total: 100 }),
      ab: { ...block(REPAIRS, { points: zones({ B: 7, C: 3 }), total: 10 }) },
    };
    const found = maskedIn(page, tables);
    expect(found.ab).toEqual(expect.arrayContaining(['B', 'C']));
  });

  test('what has no zone is supposed to have no region either', () => {
    const REGION = { kind: 'dimension', dimension: 'region', name: 'Région' } as const;
    const page = {
      // Some zones are not named: this is no list of them all.
      byZone: block(free(REPAIRS), { points: zones({ A: 40, __none__: 7 }, 60), total: 107 }),
      byRegion: block(REPAIRS, {
        ...{ grouping: REGION, points: zones({ R1: 80, R2: null, __none__: null }), total: 107 },
      }),
    };
    expect(maskedIn(page, tables)).not.toEqual({});
    expect(maskedIn(page)).toEqual({});
  });

  test('a circle of zonings ends', () => {
    const circle = tables.map((one) => (one.id === 'country' ? { ...one, parent: 'zone' } : one));
    expect(maskedIn({ a: at('zone', 'A', 40), region: at('region', 'R1', 90) }, circle)).toEqual({});
  });
});

describe('tables of two groupings inside a region', () => {
  const inR1 = { level: 'region', code: 'R1' };
  const tables: Zones[] = [
    { id: 'zone', parent: 'region', entities: ['A', 'B', 'C'].map((code) => ({ code, parent: 'R1' })) },
    { id: 'region', parent: null, entities: [{ code: 'R1', parent: null }] },
  ];
  const february = { period: { from: '2020-02-01', to: '2020-02-29' } };
  const table = (indicator: Indicator, series: Record<string, Record<string, number | null>>) => {
    const all = Object.values(series);
    const sums = Object.keys(all[0] ?? {}).map((zone): [string, number] => [
      zone,
      all.reduce((sum, points) => sum + (points[zone] ?? 0), 0),
    ]);
    const kinds = Object.entries(series).map(([key, points]) => ({ key, label: key, points: zones(points) }));
    const total = sums.reduce((sum, [, value]) => sum + value, 0);
    return block(
      indicator,
      { points: zones(Object.fromEntries(sums)), total, split: KIND, series: kinds },
      inR1,
    );
  };

  test.each([
    ['with', tables],
    ['without', []],
  ])('a zone is the sum of its types: %s the zones', (_, some) => {
    const crossed = table(free(REPAIRS), { k1: { B: 57, A: 40, C: 3 } });
    // C is small, A goes with it: neither may be left in the only type.
    expect(maskedIn({ crossed, other: figure(FAILURES, 0, february) }, some)).toEqual({
      crossed: ['A', 'C', 'k1/A', 'k1/C'],
    });
  });

  test.each([
    ['with', tables],
    ['without', []],
  ])('beside the list of all the zones: %s the zones', (_, some) => {
    const list = block(
      { ...REPAIRS, disclosureThreshold: 3 },
      { points: zones({ A: 8, B: null, C: null }), total: 16 },
    );
    const crossed = table(free(REPAIRS), { k1: { A: 3, B: 3, C: 2 }, k2: { A: 5, B: 3, C: 0 } });
    // B is 3 + 3, and C is what is left of 16.
    const found = maskedIn({ list, crossed }, some).crossed ?? [];
    expect(found.some((key) => key === 'k1/B' || key === 'k2/B')).toBe(true);
  });

  test('a region that holds the only zone of a block says nothing more of it', () => {
    const REGION = { kind: 'dimension', dimension: 'region', name: 'Région' } as const;
    const region = { id: 'region', name: 'Région', field: 'region_code', zoning: 'region' };
    const repairs = { ...REPAIRS, dimensions: [...REPAIRS.dimensions, region] };
    const alone = block(
      repairs,
      { grouping: REGION, points: zones({ R1: null }), total: 40 },
      {
        level: 'zone',
        code: 'A',
      },
    );
    // The masked point is the total itself.
    expect(maskedIn({ alone }, tables)).toEqual({ alone: ['*'] });
  });

  test('the failures of a region are those of its zones, though only the repairs are listed', () => {
    const at = (code: string, total: number | null) => ({
      ...figure(FAILURES, total),
      entity: { level: 'zone', code },
    });
    const repairs = block(REPAIRS, { points: zones({ A: 40, B: 30, C: 30 }), total: 100 }, inR1);
    const page = {
      repairs: { ...repairs, result: { ...repairs.result } },
      failures: { ...figure(FAILURES, 15), entity: inR1 },
      ...{ a: at('A', 6), b: at('B', null), c: at('C', 0) },
      all: block(FAILURES, { points: zones({ A: 6, B: null, C: 0 }), total: null, totalMasked: true }, inR1),
    };
    for (const some of [tables, []]) expect(maskedIn(page, some)).not.toEqual({});
  });

  test('a rate hidden in a region is not shown by the figure of its zone', () => {
    const rates = block(
      FAILURE_RATE,
      { points: zones({ A: 40, B: null, C: null }), total: null, totalMasked: true },
      inR1,
    );
    const one = { ...figure(FAILURE_RATE, 30), entity: { level: 'zone', code: 'B' } };
    for (const some of [tables, []]) expect(maskedIn({ rates, one }, some)).toEqual({ one: ['*'] });
  });
});

test('a table of two groupings does not make a hidden month empty', () => {
  // Three hidden months, none of them empty: one repair each.
  const months = { '2020-01': null, '2020-02': null, '2020-03': 0, '2020-04': null };
  const points = zones(months);
  const page = {
    months: block(
      { ...REPAIRS, disclosureThreshold: 3 },
      {
        grouping: { kind: 'time', unit: 'month' },
        split: ZONE,
        points,
        series: [{ key: 'A', label: 'A', points }],
        total: 3,
        period: { from: '2020-01-01', to: '2020-04-30' },
      },
      { level: 'zone', code: 'A' },
    ),
  };
  expect(maskedIn(page)).toEqual({ months: ['*'] });
});

describe('a region beside a list of the largest zones', () => {
  const ZONINGS: Zones[] = [
    {
      id: 'zone',
      parent: 'region',
      entities: Object.entries(REGION_OF).map(([code, parent]) => ({ code, parent })),
    },
    { id: 'region', parent: null, entities: ['R1', 'R2'].map((code) => ({ code, parent: null })) },
  ];
  const R1: Entity = { level: 'region', code: 'R1' };

  test('the zones of the other region leave no room for more repairs', () => {
    // 1/11 of at most 33 - 12 - 10: one failure.
    const page = {
      list: block(REPAIRS, { points: zones({ D: 12, E: 10 }, 11), total: 33 }),
      rate: block(FAILURE_RATE, { ...NONE, points: [], total: 100 / 11 }, R1),
    };
    expect(maskedIn(page, ZONINGS)).not.toEqual({});
  });

  test('a region that has all the repairs has all the failures', () => {
    // 11/25 in the region, and 25 repairs in all: the rate that is hidden is the same.
    const page = {
      all: figure(REPAIRS, 25),
      hidden: figure(FAILURE_RATE, null),
      rate: block(FAILURE_RATE, { ...NONE, points: [], total: 44 }, R1),
    };
    expect(maskedIn(page, ZONINGS)).not.toEqual({});
  });
});

test('a table without any visible cell may not have all its columns', () => {
  const none = zones({ A: null, B: null });
  const series = ['x', 'y'].map((key) => ({ key, label: key, points: none }));
  const of = (key: string): Indicator => ({ ...REPAIRS, where: `kind = '${key}'` });
  const page = {
    table: block(REPAIRS, { points: zones({ A: 9, B: 7 }), total: 16, split: KIND, series }),
    x: figure(of('x'), 6),
    y: block(of('y'), { points: none, total: 6 }),
  };
  // 4 are neither x nor y: with only these two columns, 6 and 6 would not be 16.
  expect(maskedIn(page)).toEqual({ x: ['*'], y: ['*'] });
});

test('a hidden comparison may leave out columns of the year before', () => {
  const past = { from: '2019-01-01', to: '2019-12-31' };
  const year = { period: { from: '2020-01-01', to: '2020-12-31' }, previousPeriod: past };
  const hidden = { previous: null, previousMasked: true } as const;
  const series = ['x', 'y'].map((key) => ({
    ...{ key, label: key },
    points: zones({ A: 45, B: 35 }).map((point) => ({ ...point, ...hidden })),
  }));
  const points = zones({ A: 90, B: 70 }).map((point, i) => ({ ...point, previous: i ? 7 : 9 }));
  const changes = { ...year, compare: 'previous-year', points, total: 160, previousTotal: 16 } as const;
  const of = (key: string) => figure({ ...REPAIRS, where: `kind = '${key}'` }, 6, { period: past });
  const table = block(REPAIRS, { ...changes, split: KIND, series });
  // In 2019, 4 were neither x nor y.
  expect(maskedIn({ table, x: of('x'), y: of('y') })).toEqual({ x: ['*'], y: ['*'] });
  // With the whole table hidden, no column is named, and 16 is not 0.
  const none = block(REPAIRS, { ...changes, split: KIND, series: [], seriesMasked: true });
  expect(maskedIn({ none, x: of('x'), y: of('y') })).toEqual({ x: ['*'], y: ['*'] });
});

test('a rate of 0 still has a denominator', () => {
  // Failures: 3 in 8. 2 or 4 repairs in D, 3 or 6 in B: only 4, 3 and 1 leave some for A.
  const at3 = { ...FAILURE_RATE, disclosureThreshold: 3 };
  const rate = block(at3, { points: zones({ D: 50, B: 100 / 3, A: 0 }), total: 37.5 });
  const failures = figure({ ...FAILURES, disclosureThreshold: 3 }, 3);
  expect(maskedIn({ rate, failures })).not.toEqual({});
});

test('two rates are hidden rather than the many rows that they divide', () => {
  // 8 failures in 291 repairs of one region, and 12 in all: 4 in the other region.
  const at5 = (one: Indicator): Indicator => ({ ...one, disclosureThreshold: 5 });
  const R1 = { level: 'region', code: 'R1' };
  const repairs = block(at5(REPAIRS), { points: zones({ A: 98, B: 91, C: 102 }), total: 291 }, R1);
  const rate = block(at5(FAILURE_RATE), { ...NONE, points: [], total: 800 / 291 }, R1);
  const page = {
    ...{ repairs, rate },
    allRepairs: figure(at5(REPAIRS), 562),
    allRates: figure(at5(FAILURE_RATE), 1200 / 562),
  };
  expect(maskedIn(page)).toEqual({ rate: ['*'], allRates: ['*'] });
});

describe('means', () => {
  const mean: Indicator = {
    ...REPAIRS,
    measure: { kind: 'mean', field: 'minutes' },
    additivity: 'ratio',
  };
  const sum: Indicator = { ...REPAIRS, measure: { kind: 'sum', field: 'minutes' } };

  test('the sums of three months give back the mean of one that is hidden', () => {
    const month = (one: Indicator, total: number | null, to: string) =>
      figure(one, total, { period: { from: `${to.slice(0, 8)}01`, to } });
    const page = {
      january: month(sum, 1180, '2020-01-31'),
      february: month(sum, null, '2020-02-29'),
      march: month(sum, 735, '2020-03-31'),
      mean: figure(mean, 1948 / 73, { period: QUARTER_1 }),
      count: figure(REPAIRS, 73, { period: QUARTER_1 }),
    };
    expect(maskedIn(page)).not.toEqual({});
  });

  test('a value that is shown has as many rows as the threshold', () => {
    const page = (count: number) => ({
      count: figure(REPAIRS, count),
      list: block(mean, { points: zones({ A: 12, B: null }), total: 13 }),
    });
    // Five at least in A, and one in B.
    expect(maskedIn(page(6))).not.toEqual({});
    expect(maskedIn(page(7))).toEqual({});
  });

  test('a sum that is found has rows', () => {
    const first = { level: 'region', code: 'R1' };
    const page = (count: number) => ({
      count: figure(REPAIRS, count),
      cost: figure(sum, 80),
      first: { ...figure(sum, 70), entity: first },
      mean: { ...figure(mean, null), entity: first },
    });
    // The 10 minutes elsewhere are those of one repair, since 5 are in the region.
    expect(maskedIn(page(6))).not.toEqual({});
    expect(maskedIn(page(7))).toEqual({});
  });

  const MONTH = { grouping: { kind: 'time', unit: 'month' }, period: QUARTER_1 } as const;
  const versus = { compare: 'previous-year', period: QUARTER_1 } as const;
  const months = (points: Omit<DataPoint, 'key' | 'label'>[]) =>
    points.map((one, i): DataPoint => ({ key: `2020-0${i + 1}`, label: `${i + 1}`, ...one }));
  const february = { period: { from: '2020-02-01', to: '2020-02-29' } };

  test('the year before a masked month is hidden too', () => {
    const hidden = { value: null, previous: null, masked: true } as const;
    const costs = [hidden, hidden, { value: 300, previous: 250 }];
    const page = {
      list: block(sum, { ...MONTH, ...versus, points: months(costs), total: 900, previousTotal: 480 }),
      february: figure(sum, null, { ...versus, ...february, previousTotal: 200 }),
    };
    // January 2019 is 480 - 250 - 200.
    expect(maskedIn(page)).not.toEqual({});
  });

  test('a masked point does not say whether its comparison was small', () => {
    const one = { value: 40, previous: null, previousMasked: true } as const;
    const points = months([one, { value: 50, previous: 60 }, { value: 70, previous: 80 }]);
    const list = block(REPAIRS, { ...MONTH, ...versus, points, total: null, totalMasked: true });
    const january = figure(REPAIRS, null, { period: { from: '2020-01-01', to: '2020-01-31' } });
    const { results } = protect(new Map(Object.entries({ list, january })));
    const [first] = results.get('list')?.points ?? [];
    expect(first).toMatchObject({ value: null, previous: null, masked: true });
    expect(first).not.toHaveProperty('previousMasked');
  });

  test('a point and its comparison, both small, are masked together', () => {
    // The first block has no threshold of its own.
    const points = months([
      { value: 3, previous: 2 },
      { value: 50, previous: 60 },
    ]);
    const list = block(free(REPAIRS), { ...MONTH, ...versus, points, total: 90, previousTotal: 99 });
    const { results } = protect(new Map(Object.entries({ list, year: figure(REPAIRS, 400) })));
    const [january] = results.get('list')?.points ?? [];
    expect(january).toEqual({ key: '2020-01', label: '1', value: null, previous: null, masked: true });
  });

  test('a sum that is not 0 has rows', () => {
    const half = { from: '2020-01-01', to: '2020-06-30' };
    const points = [
      { key: '2020-Q1', label: 'Q1', value: 210 },
      { key: '2020-Q2', label: 'Q2', value: 20 },
    ];
    const page = {
      quarter: figure(REPAIRS, 10, { period: QUARTER_1 }),
      half: figure(REPAIRS, 11, { period: half }),
      // At most 1 repair in April and May, and not 0.
      costs: block(sum, {
        ...{ grouping: { kind: 'time', unit: 'quarter' }, points, total: 230 },
        period: { from: '2020-02-01', to: '2020-05-31' },
      }),
    };
    // Masked, they still say that these months have repairs, since a sum of nothing is shown: a number goes too.
    expect(maskedIn(page)).toEqual({ costs: ['2020-Q1', '2020-Q2'], half: ['*'] });
    expect(maskedIn({ ...page, half: figure(REPAIRS, 40, { period: half }) })).toEqual({});
  });

  test('without any row, the sum is 0', () => {
    const costs = months([{ value: null, masked: true }, { value: 510 }, { value: null, masked: true }]);
    const page = {
      list: block(sum, { ...MONTH, points: costs, total: 780 }),
      march: figure(REPAIRS, 0, { period: { from: '2020-03-01', to: '2020-03-31' } }),
    };
    // January is 270.
    expect(maskedIn(page)).not.toEqual({});
  });

  test('a comparison with nothing says that there was nothing', () => {
    const means = months([
      { value: 10, previous: 39 },
      { value: 20, previous: 90 },
      { value: 30, previous: null },
    ]);
    const page = {
      list: block(mean, { ...MONTH, ...versus, points: means, total: 20, previousTotal: 82.35 }),
      count: figure(REPAIRS, 90, { ...versus, previousTotal: 20 }),
    };
    // 3 repairs of 39 minutes and 17 of 90 are 20 of 82.35.
    expect(maskedIn(page)).not.toEqual({});
    // The same of a whole block.
    const whole = {
      year: figure(REPAIRS, 90, { ...versus, previousTotal: 20 }),
      january: figure(REPAIRS, 30, {
        ...versus,
        period: { from: '2020-01-01', to: '2020-01-31' },
        previousTotal: null,
        previousTotalMasked: true,
      }),
      february: figure(REPAIRS, 30, { ...versus, ...february, previousTotal: 17 }),
      march: figure(mean, 12, {
        ...versus,
        period: { from: '2020-03-01', to: '2020-03-31' },
        previousTotal: null,
      }),
    };
    expect(maskedIn(whole)).not.toEqual({});
  });

  test('a former total that is not given is not one without rows', () => {
    const versus = { compare: 'previous-year', period: { from: '2020-03-01', to: '2020-03-31' } } as const;
    const former = (total: number | null, from: string, to: string) =>
      figure(REPAIRS, total, { period: { from, to } });
    const page = (given: Partial<DataResult>) => ({
      quarter: former(15, '2019-01-01', '2019-03-31'),
      january: former(8, '2019-01-01', '2019-01-31'),
      february: former(null, '2019-02-01', '2019-02-28'),
      march: figure(mean, 12, { ...versus, ...given }),
    });
    // Nothing in March: 7 in February.
    expect(maskedIn(page({ previousTotal: null }))).not.toEqual({});
    expect(maskedIn(page({}))).toEqual({});
  });

  test('a zone without repairs is in the others for nothing', () => {
    const page = {
      costs: block(sum, { points: zones({ A: 40, B: null, C: null }), total: 90 }),
      others: block(sum, { points: zones({ A: 40 }, 50), total: 90 }),
      // C has no repairs, so that B is all the others.
      list: block(REPAIRS, { points: zones({ A: 20, B: 8, C: 0 }), total: 28 }),
    };
    expect(maskedIn(page)).not.toEqual({});
  });

  test('others alone are everything', () => {
    const list = block(mean, { points: zones({ __others__: null }), total: 3.1 });
    expect(maskedIn({ list })).toEqual({ list: ['*'] });
  });

  test('a masked mean was divided by something', () => {
    // The others are 7 or 14; there is at least one repair in B, so 7 of 14 repairs. B has 14 of 25 minutes.
    const page = {
      costs: block(mean, { points: zones({ B: null }, 11 / 7), total: 25 / 14 }),
      count: figure(REPAIRS, 14),
    };
    expect(maskedIn(page)).not.toEqual({});
  });

  test('a period limits a group that another one names', () => {
    const at = (code: string) => ({ level: 'region', code });
    const spring = { period: { from: '2020-02-01', to: '2020-05-31' } };
    const page = {
      all: figure(REPAIRS, 17, { period: { from: '2020-01-01', to: '2020-06-30' } }),
      second: {
        ...figure(REPAIRS, 10, { period: { from: '2020-01-01', to: '2020-06-30' } }),
        entity: at('R2'),
      },
      // At most 7 repairs of the first region: 5, of which 4 in April and May, and 1 before.
      first: {
        ...block(mean, {
          ...{ ...spring, grouping: { kind: 'time', unit: 'quarter' }, total: 1.4 },
          points: zones({ '2020-Q1': 0, '2020-Q2': 1.75 }),
        }),
        entity: at('R1'),
      },
    };
    expect(maskedIn(page)).not.toEqual({});
  });

  test('a large sum is checked like a small one', () => {
    // 180 repairs of 60 000 minutes.
    const counts = { A: 70, B: 60, C: 46, D: 4 };
    const minutes = { A: 60_000, B: 61_000, C: 59_500.5, D: 60_100.25 };
    const total = (['A', 'B', 'C', 'D'] as const).reduce((all, key) => all + counts[key] * minutes[key], 0);
    const cost = figure(sum, total);
    const costs = block(mean, { points: zones({ ...minutes, C: null, D: null }), total: total / 180 });
    const shown = new Map(Object.entries({ cost, costs, count: figure(REPAIRS, 180) }));
    expect(protect(shown)).toMatchObject({ added: [], unchecked: [] });
    // Beside the sums and the counts of A and B, C and D are not large enough to hide each other.
    const sums = block(sum, { points: zones({ A: 4_200_000, B: 3_660_000, C: null, D: null }), total });
    const list = block(REPAIRS, { points: zones({ A: 70, B: 60, C: 46, D: null }), total: 180 });
    const found = maskedIn({ cost, costs, sums, list });
    expect(found.list).toBeDefined();
    expect(protect(new Map(Object.entries({ cost, costs, sums, list }))).unchecked).toEqual([]);
  });

  test('one mean is no limit to the values of other blocks', () => {
    expect(maskedIn({ mean: figure(mean, -12.5), count: figure(REPAIRS, 40) })).toEqual({});
    expect(maskedIn({ mean: figure(mean, 0), count: figure(REPAIRS, 40) })).toEqual({});
  });
});

test('a value that only readers know does not hide the bounds of the others', () => {
  // C and D are 5 together, at least 1 each; the rate per inhabitant of the year is not a count for us.
  const list = block(REPAIRS, { points: zones({ A: 40, B: null, C: null }), total: 42 });
  const perHead = figure(REPAIRS, 7.5, { additivity: 'ratio', unit: 'pour 1 000', period: QUARTER_1 });
  const rest = figure(REPAIRS, 38, { period: { from: '2020-04-01', to: '2020-12-31' } });
  expect(maskedIn({ list, perHead, rest }).list).toContain('A');
});

test('a hidden value for 1 000 inhabitants hides its count, and a 0 stays 0', () => {
  const perHead = (value: number | null) =>
    figure(REPAIRS, value, { additivity: 'ratio', unit: 'pour 1 000' });
  expect(maskedIn({ perHead: perHead(null), count: figure(REPAIRS, 40) })).toEqual({ count: ['*'] });
  const half = (total: number | null, from: string, to: string) =>
    figure(REPAIRS, total, { period: { from, to } });
  const first = figure(REPAIRS, 0, {
    additivity: 'ratio',
    unit: 'pour 1 000',
    period: { from: '2020-01-01', to: '2020-06-30' },
  });
  const page = {
    first,
    second: half(null, '2020-07-01', '2020-12-31'),
    year: half(40, '2020-01-01', '2020-12-31'),
  };
  expect(maskedIn(page)).toEqual({ year: ['*'] });
});

describe('thresholds', () => {
  const count = (layer: string, threshold: number | null): Indicator => ({
    ...REPAIRS,
    source: { ...REPAIRS.source, layerUrl: `https://portal.example/${layer}/0` },
    disclosureThreshold: threshold,
  });

  test('that of a layer says nothing of another one', () => {
    const page = {
      a: figure(count('a', 11), 40),
      b: figure(count('b', null), 3),
      c: figure(count('c', 5), 7),
    };
    expect(maskedIn(page)).toEqual({});
  });

  test('the strictest of a layer holds for all its indicators', () => {
    const page = { a: figure(count('a', 11), 40), b: figure({ ...count('a', 5), where: "kind = 'x'" }, 7) };
    expect(maskedIn(page)).toEqual({ b: ['*'] });
  });
});

describe('rates of the same rows', () => {
  const urgent: Indicator = {
    ...FAILURE_RATE,
    measure: {
      ...FAILURE_RATE.measure,
      numerator: { kind: 'count', where: 'urgent = 1' },
    } as Indicator['measure'],
  };

  test('a rate that a list hides is not shown by a figure', () => {
    const rates = block(FAILURE_RATE, { points: zones({ A: 40, B: null }), total: null, totalMasked: true });
    expect(maskedIn({ rates, total: figure(FAILURE_RATE, 30) })).toEqual({ total: ['*'] });
  });

  test('two rates give the number that both divide', () => {
    // 7, 14, 21… for one and 9, 18… for the other: 63 below 100. The masked count is what is left of 66.
    const page = {
      one: figure(FAILURE_RATE, 100 / 7, { period: QUARTER_1 }),
      other: figure(urgent, 200 / 9, { period: QUARTER_1 }),
      rest: figure(REPAIRS, null, { period: { from: '2020-04-01', to: '2020-12-31' } }),
      year: figure(REPAIRS, 66),
    };
    expect(maskedIn(page)).not.toEqual({});
    const { other: _, ...alone } = page;
    expect(maskedIn(alone)).toEqual({});
  });
});

test('a page that takes too long to check is masked whole, and says so', () => {
  const day = (month: number) => `2020-${String(month).padStart(2, '0')}`;
  // Each zone in periods that overlap, with many small numbers.
  const page = new Map(
    Array.from({ length: 12 }, (_, i): [string, Shown] => {
      const points = Array.from({ length: 300 }, (_, zone) => {
        const value = ((zone * 7 + 3) % 9) * (i + 1) + ((zone * i) % 3);
        const key = `Z${zone}`;
        return value > 0 && value < 5 ? masked(key) : { key, label: key, value };
      });
      const period = { from: `${day(1 + (i % 6))}-01`, to: `${day(7 + ((i * 5) % 6))}-28` };
      return [`b${i}`, block(REPAIRS, { points, total: 5000 + i * 977, period })];
    }),
  );
  const apart: Indicator = {
    ...REPAIRS,
    source: { ...REPAIRS.source, layerUrl: 'https://portal.example/1' },
  };
  page.set('apart', figure(apart, 40));
  const { results, unchecked } = protect(page);
  expect(unchecked).toEqual([...page.keys()].filter((id) => id !== 'apart'));
  for (const id of unchecked) {
    const { points, totalMasked } = results.get(id) as DataResult;
    expect(totalMasked && points.every((point) => point.masked)).toBe(true);
  }
  expect(results.get('apart')).toBe(page.get('apart')?.result);
});

test('groups that no block shows neither slow a page down nor mask it', () => {
  // The failures of each type are in no block, though the page has the failures, and each type.
  const values = (size: number) =>
    Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`Z${i}`, size + (i % 90)]));
  const total = (size: number) => Object.values(values(size)).reduce((sum, value) => sum + value, 0);
  const quarters = ['01-01/2020-03-31', '04-01/2020-06-30', '07-01/2020-09-30', '10-01/2020-12-31'];
  const page = quarters.flatMap((quarter, i) => {
    const [from = '', to = ''] = `2020-${quarter}`.split('/');
    const list = (id: string, indicator: Indicator, size: number): [string, Shown] => [
      `${id}${i}`,
      block(indicator, { period: { from, to }, points: zones(values(size)), total: total(size) }),
    ];
    return [
      list('all', REPAIRS, 900 + i),
      list('failures', FAILURES, 200 + i),
      list('x', { ...REPAIRS, where: "kind = 'x'" }, 300 + i),
      list('y', { ...REPAIRS, where: "kind = 'y'" }, 250 + i),
    ];
  });
  const year = figure(
    REPAIRS,
    [900, 901, 902, 903].reduce((sum, size) => sum + total(size), 0),
  );
  expect(protect(new Map([...page, ['year', year]]))).toMatchObject({ unchecked: [], added: [] });
});

test('what several groups have together, when no block shows them, is not known of one of them', () => {
  const at5 = (one: Indicator): Indicator => ({ ...one, disclosureThreshold: 5 });
  const HALF = { from: '2020-01-01', to: '2020-06-30' };
  const months = {
    '2020-01': null,
    '2020-02': null,
    '2020-03': 0,
    '2020-04': null,
    '2020-05': 0,
    '2020-06': 0,
  };
  const page = {
    repairs: figure(at5(REPAIRS), 12, { period: HALF }),
    failures: figure(at5(FAILURES), 0, { period: HALF }),
    region: block(
      at5(REPAIRS),
      { grouping: { kind: 'time', unit: 'month' }, points: zones(months), total: 12, period: HALF },
      { level: 'region', code: 'R1' },
    ),
    spring: block(at5(REPAIRS), {
      grouping: { kind: 'time', unit: 'quarter' },
      points: zones({ '2020-Q1': null, '2020-Q2': null }),
      total: 10,
      period: { from: '2020-02-01', to: '2020-05-31' },
    }),
  };
  // January and June are 2 together, too few to be told from the 10 others, whatever the failures are.
  expect(maskedIn(page)).toEqual({ repairs: ['*'], failures: ['*'], region: ['*'] });
});

test('conditions are compared as texts', () => {
  const where = (text: string): Indicator => ({ ...REPAIRS, where: text });
  const hidden = figure(where("kind = 'x' AND zone_code = 'A'"), null);
  const same = figure(where("zone_code = 'A' and kind = 'x'"), 40);
  const quoted = figure(where("kind = 'x AND y'"), 41);
  const many = figure(where('a = 1 AND b = 2 AND c = 3 AND d = 4'), 42);
  expect(maskedIn({ hidden, same, quoted, many })).toEqual({ same: ['*'] });
  // A condition more: what it leaves out is a count.
  const wider = figure(where("kind = 'x'"), 52);
  const narrow = figure({ ...where("kind = 'x'"), measure: { kind: 'count', where: 'minutes > 60' } }, 50);
  expect(maskedIn({ wider, narrow })).toEqual({ narrow: ['*'] });
});

test('a large page stays quick', () => {
  const page = new Map(
    Array.from({ length: 20 }, (_, i): [string, Shown] => {
      const values = Object.fromEntries(
        Array.from({ length: 50 }, (_, j) => [`Z${j}`, j % 9 === i % 9 ? 3 : 20 + ((i * j) % 60)]),
      );
      const month = String((i % 12) + 1).padStart(2, '0');
      const period = { from: `2020-${month}-01`, to: `2020-${month}-28` };
      const total = Object.values(values).reduce((a, b) => a + b, 0);
      return [
        `b${i}`,
        block(i % 2 ? REPAIRS : FAILURES, { points: zones(values), total, period, grouping: ZONE }),
      ];
    }),
  );
  protect(page);
  const start = performance.now();
  protect(page);
  const time = performance.now() - start;
  console.info(`protect: ${time.toFixed(1)} ms for 20 blocks of 50 points`);
  // Indicative: 20 ms on a quiet machine.
  expect(time).toBeLessThan(500);
});
