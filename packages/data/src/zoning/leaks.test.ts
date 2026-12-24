/** What a reader works out from an entity, its reference and the difference between them, by trying every case. */
import { type DataRequest, type DataResult, type Indicator, neutralRequest } from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { parseCapabilities } from '../planner/capabilities.ts';
import { planRequest } from '../planner/plan.ts';
import { compute, type Table } from '../runtime/compute.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_TIME } from '../testing/indicators.ts';
import { layerAnswer, repairsIn } from '../testing/zonings.ts';
import { closeTo, maskedLike } from './reference.ts';

const scope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'UTC',
} as const;
const layer = parseCapabilities(layerAnswer(repairsIn([['Z01', 1]]), {}, false));
const alone: DataRequest = {
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'none' },
  compare: 'none',
};
/** Gives the result over the answers of the layer, one table for each query. Each one is computed once. */
function totals(
  indicator: Indicator,
  disclosureThreshold: number,
  groupBy: DataRequest['groupBy'] = alone.groupBy,
) {
  const [one, request] = [
    { ...indicator, disclosureThreshold },
    { ...alone, groupBy },
  ];
  const plan = planRequest(one, request, layer, scope);
  if (plan.kind === 'refused') throw new Error(plan.reason);
  const known = new Map<string, DataResult>();
  return (...tables: Table[]) => {
    const key = JSON.stringify(tables);
    const found =
      known.get(key) ?? compute({ indicator: one, request, plan, tables, updatedAt: null, queriedAt: '' });
    known.set(key, found);
    return found;
  };
}
const rowsIn = (tables: readonly Table[]) => {
  const total = Number(tables[1]?.[0]?.n);
  return tables.length === 2 ? { total, previousTotal: 0 } : null;
};
const known = new Map<string, ReturnType<typeof totals>>();
/** The reference as the client gives it. */
function refer(
  indicator: Indicator,
  threshold: number,
  own: DataResult,
  wide: Table[],
  rest: Table[],
  groups = 0,
) {
  const judge = (limit: number) => {
    const key = `${indicator.id} ${limit}`;
    const found = known.get(key) ?? totals(indicator, limit);
    known.set(key, found);
    return found;
  };
  const beside = {
    own,
    rest: judge(threshold)(...rest),
    near: judge(closeTo(threshold, own, groups))(...wide),
    all: rowsIn(wide),
    others: rowsIn(rest),
  };
  return maskedLike(judge(threshold)(...wide), beside, { ...indicator, disclosureThreshold: threshold });
}
type Case = {
  // What the reader has without the reference, then what the reference adds.
  before: string;
  after: string;
  // By name: a number that must stay open. Null: it is not small.
  secrets: Record<string, { value: number; small: boolean }>;
};
/** The small numbers that the reference alone makes certain. */
function leaksIn(cases: readonly Case[]): string[] {
  const possible = new Map<string, Set<number>>();
  const setOf = (view: string, name: string) => {
    const key = `${view} | ${name}`;
    const found = possible.get(key) ?? new Set<number>();
    possible.set(key, found);
    return found;
  };
  const viewOf = ({ before, after }: Case) => `${before} ${after}`;
  for (const one of cases)
    for (const [name, { value }] of Object.entries(one.secrets)) {
      setOf(one.before, name).add(value);
      setOf(viewOf(one), name).add(value);
    }
  return cases.flatMap((one) =>
    Object.entries(one.secrets).flatMap(([name, { value, small }]) =>
      small && setOf(one.before, name).size > 1 && setOf(viewOf(one), name).size === 1
        ? [`${name} = ${value}: ${viewOf(one)}`]
        : [],
    ),
  );
}
const upTo = (most: number) => Array.from({ length: most + 1 }, (_, i) => i);
const shownIn = ({ total, totalMasked }: DataResult) => (totalMasked ? '?' : String(total));
const isSmall = (count: number, threshold: number) => count > 0 && count < threshold;

describe('a count', () => {
  test.each([3, 5, 10])('threshold %d', (threshold) => {
    const total = totals(REPAIRS, threshold);
    const cases = upTo(59).flatMap((own) =>
      upTo(199).map((rest): Case => {
        const wide: Table = [{ n: own + rest }];
        const mine = total([{ n: own }]);
        const shown = refer(REPAIRS, threshold, mine, [wide], [[{ n: rest }]]);
        return {
          before: shownIn(mine),
          after: shownIn(shown),
          secrets: {
            // At the edge of the enumeration a single case is left, whatever is shown.
            own: { value: own, small: isSmall(own, threshold) && own + rest <= 199 },
            rest: { value: rest, small: isSmall(rest, threshold) },
          },
        };
      }),
    );
    expect(leaksIn(cases)).toEqual([]);
    // It still serves: only what is near the threshold is masked.
    expect(cases.filter(({ after }) => after === '?').length / cases.length).toBeLessThan(0.1);
  });
  test.each([3, 5])('in two groups, threshold %d', (threshold) => {
    const grouped = totals(REPAIRS, threshold, { kind: 'dimension', dimension: 'zone', limit: 5 });
    const sizes = upTo(2 * threshold + 2);
    const most = 40;
    const cases = sizes.flatMap((a) =>
      sizes.flatMap((b) =>
        upTo(most).map((rest): Case => {
          const table = (counts: number[]): Table =>
            counts.flatMap((n, i) => (n > 0 ? [{ zone_code: 'AB'[i] as string, zone_name: 'x', n }] : []));
          const mine = grouped(table([a, b]));
          const wide: Table = [{ n: a + b + rest }];
          const shown = refer(REPAIRS, threshold, mine, [wide], [[{ n: rest }]], (a && 1) + (b && 1));
          const inside = a + b + rest <= most;
          return {
            before: JSON.stringify([mine.points, shownIn(mine)]),
            after: shownIn(shown),
            secrets: {
              a: { value: a, small: isSmall(a, threshold) && inside },
              b: { value: b, small: isSmall(b, threshold) && inside },
              // Masked in the block, whatever its size.
              own: { value: a + b, small: mine.totalMasked === true && inside },
              rest: { value: rest, small: isSmall(rest, threshold) },
            },
          };
        }),
      ),
    );
    expect(leaksIn(cases)).toEqual([]);
  });
});

/** Both denominators are known: the numerators and what is left of them are to be protected. */
test.each([
  [3, 14],
  [5, 18],
])('a rate, threshold %d', (threshold, most) => {
  const total = totals(FAILURE_RATE, threshold);
  const tables = (some: number, all: number): [Table, Table] => [[{ n: some }], [{ n: all }]];
  const cases: Case[] = [];
  for (const all of upTo(most))
    for (const others of upTo(most))
      for (const some of upTo(all))
        for (const elsewhere of upTo(others)) {
          const mine = total(...tables(some, all));
          const wide = tables(some + elsewhere, all + others);
          const shown = refer(FAILURE_RATE, threshold, mine, wide, tables(elsewhere, others));
          const small = (count: number, of: number) =>
            isSmall(count, threshold) || isSmall(of - count, threshold);
          cases.push({
            before: `${all} ${others} ${shownIn(mine)}`,
            after: shownIn(shown),
            secrets: {
              own: { value: some, small: small(some, all) },
              rest: { value: elsewhere, small: small(elsewhere, others) },
            },
          });
        }
  expect(leaksIn(cases)).toEqual([]);
});

/** Every denominator is known. The block shows two groups, or hides them all when that is not enough. */
test.each([
  { threshold: 3, sizes: [0, 1, 2, 3, 4, 5, 6, 7, 8], elsewhere: [0, 1, 2, 3, 4, 5, 6, 8, 10] },
  { threshold: 5, sizes: [5, 8, 9, 10], elsewhere: [0, 5, 8, 9, 10, 12, 16] },
])('a rate in two groups, threshold $threshold', ({ threshold, sizes, elsewhere }) => {
  const grouped = totals(FAILURE_RATE, threshold, { kind: 'dimension', dimension: 'zone', limit: 5 });
  const table = (counts: number[]): Table =>
    counts.flatMap((n, i) => (n > 0 ? [{ zone_code: 'AB'[i] as string, zone_name: 'x', n }] : []));
  const cases: Case[] = [];
  // The total is masked for its groups only.
  let hiddenWhole = 0;
  const partsOf = (all: number) => upTo(all).map((some) => ({ some, all }));
  const small = ({ some, all }: { some: number; all: number }) =>
    isSmall(some, threshold) || isSmall(all - some, threshold);
  for (const a of sizes.flatMap(partsOf))
    for (const b of sizes.filter((size) => size >= a.all).flatMap(partsOf)) {
      const own = { some: a.some + b.some, all: a.all + b.all };
      const mine = grouped(table([a.some, b.some]), table([a.all, b.all]));
      if (mine.totalMasked && ![own, { some: a.all, all: 0 }, { some: b.all, all: 0 }].some(small))
        hiddenWhole++;
      for (const rest of elsewhere.flatMap(partsOf)) {
        const wide: Table[] = [[{ n: own.some + rest.some }], [{ n: own.all + rest.all }]];
        const left: Table[] = [[{ n: rest.some }], [{ n: rest.all }]];
        const shown = refer(FAILURE_RATE, threshold, mine, wide, left, (a.all && 1) + (b.all && 1));
        const points = mine.points.map(({ key, value, masked }) => `${key}${masked ? '?' : value}`);
        cases.push({
          before: `${a.all} ${b.all} ${rest.all} ${points} ${shownIn(mine)}`,
          after: shownIn(shown),
          secrets: {
            a: { value: a.some, small: small(a) },
            b: { value: b.some, small: small(b) },
            own: { value: own.some, small: mine.totalMasked === true },
            rest: { value: rest.some, small: small(rest) },
          },
        });
      }
    }
  expect(hiddenWhole).toBeGreaterThan(0);
  expect(leaksIn(cases)).toEqual([]);
});

/** The numbers of values are known, which is more than the page says. Each value is from 0 to 4. */
test.each([
  ['a sum', PARTS],
  ['a mean', WAIT_TIME],
])('%s, threshold 3', (_, indicator) => {
  const total = totals(indicator, 3);
  const table = (c: number, s: number): Table => [{ n: c, c, s: c === 0 ? null : s }];
  const cases: Case[] = [];
  for (const c of upTo(6))
    for (const others of upTo(6))
      for (const s of upTo(4 * c))
        for (const elsewhere of upTo(4 * others)) {
          const mine = total(table(c, s));
          const wide = table(c + others, s + elsewhere);
          const shown = refer(indicator, 3, mine, [wide], [table(others, elsewhere)]);
          cases.push({
            before: `${c} ${others} ${shownIn(mine)}`,
            after: shownIn(shown),
            secrets: {
              // A reader does not know the greatest value: a sum near it is not certain for that.
              own: { value: s, small: isSmall(c, 3) && s + elsewhere <= 4 * others },
              rest: { value: elsewhere, small: isSmall(others, 3) },
            },
          });
        }
  expect(leaksIn(cases)).toEqual([]);
});
