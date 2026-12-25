import {
  type DataRequest,
  type DataResult,
  dataResultSchema,
  type Indicator,
  neutralRequest,
} from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { parseCapabilities } from '../planner/capabilities.ts';
import { planRequest } from '../planner/plan.ts';
import { FAILURE_RATE, REPAIRS } from '../testing/indicators.ts';
import { layerAnswer, repairsIn } from '../testing/zonings.ts';
import { compute, OTHERS, type Table } from './compute.ts';
import { maskTogether } from './together.ts';

const layer = parseCapabilities(layerAnswer(repairsIn([['Z01', 1]]), {}, false));
const CODES = 'ABC';
const OUTCOMES = ['failed', 'fixed'];
/** The result over these counts by zone, one list for each query, or for each outcome. Computed once. */
function resultsOf(
  model: Indicator,
  disclosureThreshold: number,
  more: Partial<DataRequest> = {},
  // The groups of the first indicator of a block, given to the others.
  keys?: readonly string[],
) {
  const indicator = { ...model, disclosureThreshold };
  const request: DataRequest = {
    ...neutralRequest(),
    ...{ indicator: 'repairs@1', compare: 'none' },
    groupBy: { kind: 'dimension', dimension: 'zone', limit: 9 },
    ...more,
  };
  const plan = planRequest(indicator, request, layer, {
    ...{ period: { kind: 'year', year: 2024 }, entity: null },
    ...{ today: '2026-01-15', timeZone: 'UTC' },
  });
  if (plan.kind === 'refused') throw new Error(plan.reason);
  const known = new Map<string, DataResult>();
  return (...lists: number[][]) => {
    const key = lists.join('|');
    const rows = lists.map((counts, of): Table => {
      const outcome = request.splitBy ? { outcome: OUTCOMES[of] as string } : {};
      return counts.flatMap((n, i) =>
        n > 0 ? [{ zone_code: CODES[i] as string, zone_name: CODES[i] as string, ...outcome, n }] : [],
      );
    });
    const tables = request.splitBy ? [rows.flat()] : rows;
    const found =
      known.get(key) ??
      compute({
        ...{ indicator, request, plan, tables, ...(keys && { keys }) },
        updatedAt: null,
        queriedAt: '2026-01-15T10:00:00Z',
      });
    known.set(key, found);
    return found;
  };
}
/** What a reader sees of each indicator, in order. */
const listOf = (points: DataResult['points']) =>
  points.map(({ key, value, masked }) => `${key}${masked ? '?' : value}`).join();
const viewOf = ({ points, total, totalMasked, series = [] }: DataResult) =>
  `${listOf(points)} ${totalMasked ? '?' : total}${series.map((one) => ` ${one.key} ${listOf(one.points)}`).join('')}`;
/** The groups that a result protects, be it a single cell. */
const protectedIn = ({ points, series }: DataResult) =>
  // Without a column, they all are.
  series?.length === 0
    ? points.map(({ key }) => key)
    : [points, ...(series ?? []).map((one) => one.points)].flatMap((some) =>
        some.flatMap(({ key, masked }) => (masked ? [key] : [])),
      );
const together = ([result, ...others]: DataResult[]) => {
  const shown = maskTogether({ result: result as DataResult, others, reference: null });
  return [shown.result, ...shown.others];
};

describe('the indicators of one block', () => {
  const counts = resultsOf(REPAIRS, 5);
  test('a group hidden for one is hidden for all, with the totals that would give it back', () => {
    // Twelve repairs in a hundred are 6 of 50: with their number, the 2 that another one hides would be known.
    const all = counts([50, 60, 70]);
    const some = counts([2, 30, 40]);
    const shown = together([all, some]);
    expect(some.points.filter(({ masked }) => masked).map(({ key }) => key)).toEqual(['A', 'B']);
    expect(shown.map(viewOf)).toEqual(['C70,A?,B? ?', 'C40,A?,B? ?']);
    for (const one of shown) expect(dataResultSchema.safeParse(one).error?.issues).toBe(undefined);
  });
  test('the same groups hidden everywhere, or none: nothing changes', () => {
    for (const lists of [
      [
        [50, 60, 70],
        [20, 30, 40],
      ],
      [
        [2, 6, 70],
        [3, 7, 40],
      ],
    ]) {
      const [result, other] = lists.map((list) => counts(list)) as [DataResult, DataResult];
      const shown = { result, others: [other], reference: null };
      expect(maskTogether(shown)).toBe(shown);
    }
    const alone = { result: counts([2, 6, 70]), others: [], reference: null };
    expect(maskTogether(alone)).toBe(alone);
  });
  test('a total hidden for one is hidden for all, and the reference goes with it', () => {
    const total = resultsOf(REPAIRS, 5, { groupBy: { kind: 'none' } });
    const reference = { ...counts([90]), name: 'Son secteur' };
    const [large, small] = [
      { ...counts([50]), points: [], total: 50 },
      { ...counts([50]), points: [], total: null, totalMasked: true as const },
    ];
    expect(total([50]).total).toBe(50);
    const shown = maskTogether({ result: large, others: [small], reference });
    expect([shown.result, ...shown.others, shown.reference].map((one) => one?.total)).toEqual([
      ...[null, null, null],
    ]);
    expect(shown.reference).toMatchObject({ name: 'Son secteur', totalMasked: true });
  });
  test('the cells of a crossed table, the spreads and the comparisons go with their group', () => {
    const spread = { low: 1, q1: 2, median: 3, q3: 4, high: 5 };
    const base = counts([50, 60, 70]);
    const point = (key: string, value: number) => ({ key, label: key, value, previous: value + 1 });
    const result: DataResult = {
      ...base,
      ...{ compare: 'previous-year', previousTotal: 9 },
      points: [{ ...point('A', 50), spread }, point('B', 60), point('C', 70)],
      split: { kind: 'dimension', dimension: 'outcome', name: 'Issue' },
      series: [{ key: 'failed', label: 'failed', points: [point('A', 5), point('B', 6), point('C', 7)] }],
    };
    const [shown] = together([result, counts([2, 30, 40])]) as [DataResult];
    expect(dataResultSchema.safeParse(shown).error?.issues).toBe(undefined);
    const hidden = (key: string) => ({ key, label: key, value: null, previous: null, masked: true });
    expect(shown.points).toEqual([point('C', 70), hidden('A'), hidden('B')]);
    expect(shown.series?.[0]?.points).toEqual([point('C', 7), hidden('A'), hidden('B')]);
    expect(shown).toMatchObject({ previousTotal: null, previousTotalMasked: true });
  });
  test('a cell hidden in a crossed table hides its group in the block: another indicator may be this cell', () => {
    const byOutcome = { splitBy: { kind: 'dimension', dimension: 'outcome', limit: 4 } } as const;
    const crossed = resultsOf(REPAIRS, 5, byOutcome)([7, 20, 30], [2, 30, 40]);
    // Seven failures of 9 repairs: two were fixed.
    const failed = counts([7, 20, 30]);
    expect(viewOf(crossed)).toMatch(/A9 129.* failed .*A\?/);
    const shown = together([crossed, failed]);
    for (const one of shown) {
      expect(viewOf(one)).toMatch(/^C\d+,A\?,B\? \?/);
      expect(dataResultSchema.safeParse(one).error?.issues).toBe(undefined);
      for (const { points } of [one, ...(one.series ?? [])])
        expect(points[1]).toEqual({ key: 'A', label: 'A', value: null, masked: true });
    }
    // Even when the other one hides the same group.
    expect(together([crossed, counts([2, 4, 30])]).map(viewOf)[0]).toMatch(/A\?,B\? \?/);
    // Alone, or without any protected cell, it stays as it is.
    expect(together([crossed])[0]).toBe(crossed);
    const large = resultsOf(REPAIRS, 5, byOutcome)([7, 20, 30], [20, 30, 40]);
    expect(together([large, failed])[0]).toBe(large);
  });
  test('a comparison hidden for one is hidden for all that compare', () => {
    const compared = (previous: number | null): DataResult => ({
      ...counts([50, 60, 70]),
      ...{ compare: 'previous-year', previousTotal: 99 },
      points: ['A', 'B'].map((key) => ({
        ...{ key, label: key, value: 50, previous: key === 'A' ? previous : 40 },
        ...(key === 'A' && previous === null ? { previousMasked: true as const } : {}),
      })),
    });
    const plain = counts([50, 60, 70]);
    const shown = together([compared(30), compared(null), plain]);
    expect(shown[0]?.points).toEqual([
      { key: 'A', label: 'A', value: 50, previous: null, previousMasked: true },
      { key: 'B', label: 'B', value: 50, previous: 40 },
    ]);
    expect(shown[0]).toMatchObject({ previousTotalMasked: true });
    // Nothing to compare: nothing is said about it.
    expect(shown[2]?.points).toEqual(plain.points);
    expect(shown[2]).not.toHaveProperty('previousTotalMasked');
  });
  test('the others that one of them alone has do not hide more groups', () => {
    const extra = counts([50, 60, 70]);
    const last = { key: OTHERS, label: 'Autres', value: null, masked: true as const };
    const shown = together([counts([50, 60, 70]), { ...extra, points: [...extra.points, last] }]);
    expect(shown[0]?.points).toEqual(extra.points);
  });
});

test('more zones than the limit, all protected: the others of a single indicator do not tell it', () => {
  const groupBy = { kind: 'dimension', dimension: 'zone', limit: 2 } as const;
  const all = resultsOf(REPAIRS, 3, { groupBy });
  const beside = resultsOf(REPAIRS, 3, { groupBy }, ['A', 'B']);
  const block = (repairs: number[], failed: number[]) =>
    together([all(repairs), beside(failed), beside(repairs.map((n, i) => n - (failed[i] ?? 0)))]).map(viewOf);
  // Two repairs in each zone, of which one failed.
  expect(block([2, 2, 2], [1, 1, 1])).toEqual(Array(3).fill('A?,B? ?'));
  expect(block([2, 2, 2], [1, 1, 1])).toEqual(block([2, 2, 0], [1, 1, 0]));
});

/** Every case: the small numbers behind a hidden group that the whole block makes certain. */
test.each(
  [
    { threshold: 3, groups: 2, most: 10, inside: 5 },
    { threshold: 3, groups: 3, most: 6, inside: 4 },
    { threshold: 5, groups: 2, most: 14, inside: 8 },
  ].flatMap((sizes) => [
    { ...sizes, limit: 9, first: 'plain' },
    { ...sizes, limit: 9, first: 'crossed' },
    ...(sizes.groups === 3 ? [{ ...sizes, limit: 2, first: 'plain' }] : []),
  ]),
)(
  'threshold $threshold, $groups groups, at most $limit shown, the first indicator $first: the block gives no small count away',
  (sizes) => {
    const { threshold, groups, most, inside, limit, first } = sizes;
    const groupBy = { kind: 'dimension', dimension: 'zone', limit } as const;
    const known = new Map<string, ReturnType<typeof resultsOf>>();
    /** Over these groups when they are given: those of the first indicator. */
    const over = (model: Indicator, keys?: string[]) => {
      const name = `${model.id} ${keys}`;
      const found = known.get(name) ?? resultsOf(model, threshold, { groupBy }, keys);
      known.set(name, found);
      return found;
    };
    const besides = (main: DataResult, ...others: (readonly [Indicator, ...number[][]])[]) => {
      const keys = limit < groups ? main.points.map(({ key }) => key) : undefined;
      return [main, ...others.map(([model, ...lists]) => over(model, keys)(...lists))];
    };
    const count = over(REPAIRS);
    const byOutcome = resultsOf(REPAIRS, threshold, {
      splitBy: { kind: 'dimension', dimension: 'outcome', limit: 4 },
    });
    const fixedOf = (all: number[], some: number[]) => all.map((n, i) => n - (some[i] ?? 0));
    // Repairs of each zone, and those that failed.
    const states = Array.from({ length: most + 1 }, (_, all) =>
      Array.from({ length: all + 1 }, (_, some) => [all, some] as const),
    ).flat();
    const blocks: Record<string, (all: number[], some: number[]) => DataResult[]> = {
      'all, failed': (all, some) => besides(count(all), [REPAIRS, some]),
      'all, rate': (all, some) => besides(count(all), [FAILURE_RATE, some, all]),
      'failed, rate': (all, some) => besides(count(some), [FAILURE_RATE, some, all]),
      'all, failed, rate': (all, some) => besides(count(all), [REPAIRS, some], [FAILURE_RATE, some, all]),
      'all, failed, fixed': (all, some) =>
        besides(count(all), [REPAIRS, some], [REPAIRS, fixedOf(all, some)]),
      // What a crossed table protects in its cells, the others may give back.
      'crossed, all': (all, some) => besides(byOutcome(some, fixedOf(all, some)), [REPAIRS, all]),
      'crossed, failed': (all, some) => besides(byOutcome(some, fixedOf(all, some)), [REPAIRS, some]),
      'crossed, rate': (all, some) => besides(byOutcome(some, fixedOf(all, some)), [FAILURE_RATE, some, all]),
      'crossed, failed, rate': (all, some) =>
        besides(byOutcome(some, fixedOf(all, some)), [REPAIRS, some], [FAILURE_RATE, some, all]),
    };
    for (const [name, block] of Object.entries(blocks)) {
      if (name.startsWith('crossed') !== (first === 'crossed')) continue;
      const possible = new Map<string, Set<number>[]>();
      const seen: { view: string; secrets: boolean[] }[] = [];
      for (let i = 0; i < states.length ** groups; i++) {
        const zones = Array.from(
          { length: groups },
          (_, k) => states[Math.floor(i / states.length ** k) % states.length] as (typeof states)[number],
        );
        const results = block(
          zones.map(([all]) => all),
          zones.map(([, some]) => some),
        );
        const view = together(results).map(viewOf).join(' | ');
        const values = zones.flatMap(([all, some]) => [all, some, all - some]);
        const sets = possible.get(view) ?? values.map(() => new Set<number>());
        for (const [k, value] of values.entries()) sets[k]?.add(value);
        possible.set(view, sets);
        // At the edge of the enumeration a single case is left, whatever is shown.
        if (zones.some(([all]) => all > inside)) continue;
        const hidden = new Set(results.flatMap(protectedIn));
        const isSecret = (value: number, k: number) =>
          value > 0 && value < threshold && hidden.has(CODES[Math.floor(k / 3)] as string);
        seen.push({ view, secrets: values.map(isSecret) });
      }
      expect(seen.filter(({ secrets }) => secrets.includes(true)).length).toBeGreaterThan(100);
      const leaks = seen.filter(({ view, secrets }) =>
        secrets.some((isSecret, k) => isSecret && possible.get(view)?.[k]?.size === 1),
      );
      expect(leaks.map(({ view }) => `${name}: ${view}`)).toEqual([]);
    }
  },
);
