// Small tables of repairs, and a reader who tries the tables that a page allows, one after the other: a value is
// found when no other table has another one. The reader shares nothing with the code under test. It knows the zones
// of each region, that repairs and minutes are whole, and what every number of the page says of them.
import type { Entity, Indicator } from '../../schema/index.ts';
import type { Shown, Zones } from '../protect.ts';
import {
  type Asked,
  type Atom,
  answer,
  answers,
  FAILURE_RATE,
  FAILURES,
  MEAN_MINUTES,
  MINUTES,
  MONTHS,
  numbersOf,
  REGION_OF,
  REPAIRS,
  random,
  solver,
  termsOf,
} from './index.ts';

const ZONES = Object.keys(REGION_OF);
export const ZONINGS: readonly Zones[] = [
  {
    id: 'zone',
    parent: 'region',
    entities: Object.entries(REGION_OF).map(([code, parent]) => ({ code, parent })),
  },
  { id: 'region', parent: null, entities: ['R1', 'R2'].map((code) => ({ code, parent: null })) },
];

const NONE = { kind: 'none' } as const;
const MONTH = { kind: 'time', unit: 'month' } as const;
const QUARTER = { kind: 'time', unit: 'quarter' } as const;
const ZONE = { kind: 'dimension', dimension: 'zone', name: 'Zone' } as const;
const KIND = { kind: 'dimension', dimension: 'kind', name: 'Type' } as const;
const REGION = { kind: 'dimension', dimension: 'region', name: 'Région' } as const;
const R1: Entity = { level: 'region', code: 'R1' };
const A: Entity = { level: 'zone', code: 'A' };
// From the first month compared with to the last one shown.
const LONG = { from: '2023-01-01', to: '2024-06-30' };
const HALF = { from: '2024-01-01', to: '2024-06-30' };
const PERIODS = [
  HALF,
  HALF,
  { from: '2024-01-01', to: '2024-03-31' },
  { from: '2024-02-01', to: '2024-02-29' },
  { from: '2024-02-01', to: '2024-05-31' },
];

/** What the pages of a family are made of. `split`: one block in this many. */
type Family = {
  indicators: readonly Indicator[];
  by: readonly Asked['by'][];
  entities: readonly (Entity | null)[];
  split: number;
  periods: number;
  compared: number;
  // Repairs of 0 minutes too.
  isFree?: boolean;
  // One list of minutes in this many asks for a spread.
  spread?: number;
  // Some blocks cover both a period and the one that it is compared with.
  isLong?: boolean;
  // One row or two for each zone, and the number of rows of the longer period.
  isFew?: boolean;
};
const plain: Family = {
  indicators: [REPAIRS, REPAIRS, FAILURES],
  by: [NONE, ZONE, ZONE, KIND],
  entities: [null],
  ...{ split: 0, periods: 1, compared: 0 },
};
export const FAMILIES = {
  zones: { ...plain, entities: [null, null, A, { level: 'zone', code: 'D' }], periods: 2 },
  regions: { ...plain, by: [NONE, ZONE, ZONE, KIND, REGION], entities: [null, R1, R1, A], split: 5 },
  crossed: { ...plain, by: [ZONE, KIND, REGION], entities: [null, R1, R1], split: 2 },
  rates: {
    ...plain,
    indicators: [REPAIRS, FAILURE_RATE, FAILURE_RATE, FAILURES],
    entities: [null, R1],
    split: 5,
  },
  sums: { ...plain, indicators: [REPAIRS, MINUTES, MINUTES, MEAN_MINUTES], entities: [null, R1], split: 5 },
  means: { ...plain, indicators: [REPAIRS, MINUTES, MEAN_MINUTES, MEAN_MINUTES], periods: 2 },
  periods: {
    ...plain,
    by: [NONE, NONE, MONTH, QUARTER, ZONE],
    entities: [null, R1],
    periods: 5,
    compared: 3,
  },
  costs: {
    indicators: [REPAIRS, MINUTES, MINUTES, MEAN_MINUTES],
    by: [NONE, NONE, MONTH, MONTH, QUARTER, ZONE],
    entities: [null, null, R1, { level: 'region', code: 'R2' }],
    ...{ split: 6, periods: 5, compared: 2, isFree: true },
  },
  // Many are so small that the whole table, or its comparison, is hidden.
  tables: {
    indicators: [REPAIRS, REPAIRS, FAILURES, MINUTES],
    by: [NONE, ZONE, KIND, REGION, MONTH],
    entities: [null, null, R1],
    ...{ split: 1, periods: 2, compared: 2 },
  },
  mixed: {
    indicators: [REPAIRS, REPAIRS, FAILURES, FAILURE_RATE, MINUTES, MEAN_MINUTES],
    by: [NONE, ZONE, ZONE, KIND, REGION, MONTH, QUARTER],
    entities: [null, null, R1, A],
    ...{ split: 4, periods: 5, compared: 5 },
  },
  spreads: {
    indicators: [REPAIRS, REPAIRS, FAILURES, MINUTES, MEAN_MINUTES, MEAN_MINUTES],
    by: [NONE, ZONE, ZONE, REGION, KIND, MONTH],
    entities: [null, null, R1, A],
    ...{ split: 8, periods: 2, compared: 2, spread: 2, isLong: true },
  },
  versus: {
    indicators: [REPAIRS, REPAIRS, FAILURES, FAILURE_RATE, MINUTES],
    by: [NONE, ZONE, ZONE, REGION, KIND],
    entities: [null, null, R1, A],
    ...{ split: 4, periods: 2, compared: 2, isLong: true },
  },
  // One or two repairs for each zone, in compared lists, beside their number in a period that has both.
  few: {
    indicators: [MINUTES, MEAN_MINUTES, FAILURE_RATE, REPAIRS],
    by: [NONE, ZONE, ZONE, ZONE, REGION, KIND],
    entities: [null, null, null, R1],
    ...{ split: 0, periods: 2, compared: 1, isLong: true, isFew: true },
  },
} satisfies Record<string, Family>;

export type SmallPage = { world: World; shown: Map<string, Shown>; threshold: number };
export type World = readonly (Atom & { count: number; minutes: number })[];
type Engine = (world: World, asked: Asked) => Shown;
/** `engine`: what computes a result, and masks it alone. */
export function smallPage(name: keyof typeof FAMILIES, seed: number, engine: Engine = answer): SmallPage {
  const family: Family = FAMILIES[name];
  const { next, pick } = random(((seed + 1) * 7919 * 48271) % 2147483647);
  const zones = pick([['A', 'B', 'C'], ['A', 'B', 'D'], ZONES]);
  const kinds = ['x', 'y', 'z'].slice(0, 1 + next(3));
  const months = ['2024-02', '2024-01', '2024-04', '2023-02', '2023-04'].slice(0, family.periods > 1 ? 5 : 1);
  const size = pick([2, 4, 9]);
  const few =
    family.isFew &&
    new Set(
      zones.flatMap((zone) =>
        Array.from({ length: next(4) === 0 ? 2 : 1 }, () =>
          [pick(months), zone, pick(kinds), next(2) === 0].join(),
        ),
      ),
    );
  const world = MONTHS.flatMap((month) =>
    zones.flatMap((zone, i) =>
      kinds.flatMap((kind) =>
        [false, true].map((failed) => {
          const isSome = !few && months.includes(month) && next(3) > 0;
          const count = few
            ? Number(few.has([month, zone, kind, failed].join()))
            : isSome
              ? Math.floor(next(size * (i + 1)) / (failed ? 2 : 1))
              : 0;
          const least = family.isFree ? 0 : count;
          const minutes = count === 0 ? 0 : least + next(3 * count);
          return { zone, kind, month, failed, count, minutes };
        }),
      ),
    ),
  );
  const threshold = pick([3, 3, 5]);
  const periods = Array.from({ length: family.periods }, () => pick(PERIODS));
  const asked = Array.from({ length: 2 + next(4) }, (_, i): Asked => {
    const indicator = {
      ...pick(family.indicators),
      disclosureThreshold: i === 0 ? threshold : pick([threshold, null]),
    };
    const by = pick(family.by);
    const isSplit = by.kind !== 'none' && family.split > 0 && next(family.split) === 0;
    const split = isSplit
      ? pick<NonNullable<Asked['split']>>(
          by === KIND ? [ZONE, REGION] : [KIND, KIND, by === MONTH ? ZONE : KIND],
        )
      : undefined;
    const compared = family.compared > 0 && next(family.compared) === 0;
    const one = {
      ...{ indicator, by, split, compared },
      entity: pick(family.entities),
      limit: pick([2, 3, 50, 50]),
      period: pick(periods),
    };
    const ofMinutes = indicator.measure.kind === 'sum' || indicator.measure.kind === 'mean';
    if (family.spread && ofMinutes && !split && by.kind !== 'none' && next(family.spread) === 0)
      return { ...one, spread: true };
    if (few && i === 0)
      return {
        ...one,
        indicator: { ...REPAIRS, disclosureThreshold: threshold },
        by: NONE,
        period: LONG,
        compared: false,
      };
    if (family.isLong && !few && by.kind !== 'time' && next(3) === 0)
      return { ...one, period: LONG, compared: false };
    return one;
  });
  const shown = answers(world, asked, engine);
  // That of the page, where a spread asks for more.
  const [first] = shown.values();
  return { world, shown, threshold: first?.indicator.disclosureThreshold ?? threshold };
}

// A sum of unknowns, between two limits.
type Sum = readonly (readonly [unknown: number, by: number])[];
type Limit = { sum: Sum; least: number; most: number };
// Far more than any of these tables needs.
const MOST = 5000;
// Enough to clear most values at once. The solver judges the others.
const QUICK = 10;
// What the solver finds is tried again: its rounding errors have raised false alarms.
const PATIENT = 5000;

/** A table that respects the limits, as near as possible to `near`. Null: there is none. Undefined: not known. */
export function tableWithin(
  limits: readonly Limit[],
  near: readonly number[],
  steps = QUICK,
): number[] | null | undefined {
  function narrow(low: number[], high: number[]): boolean {
    let more = true;
    for (let pass = 0; more && pass < 60; pass++) {
      more = false;
      for (const { sum, least, most } of limits) {
        let [from, to] = [0, 0];
        for (const [i, by] of sum) {
          const [a, b] = [by * (low[i] as number), by * (high[i] as number)];
          from += Math.min(a, b);
          to += Math.max(a, b);
        }
        if (from > most || to < least) return false;
        for (const [i, by] of sum) {
          const [l, h] = [low[i] as number, high[i] as number];
          // What the others leave to this one.
          const room = [
            least - (to - Math.max(by * l, by * h)),
            most - (from - Math.min(by * l, by * h)),
          ] as const;
          const [a, b] = by > 0 ? [room[0] / by, room[1] / by] : [room[1] / by, room[0] / by];
          const [newLow, newHigh] = [Math.max(l, Math.ceil(a)), Math.min(h, Math.floor(b))];
          if (newLow > newHigh) return false;
          if (newLow === l && newHigh === h) continue;
          low[i] = newLow;
          high[i] = newHigh;
          more = true;
          from += Math.min(by * newLow, by * newHigh) - Math.min(by * l, by * h);
          to += Math.max(by * newLow, by * newHigh) - Math.max(by * l, by * h);
        }
      }
    }
    return true;
  }
  function visit(low: number[], high: number[]): number[] | null | undefined {
    if (steps-- <= 0) return undefined;
    if (!narrow(low, high)) return null;
    let [at, width] = [-1, Infinity];
    for (let i = 0; i < low.length; i++) {
      const own = (high[i] as number) - (low[i] as number);
      if (own > 0 && own < width) [at, width] = [i, own];
    }
    if (at < 0) return low;
    const [l, h] = [low[at] as number, high[at] as number];
    const middle = Math.min(h, Math.max(l, near[at] as number));
    let isKnown = true;
    for (const [from, to] of [
      [middle, middle],
      [l, middle - 1],
      [middle + 1, h],
    ] as const) {
      if (from > to) continue;
      const found = visit(low.with(at, from), high.with(at, to));
      if (found) return found;
      if (found === undefined) isKnown = false;
    }
    return isKnown ? null : undefined;
  }
  return visit(
    near.map(() => 0),
    near.map(() => MOST),
  );
}

export type Reading = {
  // Values that the page hides, or small counts, that a reader finds with sums and bounds.
  found: string[];
  // Only by trying whole numbers one after the other, and quickly: a known limit.
  patient: string[];
  // The solver lost its digits.
  unread: string[];
};
type Target = { name: string; sums: Sum[]; truths: number[]; step: number };

/** What the reader finds on a page. `patience`: how long to look for a false alarm. `world` only says where to start, and which values are to be hidden. */
export function read({ world, shown, threshold }: SmallPage, patience = PATIENT): Reading {
  // A repair may have no known type. It has a zone: the reader knows them all.
  // The other months of 2023 are one: nothing tells them apart.
  const isLong = [...shown.values()].some(({ result }) => result.period?.from === LONG.from);
  const every: Atom[] = [...MONTHS, ...(isLong ? ['2023-09'] : [])].flatMap((month) =>
    ZONES.flatMap((zone) =>
      [...new Set(world.map(({ kind }) => kind)), '?'].flatMap((kind) =>
        [false, true].map((failed) => ({ zone, kind, month, failed })),
      ),
    ),
  );
  const truths = new Map(world.map((one) => [`${one.month} ${one.zone} ${one.kind} ${one.failed}`, one]));
  // Repairs first, then minutes.
  const truth = [
    ...every.map((atom) => truths.get(`${atom.month} ${atom.zone} ${atom.kind} ${atom.failed}`)?.count ?? 0),
    ...every.map(
      (atom) => truths.get(`${atom.month} ${atom.zone} ${atom.kind} ${atom.failed}`)?.minutes ?? 0,
    ),
  ];
  type Test = (atom: Atom) => boolean;
  type Weights = readonly number[];
  const zero = every.map(() => 0);
  const repairs = (test: Test, by = 1): Weights => [...every.map((atom) => (test(atom) ? by : 0)), ...zero];
  const minutes = (test: Test, by = 1): Weights => [...zero, ...every.map((atom) => (test(atom) ? by : 0))];
  const plus = (a: Weights, b: Weights): Weights => a.map((one, i) => one + (b[i] as number));
  const worthOf = (weights: Weights) => weights.reduce((sum, by, i) => sum + by * (truth[i] as number), 0);
  /** The smallest whole numbers with this ratio. */
  const fraction = (value: number): [number, number] => {
    let below = 1;
    while (Math.abs(Math.round(value * below) - value * below) > 1e-9 * below) below++;
    return [Math.round(value * below), below];
  };

  const limits: { weights: Weights; least: number; most: number }[] = [];
  const targets: { name: string; weights: Weights[]; step: number }[] = [];
  const steps = new Map<string, number>();
  const limit = (weights: Weights, least: number, most = least) => {
    const value = worthOf(weights);
    if (value < least || value > most) throw new Error('the reader misunderstands the page');
    limits.push({ weights, least, most });
  };
  const pages = [...shown].map(([block, one]) => ({
    block,
    one,
    ...numbersOf(one),
    terms: termsOf(one.indicator),
  }));
  const counted = pages.flatMap(({ terms: [top] }): Test[] => [top, (atom) => !top(atom)]);
  const least: Weights[] = [];
  for (const { block, one, numbers, empty, named, isNamed, ordered, terms } of pages) {
    const { measure } = one.indicator;
    const [top, below] = terms;
    // The largest groups first, by what they add up or by their rows.
    const sizeOf = (test: Test) =>
      measure.kind === 'sum' ? minutes(test) : repairs((atom) => test(atom) && (below ?? top)(atom));
    for (const [first, second] of ordered)
      limit(
        plus(
          sizeOf(first),
          sizeOf(second).map((one) => -one),
        ),
        0,
        Infinity,
      );
    if (!one.result.totalMasked)
      for (const test of empty)
        limit(
          repairs((a) => test(a) && (below ?? top)(a)),
          0,
        );
    for (const { test, least } of named) {
      const weights = repairs((a) => test(a) && (below ?? top)(a));
      limit(weights, least, Infinity);
      // In both periods together, when the list is compared: no number of the page has this one.
      const count = worthOf(weights);
      if (count < threshold) targets.push({ name: `${block} named`, weights: [weights], step: 1 });
    }
    for (const { test, value, masked, beside, crossed, place } of numbers) {
      const name = `${block} ${place}`;
      const some = repairs((atom) => test(atom) && top(atom));
      const all = repairs(test);
      const spent = minutes(test);
      if (masked) {
        if (!crossed && !beside) least.push(measure.kind === 'count' ? some : all);
        if (measure.kind === 'count') targets.push({ name, weights: [some], step: 1 });
        else if (measure.kind === 'sum') targets.push({ name, weights: [spent], step: 0 });
        else targets.push({ name, weights: measure.kind === 'mean' ? [spent, all] : [some, all], step: 1 });
      } else if (measure.kind === 'count') limit(some, value as number);
      else if (measure.kind === 'sum') {
        limit(spent, value ?? 0);
        // No sum is not a sum of 0, which a table of two groupings writes for both.
        if (value === null && !isNamed) limit(all, 0);
        if (value || (value === 0 && !crossed)) limit(all, threshold, Infinity);
      } else if (value === null) limit(all, 0);
      else {
        const [part, of] = fraction(measure.kind === 'rate' ? value / 100 : value);
        const [weights, by] =
          measure.kind === 'rate' ? [some, repairs(test, -part)] : [spent, repairs(test, -part)];
        limit(
          plus(
            weights.map((one) => one * of),
            by,
          ),
          0,
        );
        // Fewer rows, or fewer of what is counted, or that is left out, would be hidden.
        limit(all, Math.max(threshold, measure.kind === 'rate' ? of : 1), Infinity);
        if (measure.kind === 'rate') {
          if (part > 0) limit(some, threshold, Infinity);
          if (part < of)
            limit(
              plus(
                all,
                some.map((one) => -one),
              ),
              threshold,
              Infinity,
            );
        }
        for (const [sum, step] of [
          [all, of],
          [measure.kind === 'rate' ? some : spent, part],
        ] as const)
          if (step > 0) steps.set(sum.join(), Math.max(step, steps.get(sum.join()) ?? 1));
      }
      for (const term of counted) {
        const weights = repairs((atom) => test(atom) && term(atom));
        const count = worthOf(weights);
        if (count > 0 && count < threshold)
          targets.push({ name: `${name} rows`, weights: [weights], step: 1 });
      }
    }
  }
  // Zeros are shown, but the last resort is to mask them too.
  if (least.every((weights) => worthOf(weights) > 0))
    for (const weights of least) limit(weights, 1, Infinity);

  // What nothing tells apart is one unknown.
  const unique = new Map(
    targets
      .filter(({ weights }) => weights.every((one) => worthOf(one) > 0))
      .map((one) => [one.weights.map(String).join(' '), one]),
  );
  const all = [
    ...limits.map(({ weights }) => weights),
    ...[...unique.values()].flatMap(({ weights }) => weights),
  ];
  const groups = [
    ...Map.groupBy(truth.keys(), (i) => `${i < every.length} ${all.map((weights) => weights[i])}`).values(),
  ].filter(([first = 0]) => all.some((weights) => weights[first] !== 0));
  const sumOf = (weights: Weights): Sum =>
    groups.flatMap(([first = 0], i) => (weights[first] ? [[i, weights[first]] as const] : []));
  const start = groups.map((group) => group.reduce((sum, i) => sum + (truth[i] as number), 0));
  const known = new Map(
    limits.map(({ weights, least, most }): [string, Limit] => [
      `${weights} ${least} ${most}`,
      { sum: sumOf(weights), least, most },
    ]),
  );
  // No minutes without repairs: far less than 200 each, but a larger number would be too much for the solver.
  const groupOf = new Map(groups.flatMap((group, i) => group.map((atom) => [atom, i] as const)));
  const spent = groups.flatMap((group, i): Limit[] => {
    if ((group[0] as number) < every.length) return [];
    const counts = new Set(group.map((atom) => groupOf.get(atom - every.length)));
    if (counts.has(undefined)) return [];
    const sum = [[i, -1], ...[...counts].map((one) => [one as number, 200])] as [number, number][];
    return [{ sum, least: 0, most: Infinity }];
  });
  const page = [...[...known.values()].filter(({ sum }) => sum.length > 0), ...spent];
  const aims = [...unique.values()].map(
    ({ name, weights, step }): Target => ({
      name,
      sums: weights.map(sumOf),
      truths: weights.map(worthOf),
      step: step && Math.max(...weights.map((one) => steps.get(one.join()) ?? 1)),
    }),
  );
  const at = (table: readonly number[], sum: Sum) =>
    sum.reduce((all, [i, by]) => all + by * (table[i] as number), 0);

  const reading: Reading = { found: [], patient: [], unread: [] };
  const open = new Set<Sum>(aims.flatMap(({ sums }) => sums));
  const valueAt = new Map(
    aims.flatMap(({ sums, truths }) => sums.map((sum, i) => [sum, truths[i] as number])),
  );
  const isUnsure = new Set<Sum>();
  /** Looks for a table with another value. It may answer for the other sums too. */
  function tryOthers(sum: Sum, steps?: number): void {
    const value = valueAt.get(sum) as number;
    for (const [least, most] of [
      [value + 1, Infinity],
      [0, value - 1],
    ] as const) {
      if (!open.has(sum)) return;
      const table = tableWithin([{ sum, least, most }, ...page], start, steps);
      if (table === undefined) isUnsure.add(sum);
      if (table) for (const one of [...open]) if (at(table, one) !== valueAt.get(one)) open.delete(one);
    }
  }
  for (const sum of [...open]) tryOthers(sum);
  const isBounded = boundsOf(page, groups.length);
  for (const { name, sums, truths, step } of aims) {
    if (!sums.every((sum) => open.has(sum))) continue;
    let isFound: boolean;
    try {
      isFound = sums.every((sum) => isBounded(sum, step, valueAt.get(sum) as number));
    } catch {
      // Too many digits for the solver.
      reading.unread.push(name);
      continue;
    }
    if (isFound) for (const sum of sums) tryOthers(sum, patience);
    if (!sums.every((sum) => open.has(sum))) continue;
    if (isFound) reading.found.push(`${name} = ${truths.join('/')}`);
    else if (!sums.some((sum) => isUnsure.has(sum))) reading.patient.push(`${name} = ${truths.join('/')}`);
  }
  return reading;
}

/** Whether the limits alone, without trying whole numbers, leave a single multiple of `step`. */
function boundsOf(
  limits: readonly Limit[],
  width: number,
): (sum: Sum, step: number, truth: number) => boolean {
  const lows = limits.filter(({ most }) => most === Infinity);
  const size = width + lows.length;
  const rowOf = (sum: Sum, low = -1) => {
    const by: number[] = Array.from({ length: size }, (_, i) => (low >= 0 && i === width + low ? -1 : 0));
    for (const [i, one] of sum) by[i] = one;
    return by;
  };
  let reader: ReturnType<typeof solver> | null = null;
  return (sum, step, truth) => {
    reader ??= solver(
      size,
      limits.map((one) => ({ by: rowOf(one.sum, lows.indexOf(one)), value: one.least })),
    );
    const { least, most } = reader.limitsOf(rowOf(sum));
    if (least > truth + 1e-3 || most < truth - 1e-3) throw new Error('the solver lost its digits');
    const unit = step || 1;
    if (step === 0) return most - least < 1e-3;
    return Math.floor(most / unit + 1e-3) <= Math.ceil(least / unit - 1e-3);
  };
}
