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
/** The result over these counts by zone, one list for each query. Each one is computed once. */
function resultsOf(model: Indicator, disclosureThreshold: number, more: Partial<DataRequest> = {}) {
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
    const tables = lists.map(
      (counts): Table =>
        counts.flatMap((n, i) =>
          n > 0 ? [{ zone_code: CODES[i] as string, zone_name: CODES[i] as string, n }] : [],
        ),
    );
    const found =
      known.get(key) ??
      compute({
        ...{ indicator, request, plan, tables },
        updatedAt: null,
        queriedAt: '2026-01-15T10:00:00Z',
      });
    known.set(key, found);
    return found;
  };
}
/** What a reader sees of each indicator, in order. */
const viewOf = ({ points, total, totalMasked }: DataResult) =>
  `${points.map(({ key, value, masked }) => `${key}${masked ? '?' : value}`)} ${totalMasked ? '?' : total}`;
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

/** Every case: the small numbers behind a hidden group that the whole block makes certain. */
test.each([
  { threshold: 3, groups: 2, most: 10, inside: 5 },
  { threshold: 3, groups: 3, most: 6, inside: 4 },
  { threshold: 5, groups: 2, most: 14, inside: 8 },
])('threshold $threshold, $groups groups: the block gives no small count away', (sizes) => {
  const { threshold, groups, most, inside } = sizes;
  const [count, rate] = [resultsOf(REPAIRS, threshold), resultsOf(FAILURE_RATE, threshold)];
  // Repairs of each zone, and those that failed.
  const states = Array.from({ length: most + 1 }, (_, all) =>
    Array.from({ length: all + 1 }, (_, some) => [all, some] as const),
  ).flat();
  const blocks: Record<string, (all: number[], some: number[]) => DataResult[]> = {
    'all, failed': (all, some) => [count(all), count(some)],
    'all, rate': (all, some) => [count(all), rate(some, all)],
    'failed, rate': (all, some) => [count(some), rate(some, all)],
    'all, failed, rate': (all, some) => [count(all), count(some), rate(some, all)],
    'all, failed, fixed': (all, some) => [
      count(all),
      count(some),
      count(all.map((n, i) => n - (some[i] ?? 0))),
    ],
  };
  for (const [name, block] of Object.entries(blocks)) {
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
      const hidden = new Set(
        results.flatMap(({ points }) => points.flatMap(({ key, masked }) => (masked ? [key] : []))),
      );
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
});
