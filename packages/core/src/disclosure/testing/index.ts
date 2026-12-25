// Imaginary pages, masked block by block, and a reader who tries to find what they hide. The reader shares nothing
// with the code under test: it knows neither cells nor equations of totals, only a table of small unknown numbers,
// one for each zone, kind, month and outcome, and what every visible number of the page says of their sums.
import type { DataPoint, DataResult, Entity, Indicator } from '../../schema/index.ts';
import type { Shown } from '../protect.ts';
import { withPageThreshold } from '../threshold.ts';

export const REPAIRS: Indicator = {
  id: 'repairs',
  version: 1,
  subject: 'workshop',
  name: 'Réparations',
  definition: 'Nombre de réparations.',
  keywords: [],
  icon: null,
  updateEvery: null,
  source: { layerUrl: 'https://portal.example/repairs/0', label: 'Atelier' },
  measure: { kind: 'count' },
  date: { field: 'repaired_on', precision: 'day', finest: 'day' },
  entityFields: { zone: 'zone_code', region: 'region_code' },
  dimensions: [
    { id: 'zone', name: 'Zone', field: 'zone_code', zoning: 'zone' },
    { id: 'region', name: 'Région', field: 'region_code', zoning: 'region' },
    { id: 'kind', name: 'Type', field: 'kind', zoning: null },
  ],
  references: [],
  sentence: null,
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: 5,
};
export const FAILED = "outcome = 'failed'";
export const FAILURES: Indicator = {
  ...REPAIRS,
  id: 'failures',
  name: 'Échecs',
  measure: { kind: 'count', where: FAILED },
};
export const FAILURE_RATE: Indicator = {
  ...REPAIRS,
  id: 'failure-rate',
  name: 'Taux d’échec',
  measure: {
    kind: 'rate',
    numerator: { kind: 'count', where: FAILED },
    denominator: { kind: 'count' },
    per: 100,
  },
  unit: '%',
  additivity: 'ratio',
};

export const MINUTES: Indicator = {
  ...REPAIRS,
  id: 'minutes',
  name: 'Minutes',
  measure: { kind: 'sum', field: 'minutes' },
};
export const MEAN_MINUTES: Indicator = {
  ...REPAIRS,
  id: 'mean-minutes',
  name: 'Minutes par réparation',
  measure: { kind: 'mean', field: 'minutes' },
  additivity: 'ratio',
};
export const REGION_OF: Record<string, string> = { A: 'R1', B: 'R1', C: 'R1', D: 'R2', E: 'R2' };

// Park-Miller, exact in a double.
export function random(seed: number) {
  let state = seed;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
  return { next, pick: <T>(list: readonly T[]) => list[next(list.length)] as T };
}

// One for each zone, kind, month and outcome.
export type Atom = { zone: string; kind: string; month: string; failed: boolean };
// `minutes`: of all these repairs together.
type World = readonly (Atom & { count: number; minutes?: number })[];
type Test = (atom: Atom) => boolean;
export const MONTHS = Array.from(
  { length: 12 },
  (_, i) => `${i < 6 ? 2023 : 2024}-${String((i % 6) + 1).padStart(2, '0')}`,
);
const HALF = { from: '2024-01-01', to: '2024-06-30' };
const PERIODS = [
  HALF,
  HALF,
  { from: '2024-01-01', to: '2024-03-31' },
  { from: '2024-04-01', to: '2024-06-30' },
  { from: '2024-02-01', to: '2024-02-29' },
  { from: '2024-01-01', to: '2024-02-29' },
  { from: '2024-02-01', to: '2024-05-31' },
];
const OTHERS = '__others__';
const codeOf = (atom: Atom, dimension: string) =>
  dimension === 'region' ? REGION_OF[atom.zone] : atom[dimension as 'zone' | 'kind'];
const isIn = (month: string, { from, to }: { from: string; to: string }) =>
  month >= from.slice(0, 7) && month <= to.slice(0, 7);

function groupTest(by: DataResult['grouping'], key: string, keys: readonly string[]): Test {
  if (by.kind === 'none') return () => true;
  if (by.kind === 'time') {
    if (by.unit === 'month') return ({ month }) => month === key;
    return ({ month }) => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5)) / 3)}` === key;
  }
  return (atom) => {
    const code = codeOf(atom, by.dimension) as string;
    return key === OTHERS ? !keys.includes(code) : code === key;
  };
}
/** Every number that a result holds, and the rows it is about. `previous`: one year before. */
export function numbersOf({ result, entity }: Shown) {
  const { period, points, grouping, split, series, total, totalMasked } = result;
  const inside: Test = (atom) =>
    (!entity || codeOf(atom, entity.level) === entity.code) && (!period || isIn(atom.month, period));
  type Shape = {
    test: Test;
    value: number | null;
    masked: boolean;
    // The comparison of a hidden point: hidden too, even when there was nothing.
    beside: boolean;
    crossed: boolean;
    place: string;
  };
  const found: Shape[] = [];
  const add = (
    test: Test,
    { value, masked, previous, previousMasked }: Omit<DataPoint, 'key' | 'label' | 'spread'>,
    place: string,
    crossed = false,
  ) => {
    const all: Test = (atom) => inside(atom) && test(atom);
    found.push({ test: all, value, masked: masked === true, beside: false, crossed, place });
    if (previous === undefined) return;
    const before: Test = (atom) =>
      atom.month < '2024' && all({ ...atom, month: `2024${atom.month.slice(4)}` });
    found.push({
      test: before,
      value: previous ?? null,
      // A point is hidden with its comparison; a total is not.
      masked: previousMasked === true || (masked === true && place !== '*'),
      beside: masked === true && place !== '*',
      crossed,
      place: `previous:${place}`,
    });
  };
  const { previousTotal, previousTotalMasked } = result;
  add(
    () => true,
    {
      value: total,
      masked: totalMasked,
      previous: previousTotal,
      previousMasked: previousTotalMasked,
    },
    '*',
  );
  const keys = points.map(({ key }) => key);
  const others = (series ?? []).map(({ key }) => key);
  for (const point of points) add(groupTest(grouping, point.key, keys), point, point.key);
  for (const one of series ?? []) {
    const column = groupTest(split as DataResult['grouping'], one.key, others);
    for (const point of one.points) {
      const row = groupTest(grouping, point.key, keys);
      add((atom) => row(atom) && column(atom), point, `${one.key}/${point.key}`, true);
    }
  }
  // Without "others", the groups named are all of them.
  const empty: Test[] = [];
  // The columns of a table are only all there when one of its cells is shown.
  for (const [by, names, isCrossed] of [
    [grouping, keys, false],
    [split, others, true],
  ] as const)
    if (
      by?.kind === 'dimension' &&
      !names.includes(OTHERS) &&
      found.some(({ masked, crossed }) => !masked && (crossed || !isCrossed))
    )
      empty.push((atom) => inside(atom) && !names.includes(codeOf(atom, by.dimension) as string));
  // A list names what has rows, in one of the two periods. « Others » are two groups or more.
  const isCompared = result.compare !== 'none';
  const named = (
    [
      [grouping, keys],
      [split, others],
    ] as const
  ).flatMap(([by, names]) =>
    by?.kind !== 'dimension'
      ? []
      : names.map((key) => {
          const now: Test = (atom) => inside(atom) && groupTest(by, key, names)(atom);
          const test: Test = (atom) =>
            now(atom) ||
            (isCompared && atom.month < '2024' && now({ ...atom, month: `2024${atom.month.slice(4)}` }));
          return { test, least: key === OTHERS ? 2 : 1 };
        }),
  );
  // Each group and the next one, « Autres » apart. Once a number is hidden, the order follows what is shown.
  const isHidden = (point: DataPoint) => point.masked || point.previousMasked;
  const isBySize = !(
    totalMasked ||
    result.previousTotalMasked ||
    result.seriesMasked ||
    [points, ...(series ?? []).map((one) => one.points)].some((some) => some.some(isHidden))
  );
  const ordered = (
    [
      [grouping, keys],
      [split, others],
    ] as const
  ).flatMap(([by, names]) => {
    if (by?.kind !== 'dimension' || !isBySize) return [];
    const tests = names
      .filter((key) => key !== OTHERS)
      .map(
        (key): Test =>
          (atom) =>
            inside(atom) && codeOf(atom, by.dimension) === key,
      );
    return tests.slice(1).map((test, i) => [tests[i] as Test, test] as const);
  });
  return { numbers: found, empty, named, ordered, isNamed: !isCompared && named.length > 0 };
}
/** What an indicator counts: the first two terms are those of a rate. */
export const termsOf = ({ measure }: Indicator): readonly [Test, Test | null] => {
  if (measure.kind === 'rate') return [({ failed }) => failed, () => true];
  return ['where' in measure && measure.where ? ({ failed }) => failed : () => true, null];
};

/** Which counts of one grouping to hide, as each result is masked alone. */
function hide(counts: readonly number[], threshold: number): { hidden: Set<number>; total: boolean } {
  const total = counts.reduce((a, b) => a + b, 0);
  const isSmall = (count: number) => count > 0 && count < threshold;
  const hidden = new Set([...counts.keys()].filter((i) => isSmall(counts[i] as number)));
  if (hidden.size === 0) return { hidden, total: isSmall(total) };
  const others = [...counts.keys()].filter((i) => (counts[i] as number) >= threshold);
  others.sort((a, b) => (counts[a] as number) - (counts[b] as number));
  for (;;) {
    const values = [...hidden].map((i) => counts[i] as number);
    const isAll = (count: number) => values.every((value) => value === count);
    const enough = values.reduce((a, b) => a + b, 0) >= threshold;
    if (values.length > 1 && enough && !isAll(1) && !isAll(threshold - 1)) return { hidden, total: false };
    const least = counts[others[0] ?? -1];
    if (least === undefined) return { hidden, total: true };
    while (counts[others[0] ?? -1] === least) hidden.add(others.shift() as number);
  }
}

export type Asked = {
  indicator: Indicator;
  period: { from: string; to: string };
  by: DataResult['grouping'];
  split: DataResult['split'];
  limit: number;
  entity: Entity | null;
  compared: boolean;
  spread?: boolean;
};
/** The result of a request, masked alone. Crossed cells are only masked when they are small. */
export function answer(
  world: World,
  { indicator, period, by, split, limit, entity, compared }: Asked,
): Shown {
  const threshold = indicator.disclosureThreshold;
  const [top, below] = termsOf(indicator);
  const terms = below ? [top, below, (atom: Atom) => !top(atom)] : [top];
  const inside: Test = (atom) =>
    (!entity || codeOf(atom, entity.level) === entity.code) && isIn(atom.month, period);
  const before: Test = (atom) =>
    atom.month < '2024' && inside({ ...atom, month: `2024${atom.month.slice(4)}` });
  const countsOf = (test: Test, base: Test) =>
    terms.map((term) =>
      world.reduce((sum, atom) => (term(atom) && base(atom) && test(atom) ? sum + atom.count : sum), 0),
    );
  const worthOf = (test: Test, base: Test) => {
    const [some = 0, all = 0] = countsOf(test, base);
    if (below) return all === 0 ? null : (some / all) * 100;
    if (indicator.measure.kind === 'count') return some;
    const minutes = world.reduce(
      (sum, atom) => sum + (base(atom) && test(atom) ? (atom.minutes ?? 0) : 0),
      0,
    );
    return some === 0 ? null : indicator.measure.kind === 'sum' ? minutes : minutes / some;
  };

  function keysOf(some: DataResult['grouping']): string[] {
    if (some.kind === 'none') return [];
    if (some.kind === 'time') {
      const months = MONTHS.filter((month) => isIn(month, period));
      if (some.unit === 'month') return months;
      return [
        ...new Set(months.map((month) => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5)) / 3)}`)),
      ];
    }
    const field = some.dimension;
    const size = (key: string) =>
      countsOf((atom) => codeOf(atom, field) === key, inside).at(below ? 1 : 0) as number;
    const past = (key: string) =>
      compared ? countsOf((atom) => codeOf(atom, field) === key, before).at(below ? 1 : 0) : 0;
    const all = [...new Set(world.map((atom) => codeOf(atom, field) as string))].filter(
      (key) => size(key) || past(key),
    );
    const minutesOf = (key: string) =>
      world.reduce(
        (sum, atom) => sum + (inside(atom) && codeOf(atom, field) === key ? (atom.minutes ?? 0) : 0),
        0,
      );
    const rankOf = indicator.measure.kind === 'sum' ? minutesOf : size;
    return all.sort((a, b) => rankOf(b) - rankOf(a) || (a < b ? -1 : 1));
  }
  /** What to hide of one grouping, in one period. */
  function judge(some: DataResult['grouping'], keys: readonly string[], base: Test) {
    if (threshold === null) return { hidden: new Set<number>(), total: false };
    const tests = some.kind === 'none' ? [() => true] : keys.map((key) => groupTest(some, key, keys));
    // One year before, periods have other keys.
    const moved = (atom: Atom) => (base === before ? { ...atom, month: `2024${atom.month.slice(4)}` } : atom);
    const counts = tests.map((test) => countsOf((atom) => test(moved(atom)), base));
    const found = terms.map((_, term) =>
      hide(
        counts.map((one) => one[term] as number),
        threshold,
      ),
    );
    return {
      hidden: new Set(found.flatMap(({ hidden }) => [...hidden])),
      total: found.some(({ total }) => total),
    };
  }
  /** With a limit, the hidden groups go to the others. */
  function arrange(some: DataResult['grouping']) {
    const all = keysOf(some);
    const now = judge(some, all, inside);
    let keys = all;
    if (some.kind === 'dimension' && all.length > limit && !now.total)
      keys = [...all.filter((_, i) => !now.hidden.has(i)).slice(0, limit - 1), OTHERS];
    const last = (i: number) => (some.kind === 'dimension' && judged.hidden.has(i) ? 1 : 0);
    const judged = judge(some, keys, inside);
    const order = [...keys.keys()].sort(
      (a, b) =>
        last(a) - last(b) || (last(a) && ((keys[a] as string) < (keys[b] as string) ? -1 : 1)) || a - b,
    );
    return { keys, judged, past: judge(some, keys, before), order, whole: now.total };
  }
  const rows = arrange(by);
  const pointsOf = (inColumn: Test, hidden: (i: number) => boolean, hiddenBefore: (i: number) => boolean) =>
    rows.order.map((i): DataPoint => {
      const key = rows.keys[i] as string;
      const row = groupTest(by, key, rows.keys);
      const test: Test = (atom) => row(atom) && inColumn(atom);
      // One year before, periods have other keys.
      const past: Test = (atom) => test({ ...atom, month: `2024${atom.month.slice(4)}` });
      if (hidden(i))
        return { key, label: key, value: null, ...(compared ? { previous: null } : {}), masked: true };
      const point: DataPoint = { key, label: key, value: worthOf(test, inside) };
      if (!compared) return point;
      if (hiddenBefore(i)) return { ...point, previous: null, previousMasked: true };
      return { ...point, previous: worthOf(past, before) };
    });
  const points = pointsOf(
    () => true,
    (i) => rows.judged.hidden.has(i),
    (i) => rows.past.hidden.has(i),
  );
  const result: DataResult = {
    indicator: `${indicator.id}@1`,
    name: indicator.name,
    unit: indicator.unit,
    decimals: 0,
    additivity: indicator.additivity,
    direction: 'neutral',
    period,
    grouping: by,
    compare: compared ? 'previous-year' : 'none',
    points,
    ...(threshold === null ? {} : { disclosureThreshold: threshold }),
    total: rows.whole || rows.judged.total ? null : worthOf(() => true, inside),
    ...(rows.whole || rows.judged.total ? { totalMasked: true as const } : {}),
    source: { label: 'Atelier', updatedAt: null, queriedAt: '2025-01-15T10:00:00Z' },
  };
  if (compared) {
    result.previousTotal = rows.past.total ? null : worthOf(() => true, before);
    if (rows.past.total) result.previousTotalMasked = true;
  }
  if (split) {
    const columns = arrange(split);
    const isSmall = (test: Test, base: Test) =>
      threshold !== null && countsOf(test, base).some((count) => count > 0 && count < threshold);
    result.split = split;
    result.series = columns.order.map((j) => {
      const key = columns.keys[j] as string;
      const column = groupTest(split, key, columns.keys);
      const hiddenIn = (base: Test, shift: boolean) => (i: number) => {
        const row = groupTest(by, rows.keys[i] as string, rows.keys);
        const moved = (atom: Atom) => (shift ? { ...atom, month: `2024${atom.month.slice(4)}` } : atom);
        return (
          rows.whole || columns.whole || isSmall((atom) => row(moved(atom)) && column(moved(atom)), base)
        );
      };
      return { key, label: key, points: pointsOf(column, hiddenIn(inside, false), hiddenIn(before, true)) };
    });
  }
  return { result, indicator, entity };
}

/** The blocks of one page: they have one threshold. */
export function answers<T extends World>(
  world: T,
  asked: readonly Asked[],
  engine: (world: T, asked: Asked) => Shown = answer,
): Map<string, Shown> {
  const indicators = withPageThreshold(asked.map(({ indicator, spread = false }) => ({ indicator, spread })));
  return new Map(
    asked.map((one, i) => [`block-${i}`, engine(world, { ...one, indicator: indicators[i] as Indicator })]),
  );
}

export type Page = { world: World; shown: Map<string, Shown> };
/** A few blocks about the same small table, so that they often meet. */
export function randomPage(seed: number): Page {
  const { next, pick } = random(seed);
  const zones = ['A', 'B', 'C', 'D', 'E'].slice(0, 2 + next(4));
  const kinds = ['x', 'y', 'z'].slice(0, 1 + next(3));
  const size = pick([2, 5, 12, 30]);
  const odds = pick([2, 4, 10]);
  const world = MONTHS.flatMap((month) =>
    zones.flatMap((zone, i) =>
      kinds.flatMap((kind) =>
        [false, true].map((failed) => ({
          ...{ zone, kind, month, failed },
          count: next(3) === 0 ? 0 : Math.floor(next(size * (i + 1)) / (failed ? odds : 1)),
        })),
      ),
    ),
  );
  const strict = pick([3, 5, 5, 11]);
  const months = { kind: 'time', unit: 'month' } as const;
  const quarters = { kind: 'time', unit: 'quarter' } as const;
  const zone = { kind: 'dimension', dimension: 'zone', name: 'Zone' } as const;
  const kind = { kind: 'dimension', dimension: 'kind', name: 'Type' } as const;
  const all = Array.from({ length: 2 + next(4) }, (_, i): Asked => {
    const indicator = {
      ...pick([REPAIRS, REPAIRS, FAILURES, FAILURE_RATE]),
      disclosureThreshold: i === 0 ? strict : pick([strict, strict, null, 3]),
    };
    const by = pick([{ kind: 'none' } as const, months, quarters, zone, zone, kind]);
    const split = by.kind === 'none' || next(4) > 0 ? undefined : by === zone ? pick([kind, months]) : zone;
    const entity =
      by !== zone && split !== zone && next(4) === 0 ? { level: 'zone', code: pick(zones) } : null;
    const asked = { indicator, by, split, entity, limit: pick([2, 3, 4, 50]), compared: next(4) === 0 };
    return { ...asked, period: pick(PERIODS) };
  });
  return { world, shown: answers(world, all) };
}

/** One rate, or its numerator, by zone and by kind or month, beside the repairs by both, where some groups are empty. */
export function crossedPage(seed: number): Page {
  const { next, pick } = random(seed);
  const zones = ['A', 'B', 'C'].slice(0, 2 + next(2));
  const kinds = ['x', 'y', 'z'].slice(0, 2 + next(2));
  const byMonth = next(2) === 0;
  const world = zones.flatMap((zone) =>
    kinds.flatMap((kind, i) => {
      const all = next(3) === 0 ? 0 : 20 + next(200);
      const failures = Math.min(all, next(12));
      return [false, true].map((failed) => ({
        ...{ zone, kind, month: byMonth ? `2024-0${i + 1}` : '2024-02', failed },
        count: failed ? failures : all - failures,
      }));
    }),
  );
  const zone = { kind: 'dimension', dimension: 'zone', name: 'Zone' } as const;
  const other = byMonth
    ? ({ kind: 'time', unit: 'month' } as const)
    : ({ kind: 'dimension', dimension: 'kind', name: 'Type' } as const);
  const asked = { period: HALF, split: undefined, limit: 50, entity: null, compared: false };
  const indicator = { ...pick([FAILURES, FAILURE_RATE]), disclosureThreshold: 3 };
  const repairs = { ...REPAIRS, disclosureThreshold: 3 };
  const shown = new Map([
    ['zones', answer(world, { ...asked, indicator, by: zone })],
    ['others', answer(world, { ...asked, indicator, by: other })],
    ['both', answer(world, { ...asked, indicator: repairs, by: zone, split: other })],
  ]);
  return { world, shown };
}

type Limits = { least: number; most: number };
/** The simplex method in two phases, with artificial unknowns. Slow and plain. */
export function solver(width: number, equations: readonly { by: readonly number[]; value: number }[]) {
  const last = width + equations.length;
  const table = equations.map(({ by, value }, i) => {
    // Rates of large counts beside single ones: every equation is brought to the same size.
    const sign = (value < 0 ? -1 : 1) / Math.max(1, ...by.map(Math.abs));
    const own = equations.map((_, j) => (i === j ? 1 : 0));
    return [...by.map((one) => one * sign), ...own, value * sign];
  });
  const basis = equations.map((_, i) => width + i);
  const line = (i: number) => table[i] as number[];
  // What one more of each unknown brings to the objective, then minus its value.
  let gains: number[] = [];
  function pivot(row: number, column: number): void {
    const by = line(row)[column] as number;
    const own = line(row).map((one) => one / by);
    const reduced = (other: readonly number[]) => {
      const times = other[column] as number;
      if (times === 0) return [...other];
      return other.map((one, j) => {
        const left = one - times * (own[j] as number);
        return Math.abs(left) < 1e-10 ? 0 : left;
      });
    };
    for (let i = 0; i < table.length; i++) table[i] = i === row ? own : reduced(line(i));
    gains = reduced(gains);
    basis[row] = column;
  }
  /** Goes to the greatest value of an objective, with the first unknowns only. */
  function climb(objective: readonly number[]): number {
    gains = Array.from({ length: last + 1 }, (_, j) =>
      basis.reduce((sum, own, i) => sum - (objective[own] ?? 0) * (line(i)[j] as number), objective[j] ?? 0),
    );
    for (let pivots = 0; pivots < 3000; pivots++) {
      // The greatest gain is quick; the first one is sure to end.
      let column = width;
      let most = 1e-7;
      for (let j = 0; j < width && (pivots < 500 || column === width); j++) {
        const gain = gains[j] as number;
        if (gain > most) [column, most] = [j, gain];
      }
      if (column === width) return -(gains[last] as number);
      let row = -1;
      let least = Infinity;
      for (let i = 0; i < table.length; i++) {
        const by = line(i)[column] as number;
        if (by <= 1e-9) continue;
        const ratio = (line(i)[last] as number) / by;
        if (
          ratio < least - 1e-9 ||
          (ratio < least + 1e-9 && (basis[i] as number) < (basis[row] ?? Infinity))
        ) {
          least = Math.min(least, ratio);
          row = i;
        }
      }
      if (row < 0) return Infinity;
      pivot(row, column);
    }
    throw new Error('the reader turns in circles');
  }
  const possible = climb(Array.from({ length: last }, (_, j) => (j < width ? 0 : -1))) > -1e-6;
  // The artificial unknowns left are 0: they leave, or their equation says nothing more.
  for (let i = table.length - 1; i >= 0; i--) {
    if ((basis[i] as number) < width) continue;
    // The largest one: a tiny one would only be a rounding error.
    const sizes = line(i).slice(0, width).map(Math.abs);
    const largest = Math.max(...sizes);
    if (largest > 1e-7) pivot(i, sizes.indexOf(largest));
    else {
      table.splice(i, 1);
      basis.splice(i, 1);
    }
  }
  return {
    possible,
    limitsOf: (by: readonly number[]): Limits => ({ least: -climb(by.map((one) => -one)), most: climb(by) }),
  };
}

export type Find = { block: string; place: string; value: number; masked: boolean };
/**
 * What the reader finds: the masked counts with a single possible value, and the counts under the threshold that
 * are written nowhere. For a rate, its two terms: together, they give it.
 */
export function attack(shown: ReadonlyMap<string, Shown>, threshold: number): Find[] {
  // A zone or a kind that is on no block is one more.
  const named = (dimension: 'zone' | 'kind') => {
    const all = [...shown.values()].flatMap(({ result: { grouping, split, points, series }, entity }) => [
      ...(grouping.kind === 'dimension' && grouping.dimension === dimension ? points : []).map(
        ({ key }) => key,
      ),
      ...(split?.kind === 'dimension' && split.dimension === dimension ? (series ?? []) : []).map(
        ({ key }) => key,
      ),
      ...(dimension === 'zone' && entity ? [entity.code] : []),
    ]);
    return [...new Set([...all.filter((key) => key !== OTHERS), '?'])];
  };
  const pages = [...shown].map(([block, one]) => ({
    block,
    ...numbersOf(one),
    terms: termsOf(one.indicator),
  }));
  const all = MONTHS.flatMap((month) =>
    named('zone').flatMap((zone) =>
      named('kind').flatMap((kind) => [false, true].map((failed) => ({ zone, kind, month, failed }))),
    ),
  );
  const tests = pages.flatMap(({ numbers, empty }) => [...numbers.map(({ test }) => test), ...empty]);
  // Those that every number takes or leaves together are one unknown.
  const atoms = [
    ...Map.groupBy(all, (atom) => `${atom.failed} ${tests.map((test) => +test(atom)).join('')}`),
  ].flatMap(([id, [atom]]) => (atom && id.includes('1') ? [atom] : []));
  const sumOf = (test: Test, term: Test) => atoms.map((atom) => (test(atom) && term(atom) ? 1 : 0) as number);

  // Rows written twice are only solved once.
  const equations = new Map<string, { by: number[]; value: number }>();
  const add = (by: number[], value: number) => equations.set(JSON.stringify([by, value]), { by, value });
  // Masked in a single grouping: at least one. What is over it is one more unknown.
  const atLeastOne = new Map<string, number[]>();
  for (const { numbers, empty, terms } of pages) {
    const [top, below] = terms;
    for (const test of empty) add(sumOf(test, below ?? top), 0);
    for (const { test, value, masked, crossed } of numbers) {
      const some = sumOf(test, top);
      if (masked) {
        if (!below && !crossed) atLeastOne.set(some.join(''), some);
      } else if (!below) add(some, value as number);
      else if (value === null) add(sumOf(test, below), 0);
      else {
        // In whole numbers: 3 of 7, rather than 42.857142…
        const every = sumOf(test, below);
        const share = value / 100;
        let of = 1;
        while (of < 20_000 && Math.abs(Math.round(share * of) - share * of) > 1e-9 * of) of++;
        const part = Math.round(share * of);
        add(
          some.map((one, i) => one * of - (every[i] as number) * part),
          0,
        );
      }
    }
  }
  const solve = (extra: readonly number[][]) => {
    const rows = [
      ...[...equations.values()].map(({ by, value }) => ({ by: [...by, ...extra.map(() => 0)], value })),
      ...extra.map((by, i) => ({ by: [...by, ...extra.map((_, j) => (i === j ? -1 : 0))], value: 1 })),
    ];
    return { ...solver(atoms.length + extra.length, rows), extra };
  };
  // Zeros may be masked after all.
  const [first, second] = [solve([...atLeastOne.values()]), solve([])] as const;
  const { possible, limitsOf, extra } = first.possible ? first : second;
  if (!possible) throw new Error('the reader contradicts itself');
  const known = new Map<string, number | null>();
  /** Null: several values are possible. */
  const onlyValue = (by: number[]): number | null => {
    const id = by.join('');
    const before = known.get(id);
    if (before !== undefined) return before;
    const { least, most } = limitsOf([...by, ...extra.map(() => 0)]);
    // Rounding errors: a value between 0.0001 and 0.0002 is 0.
    const lowest = Math.ceil(least - 1e-3);
    const only = Math.floor(most + 1e-3) === lowest ? lowest : null;
    known.set(id, only);
    return only;
  };
  const isSmall = (value: number | null) => value !== null && value > 0 && value < threshold;
  const isUnnamed = (atom: Atom, term: Test) =>
    pages.some(({ empty, terms: [top, below] }) =>
      empty.some((test) => test(atom) && (below ?? top)(atom) && term(atom)),
    );
  const finds: Find[] = [];
  for (const { block, numbers, terms } of pages)
    for (const { test, masked, place } of numbers) {
      const [top, below] = terms;
      const some = onlyValue(sumOf(test, top));
      // What the other blocks count, among the rows of this number: no block may show it, but it is found.
      for (const { terms: others } of pages)
        for (const one of [others[0], (atom: Atom) => !others[0](atom)]) {
          const part = onlyValue(sumOf(test, one));
          if (isSmall(part)) finds.push({ block, place, value: part as number, masked: false });
        }
      if (!below) {
        if (some && (masked || isSmall(some))) finds.push({ block, place, value: some, masked });
        continue;
      }
      const every = onlyValue(sumOf(test, below));
      const rest = onlyValue(sumOf(test, (atom) => below(atom) && !top(atom)));
      // All or nothing: a rate of 0 or of 100 % needs no denominator to be found. No mask can hide that a list
      // does not name a group: it has nothing then.
      const isAbsent = atoms.filter((atom) => test(atom) && top(atom)).every((atom) => isUnnamed(atom, top));
      if (masked && every !== 0 && ((some === 0 && !isAbsent) || rest === 0))
        finds.push({ block, place, value: some === 0 ? 0 : 100, masked });
      else if (masked && some && every) finds.push({ block, place, value: (some / every) * 100, masked });
      for (const one of [some, every, rest])
        if (isSmall(one)) finds.push({ block, place, value: one as number, masked: false });
    }
  return finds;
}
