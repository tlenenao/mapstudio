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
const CODES = 'ABCD';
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
const viewOf = ({ points, total, totalMasked, series = [], seriesMasked }: DataResult) =>
  `${listOf(points)} ${totalMasked ? '?' : total}${series.map((one) => ` ${one.key} ${listOf(one.points)}`).join('')}${seriesMasked ? ' S?' : ''}`;
/** The groups that a result protects, be it a single cell. */
const protectedIn = ({ points, series, seriesMasked }: DataResult) =>
  seriesMasked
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
  test('the same groups hidden everywhere: the totals go too, or what they leave would be compared', () => {
    const small = resultsOf(REPAIRS, 3);
    // Eleven less 5 are 6 repairs in B and C, four less none are 4 failures: one repair of each did not fail.
    const [repairs, failures] = [small([5, 4, 2]), small([0, 3, 1])];
    expect([repairs, failures].map(viewOf)).toEqual(['A5,B?,C? 11', 'B?,C? 4']);
    expect(together([repairs, failures]).map(viewOf)).toEqual(['A5,B?,C? ?', 'B?,C? ?']);
  });
  test('a zone that the first one does not have: the others of the next one would say that it is a 0', () => {
    // Zone C has 2 repairs and no failure. A alone visible would then give 4 repairs to B, of which 3 failed.
    const failures = resultsOf(REPAIRS, 3)([5, 3, 0]);
    const rate = resultsOf(FAILURE_RATE, 3, {}, ['A', 'B'])([5, 3, 0], [5, 4, 2]);
    expect([failures, rate].map(viewOf)).toEqual([
      'A5,B3 8',
      expect.stringContaining('A100,B?,__others__? '),
    ]);
    expect(together([failures, rate]).map(viewOf)).toEqual(['A?,B? ?', 'A?,B? ?']);
  });
  test('« Autres » hidden for the year before with a total: the whole comparison goes, not the period', () => {
    const others = { key: OTHERS, label: 'Autres', value: 9, previous: null, previousMasked: true as const };
    const one: DataResult = {
      ...counts([50]),
      ...{ compare: 'previous-year', previousTotal: null, previousTotalMasked: true },
      points: [{ key: 'A', label: 'A', value: 50, previous: 40 }, others],
    };
    const whole: DataResult = {
      ...one,
      ...{ previousTotal: 90, previousTotalMasked: undefined },
      points: one.points.map(({ key, label, value }) => ({ key, label, value, previous: 45 })),
    };
    for (const { points } of together([one, whole]))
      expect(points).toMatchObject([50, 9].map((value) => ({ value, previous: null, previousMasked: true })));
  });
  test('no row at all in a crossed table hides nothing beside it', () => {
    const byOutcome = { splitBy: { kind: 'dimension', dimension: 'outcome', limit: 4 } } as const;
    const empty = resultsOf(REPAIRS, 5, byOutcome)([], []);
    const shown = { result: empty, others: [counts([40, 0, 0])], reference: null };
    expect(empty.series).toEqual([]);
    expect(maskTogether(shown)).toBe(shown);
  });
  test('once a group is hidden, rates no longer follow the number of rows, nor does what is beside them', () => {
    const rates = resultsOf(FAILURE_RATE, 5)([10, 15, 9, 8], [40, 30, 20, 18]);
    const repairs = resultsOf(REPAIRS, 5, {}, ['A', 'B', 'C', 'D'])([50, 60, 2, 4]);
    expect(rates.points.map(({ key }) => key).join('')).toBe('ABCD');
    for (const { points } of together([rates, repairs]))
      expect(points.map(({ key, masked }) => `${key}${masked ? '?' : ''}`).join('')).toBe('BAC?D?');
  });
  test('no group hidden: nothing changes', () => {
    for (const lists of [
      [
        [50, 60, 70],
        [20, 30, 40],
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
  test('a hidden group does not say whether its comparison was hidden', () => {
    const versus = { compare: 'previous-year', previousTotal: null, previousTotalMasked: true } as const;
    const [large, small] = [counts([50, 60, 70]), counts([2, 30, 40])];
    const points = small.points.map((point) =>
      point.key === 'A'
        ? { ...point, previous: null, previousMasked: true as const }
        : { ...point, previous: null },
    );
    const [first, second] = together([large, { ...small, ...versus, points }]) as [DataResult, DataResult];
    const marks = ({ points }: DataResult) => points.map(({ key, previousMasked }) => [key, previousMasked]);
    expect(marks(second)).toEqual([
      ['C', undefined],
      ['A', undefined],
      ['B', undefined],
    ]);
    // The other one is not compared.
    expect(marks(first).every(([, mark]) => mark === undefined)).toBe(true);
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
    // Nothing to compare: nothing is said about it. In the order of the first one.
    expect(shown[2]?.points).toEqual(plain.points.toSorted((a, b) => (a.key < b.key ? -1 : 1)));
    expect(shown[2]).not.toHaveProperty('previousTotalMasked');
  });
  test('the others that one of them alone has do not hide more groups', () => {
    const extra = counts([50, 60, 70]);
    const last = { key: OTHERS, label: 'Autres', value: null, masked: true as const };
    const shown = together([counts([50, 60, 70]), { ...extra, points: [...extra.points, last] }]);
    expect(shown[0]?.points).toEqual(extra.points);
  });
  test('without « Autres », the cells of a crossed table go with their row', () => {
    const byOutcome = { splitBy: { kind: 'dimension', dimension: 'outcome', limit: 4 } } as const;
    const first = resultsOf(REPAIRS, 5, byOutcome)([2, 30, 0], [3, 40, 0]);
    const other = resultsOf(REPAIRS, 5, byOutcome, ['A', 'B', OTHERS])([2, 30, 9], [3, 40, 11]);
    expect(other.series?.[0]?.points.at(-1)).toMatchObject({ key: OTHERS });
    for (const one of together([first, other])) {
      expect(dataResultSchema.parse(one)).toEqual(one);
      expect(JSON.stringify(one)).not.toContain(OTHERS);
    }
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

const BLOCKS = [
  ...(['all, failed', 'failed, all', 'all, rate', 'rate, failed', 'failed, rate'] as const),
  ...(['all, failed, rate', 'all, failed, fixed'] as const),
  ...(['crossed, all', 'crossed, failed', 'crossed, rate', 'crossed, failed, rate'] as const),
];
const isLong = !!process.env.DISCLOSURE_LONG;
/** Every case up to these sizes: the small numbers behind a hidden group that the whole block makes certain. */
test.each(
  [
    { threshold: 3, groups: 2, most: 10, inside: 5 },
    // Inside: large enough for a visible group beside two hidden ones.
    { threshold: 3, groups: 3, most: 6, inside: 5 },
    { threshold: 5, groups: 2, most: 14, inside: 8 },
    // Minutes: DISCLOSURE_LONG=1 pnpm exec vitest run together.test.ts
    ...(isLong
      ? [
          { threshold: 3, groups: 3, most: 9, inside: 7 },
          { threshold: 4, groups: 3, most: 8, inside: 7 },
          { threshold: 5, groups: 3, most: 9, inside: 8 },
          { threshold: 5, groups: 2, most: 18, inside: 13 },
        ]
      : []),
  ].flatMap((sizes) =>
    (sizes.groups === 3 ? [9, 2] : [9]).flatMap((limit) =>
      BLOCKS.filter((name) => isLong || limit === 9 || !name.startsWith('crossed')).map((name) => ({
        ...sizes,
        limit,
        name,
      })),
    ),
  ),
)(
  'threshold $threshold, $groups groups, at most $limit shown, $name: the block gives no small count away',
  (sizes) => {
    const { threshold, groups, most, inside, limit, name } = sizes;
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
      const keys = main.points.map(({ key }) => key);
      return [main, ...others.map(([model, ...lists]) => over(model, keys)(...lists))];
    };
    const count = over(REPAIRS);
    const byOutcome = resultsOf(REPAIRS, threshold, {
      groupBy,
      splitBy: { kind: 'dimension', dimension: 'outcome', limit: 4 },
    });
    const fixedOf = (all: number[], some: number[]) => all.map((n, i) => n - (some[i] ?? 0));
    // Repairs of each zone, and those that failed.
    const states = Array.from({ length: most + 1 }, (_, all) =>
      Array.from({ length: all + 1 }, (_, some) => [all, some] as const),
    ).flat();
    const blocks: Record<(typeof BLOCKS)[number], (all: number[], some: number[]) => DataResult[]> = {
      'all, failed': (all, some) => besides(count(all), [REPAIRS, some]),
      'all, rate': (all, some) => besides(count(all), [FAILURE_RATE, some, all]),
      // A zone without a failure is not in the first one.
      'failed, all': (all, some) => besides(count(some), [REPAIRS, all]),
      'rate, failed': (all, some) => besides(over(FAILURE_RATE)(some, all), [REPAIRS, some]),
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
    const block = blocks[name];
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
        results.flatMap((one) => {
          const keys = protectedIn(one);
          const folded = [...CODES].filter((code) => !one.points.some(({ key }) => key === code));
          return keys.includes(OTHERS) ? [...keys, ...folded] : keys;
        }),
      );
      const isSecret = (value: number, k: number) =>
        value > 0 && value < threshold && hidden.has(CODES[Math.floor(k / 3)] as string);
      seen.push({ view, secrets: values.map(isSecret) });
    }
    expect(seen.filter(({ secrets }) => secrets.includes(true)).length).toBeGreaterThan(100);
    // Known, see ADR 73: beyond the limit, a block that shows no value at all can still tell equal zones.
    const isBlank = (view: string) => limit < groups && !/\d/.test(view);
    const leaks = seen.filter(
      ({ view, secrets }) =>
        !isBlank(view) && secrets.some((isSecret, k) => isSecret && possible.get(view)?.[k]?.size === 1),
    );
    expect(leaks.map(({ view }) => `${name}: ${view}`)).toEqual([]);
  },
  isLong ? 1_200_000 : 15_000,
);
