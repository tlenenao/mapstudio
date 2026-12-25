import {
  bucketsOf,
  type DataPoint,
  type DataResult,
  layerId,
  orderShown,
  previousRange,
} from '../schema/index.ts';
import { type Budget, pinned } from './bounds.ts';
import {
  type Cell,
  type Equation,
  hide,
  type Model,
  modelOf,
  type Place,
  type Shown,
  type Zones,
} from './cells.ts';
import { withPageThreshold } from './threshold.ts';

export type { Shown, Zones } from './cells.ts';
export type Protected = {
  // The same objects where nothing changes.
  results: ReadonlyMap<string, DataResult>;
  // What was masked here, by block. Key of a point; `series/point` in a series; `*` for the total; the same after
  // `previous:` when only the comparison is masked.
  added: readonly { block: string; keys: readonly string[] }[];
  // Blocks masked whole, because they are too many or too large together to be checked, contradict themselves, or
  // were computed without the threshold of the page.
  unchecked: readonly string[];
};
type At = Pick<Place, 'block' | 'series' | 'point' | 'previous'>;
// ponytail: about 300 ms. A page that needs more is masked too much, not too little; a worker could spend more.
const WORK = 30_000_000;

/**
 * Masks what the blocks of a page would give away together, before anything reads them. Each result comes already
 * masked alone.
 *
 * All that reads one layer has one threshold, that of `withPageThreshold`, given to `compute`: what has another one is
 * masked whole. Then a reader is supposed to solve every equation that the page contains: groups and their total,
 * periods, rates and means and their terms, zones and what holds them, all of them together, knowing that no count is
 * negative and that what is shown has as many rows as the threshold. While this gives a masked value, or a count too
 * small to be shown, one more number is masked. What cannot be checked is masked whole: see `unchecked`.
 *
 * `zonings`: the zones that the page may name, with what holds each of them; all of a zoning, or not this zoning.
 * A reference shown beside a figure, such as its region or everything, is a block too, about its own entity.
 *
 * What it does not see:
 * - another page, and what a reader knows from elsewhere;
 * - groups that no block lists, such as one figure for each type: rows may have none of them. The regions of
 *   `zonings` are supposed to have every row, and to leave some, one after the other;
 * - two groupings of one rate, when no block gives its denominator by both: a reader who knows that a group of
 *   both is empty may find a small numerator. With this count among the blocks, even if it is not drawn, it is seen;
 * - what a group of two blocks at once would hold, when no block shows this group;
 * - conditions that are the same but written otherwise, and those after the third;
 * - the order of the groups while nothing is hidden: of two rates, the first one has the most rows. Once something is,
 *   `orderShown` makes it say nothing;
 * - a reader who knows this rule and tries every table that it could have masked so;
 * - whole numbers, beyond a single multiple left between two bounds, and what follows from it: several fractions
 *   together may leave one answer;
 * - a mean or a sum of values some of which are missing: it is supposed to count every row, and to be null without any;
 * - the bounds, when two blocks contradict each other because the data changed between them.
 */
export function protect(shown: ReadonlyMap<string, Shown>, zonings: readonly Zones[] = []): Protected {
  const results = new Map([...shown].map(([id, { result }]) => [id, result]));
  // A typed table belongs to its author.
  const computed = [...shown].filter(([, { result }]) => !result.typed);
  // By layer: rows are only compared with those of the same one.
  const thresholds = new Map<string, number>();
  const isApart = new Set<string>();
  const asked = computed.map(([, { indicator, result }]) => ({
    indicator,
    spread: result.points.some(({ spread }) => spread),
  }));
  const blocks = withPageThreshold(asked)
    .flatMap((indicator, i): [string, Shown][] => {
      const [id, one] = computed[i] as (typeof computed)[number];
      const { disclosureThreshold: threshold, source } = indicator;
      if (threshold === null) return [];
      thresholds.set(layerId(source.layerUrl), threshold);
      if (threshold !== one.result.disclosureThreshold) isApart.add(id);
      return [[id, { ...one, indicator }]];
    })
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const budget: Budget = { left: WORK, answers: new Map() };
  const unchecked = new Set<string>();

  const keys = new Map<string, Set<string>>();
  for (const [id, { result }] of blocks) {
    if (!isApart.has(id) && !isOdd(result)) continue;
    unchecked.add(id);
    const next = blank(result);
    // Its own answer may come back.
    if (JSON.stringify(next) === JSON.stringify(result)) continue;
    keys.set(id, namesOf(result, placesOf(id, result)));
    results.set(id, next);
  }
  // Even without any number, some cannot be read.
  const readable = blocks.filter(([id]) => !isOdd(results.get(id) as DataResult));
  // Rows in no zone are possible, but a reader may suppose that there are none. This is looked at apart, on what is
  // left: where it is false, it contradicts the rest, which could then hide what a reader finds.
  let everywhere = false;
  for (;;) {
    // From the results each time: applied to its own answer, this function starts where it stopped.
    let model = modelOf(
      readable.map(([id, one]) => [id, { ...one, result: results.get(id) as DataResult }]),
      zonings,
      everywhere,
    );
    const { isPartial } = model;
    const found = new Set<At>();
    // Until nothing more is found; then once more from the results.
    for (let more = true; more; ) {
      const next = toMask(model, thresholds, budget);
      for (const place of next.found) {
        found.add(place);
        if (place.point === null && place.compared) found.add(place.compared);
      }
      for (const block of next.whole) {
        unchecked.add(block);
        for (const place of placesOf(block, results.get(block) as DataResult)) found.add(place);
      }
      more = next.found.size > 0 && next.whole.size === 0;
      model = hide(model, next.found);
    }
    if (found.size === 0) {
      if (!isPartial) break;
      everywhere = true;
      continue;
    }
    everywhere = false;
    const byBlock = Map.groupBy(found, ({ block }) => block);
    for (const [block, places] of byBlock) {
      const result = results.get(block) as DataResult;
      const names = keys.get(block) ?? new Set();
      keys.set(block, names);
      for (const name of namesOf(result, places)) names.add(name);
      results.set(block, mask(result, places));
    }
  }
  const added = [...shown.keys()].flatMap((block) => {
    const names = keys.get(block);
    return names ? [{ block, keys: [...names].sort() }] : [];
  });
  return { results, added, unchecked: [...shown.keys()].filter((block) => unchecked.has(block)) };
}

/** Whether a result says two things at once, or something that no list can say: its cells cannot be told. */
function isOdd(result: DataResult): boolean {
  const { points, series, grouping, split, period, compare, total, previousTotal, seriesMasked } = result;
  const isNumber = (value: number | null | undefined) => value == null || Number.isFinite(value);
  const isBrokenPoint = ({ value, previous, spread, masked, previousMasked }: DataPoint) =>
    !isNumber(value) ||
    !isNumber(previous) ||
    (masked && (value !== null || spread !== undefined)) ||
    ((masked || previousMasked) && previous != null);
  const isOddList = (by: NonNullable<typeof split>, keys: readonly string[]) => {
    if (new Set(keys).size < keys.length) return true;
    if (by.kind !== 'time') return false;
    const known = new Set(period && bucketsOf(period, by.unit).map(({ key }) => key));
    return !keys.every((key) => known.has(key));
  };
  try {
    for (const range of [period, result.previousPeriod]) {
      if (!range) continue;
      // Refuses the days that do not exist.
      previousRange(range, compare === 'none' ? 'previous-year' : compare);
      if (range.from > range.to) return true;
    }
    const keys = points.map(({ key }) => key);
    return (
      (grouping.kind === 'none' ? points.length > 0 : isOddList(grouping, keys)) ||
      (split
        ? isOddList(
            split,
            (series ?? []).map(({ key }) => key),
          )
        : !!series) ||
      (!!seriesMasked && series?.length !== 0) ||
      !isNumber(total) ||
      !isNumber(previousTotal) ||
      (!!result.totalMasked && total !== null) ||
      (!!result.previousTotalMasked && previousTotal != null) ||
      points.some(isBrokenPoint) ||
      !!series?.some(
        (one) =>
          one.points.length !== keys.length ||
          one.points.some((point, i) => point.key !== keys[i] || isBrokenPoint(point)),
      )
    );
  } catch {
    return true;
  }
}
/** The same groups, without any number nor any cell. */
function blank(result: DataResult): DataResult {
  const { points, series, grouping, compare } = result;
  const isCompared = compare !== 'none' || result.previousTotal !== undefined;
  const some = points.map(
    ({ key, label, previous }): DataPoint => ({
      ...{ key, label, value: null },
      ...(previous === undefined ? {} : { previous: null }),
      masked: true,
    }),
  );
  return orderShown({
    ...result,
    points: grouping.kind === 'none' ? [] : some,
    ...{ total: null, totalMasked: true },
    ...(isCompared ? { previousTotal: null, previousTotalMasked: true } : {}),
    ...(series ? { series: [], seriesMasked: true } : {}),
  });
}

/** All that a result still shows. */
function placesOf(block: string, result: DataResult): At[] {
  const at = { block, series: null, point: null, previous: false };
  const inside = (points: readonly DataPoint[], series: number | null) =>
    points.flatMap(({ masked }, point) => (masked ? [] : [{ ...at, series, point }]));
  return [
    ...(result.totalMasked ? [] : [at]),
    ...(result.previousTotal == null ? [] : [{ ...at, previous: true }]),
    ...inside(result.points, null),
    ...(result.series ?? []).flatMap(({ points }, series) => inside(points, series)),
  ];
}

/** The comparison of a total goes with it, and is not named then. */
function namesOf(result: DataResult, places: readonly At[]): Set<string> {
  const names = new Set(places.map((place) => nameOf(result, place)));
  if (names.has('*')) names.delete('previous:*');
  return names;
}
function nameOf({ points, series }: DataResult, place: At): string {
  const column = place.series === null ? undefined : series?.[place.series];
  const point = place.point === null ? '*' : ((column?.points ?? points)[place.point]?.key as string);
  const name = column ? `${column.key}/${point}` : point;
  return place.previous ? `previous:${name}` : name;
}

function mask(result: DataResult, places: readonly At[]): DataResult {
  const changed = { ...result };
  const maskIn = (points: readonly DataPoint[], series: number | null) => {
    const kept = [...points];
    for (const { point, previous, ...place } of places) {
      if (place.series !== series || point === null) continue;
      const one = kept[point] as DataPoint;
      if (one.masked) continue;
      // Every masked point looks the same: a mark on some of them would say which comparisons are small.
      const { spread, previousMasked, ...rest } = one;
      kept[point] = previous
        ? { ...one, previous: null, previousMasked: true }
        : { ...rest, value: null, ...('previous' in one ? { previous: null } : {}), masked: true };
    }
    return kept;
  };
  changed.points = maskIn(result.points, null);
  if (result.series)
    changed.series = result.series.map((one, i) => ({ ...one, points: maskIn(one.points, i) }));
  for (const { point, previous } of places) {
    if (point !== null) continue;
    Object.assign(
      changed,
      previous ? { previousTotal: null, previousTotalMasked: true } : { total: null, totalMasked: true },
    );
  }
  return orderShown(changed);
}

/** What to mask next. Everything found at once is masked at once: no order matters. */
function toMask(
  { cells, equations }: Model,
  thresholds: ReadonlyMap<string, number>,
  budget: Budget,
): { found: Set<Place>; whole: ReadonlySet<string> } {
  const found = new Set<Place>();
  const visible = ({ places }: Cell) => places.filter(({ masked }) => !masked);
  const maskAll = (cell: Cell) => {
    for (const place of visible(cell)) found.add(place);
  };
  const isCount = ({ kind }: Cell) => kind === 'count' || kind === 'distinct';
  const isSmall = (value: number, { layer }: Cell) =>
    value > 0.5 && value < (thresholds.get(layer) ?? 0) - 0.5;

  for (const cell of cells) {
    const small = isCount(cell) && cell.value !== undefined && isSmall(cell.value, cell);
    if (cell.hidden || small) maskAll(cell);
  }
  // The same number written for other rows: the only type of a zone is the zone.
  for (const { terms } of equations) {
    const [one, other] = terms;
    if (terms.length !== 2 || !one || !other || one.by !== -other.by) continue;
    if (one.cell.hidden && other.cell.value !== 0) maskAll(other.cell);
    if (other.cell.hidden && one.cell.value !== 0) maskAll(one.cell);
  }
  if (found.size > 0) return { found, whole: new Set() };

  budget.left -= equations.reduce((work, { terms }) => work + terms.length, 0);
  const isUseful = usefulOf(cells);
  // The fewest rows that readers know of.
  const leasts = new Map<Cell, number>();
  // The same that they suppose: in a block of several indicators, what is named or hidden for one of them may be a 0 of
  // another one.
  const supposed = new Map(cells.map((cell) => [cell, cell.least]));
  for (const { places } of cells)
    for (const { rows, masked } of places) {
      const known = masked ? supposed : leasts;
      for (const [cell, least] of rows) known.set(cell, Math.max(least, known.get(cell) ?? 0));
    }
  let solved = solve(equations, isUseful, leasts, supposed, budget);
  // What is found to have a value has rows.
  for (let more = true; more; ) {
    more = false;
    const foundOf = (cell: Cell) => cell.value ?? solved.known.get(cell);
    for (const cell of cells) {
      if (foundOf(cell) !== undefined || (leasts.get(cell) ?? 0) > 0) continue;
      if (!cell.inside.some((one) => (foundOf(one) ?? 0) !== 0)) continue;
      leasts.set(cell, 1);
      more = true;
    }
    if (more) solved = solve(equations, isUseful, leasts, supposed, budget);
  }
  const { known, via, unchecked } = solved;
  const whole = new Set(
    unchecked.flatMap(({ terms, quotient }) =>
      [...terms.map(({ cell }) => cell), ...(quotient ? [quotient] : [])].flatMap(({ places }) =>
        places.map(({ block }) => block),
      ),
    ),
  );
  const readerOf = (cell: Cell) => cell.value ?? known.get(cell);
  // Found by readers, though not to be shown. A zero is not a small count.
  const exposed = new Set<Cell>();
  for (const [cell, value] of known)
    if ((cell.hidden && value !== 0) || (isCount(cell) && isSmall(value, cell))) exposed.add(cell);
  for (const cell of cells) {
    if (!cell.parts || !cell.hidden) continue;
    const { top, below, rest } = cell.parts;
    const [some, all] = [readerOf(top), readerOf(below)];
    // A rate of 0 or of 100 % needs no denominator to be found.
    if (all === 0) continue;
    if (some === 0 || (some !== undefined && all !== undefined)) exposed.add(top);
    else if (rest && readerOf(rest) === 0) exposed.add(rest);
  }
  // Shown, or beside something that gives it.
  for (const cell of exposed) maskAll(cell);
  if (found.size > 0) return { found, whole };

  const equationsOf = new Map<Cell, Equation[]>();
  for (const equation of equations)
    for (const { cell } of equation.terms) {
      const some = equationsOf.get(cell) ?? [];
      some.push(equation);
      equationsOf.set(cell, some);
    }
  const isUnknown = (cell: Cell) => readerOf(cell) === undefined;
  /** The smallest number that these equations rest on, or the nearest to them; a total only if there is no other. */
  function maskNear(start: readonly Equation[]): void {
    const seen = new Set<Equation>();
    let totals: Cell[] = [];
    let zeros: Cell[] = [];
    for (let near = start; near.length > 0; ) {
      const choices: { unknowns: number; value: number; cell: Cell }[] = [];
      const next = new Set<Equation>();
      const nearTotals: Cell[] = [];
      const nearZeros: Cell[] = [];
      for (const equation of near) {
        if (seen.has(equation)) continue;
        seen.add(equation);
        const { terms, total, quotient } = equation;
        const unknowns = terms.filter(({ cell }) => isUnknown(cell)).length;
        // « No rows » is a zero.
        if (quotient && visible(quotient).length > 0) {
          if (terms.length === 1 && terms[0]?.cell === (quotient.parts?.below ?? terms[0]?.cell))
            nearZeros.push(quotient);
          else choices.push({ unknowns, value: 0, cell: quotient });
        }
        for (const { cell } of terms) {
          if (cell.value === undefined) {
            const reason = via.get(cell);
            for (const one of reason ? [reason] : (equationsOf.get(cell) ?? [])) next.add(one);
          } else if (visible(cell).length > 0) {
            if (cell === total) nearTotals.push(cell);
            else if (cell.value === 0) nearZeros.push(cell);
            else choices.push({ unknowns, value: Math.abs(cell.value) || Infinity, cell });
          }
        }
      }
      if (choices.length > 0) {
        const unknowns = Math.min(...choices.map((choice) => choice.unknowns));
        const nearest = choices.filter((choice) => choice.unknowns === unknowns);
        const value = Math.min(...nearest.map((choice) => choice.value));
        // Equal ones go together: choosing one of them by its position would be a clue.
        for (const choice of nearest) if (choice.value === value) maskAll(choice.cell);
        return;
      }
      if (totals.length === 0) totals = nearTotals;
      if (zeros.length === 0) zeros = nearZeros;
      near = [...next];
    }
    const last = totals.length > 0 ? totals : zeros;
    const sizeOf = ({ value = 0 }: Cell) => (Number.isNaN(value) ? Infinity : Math.abs(value));
    const least = Math.min(...last.map(sizeOf));
    for (const cell of last) if (sizeOf(cell) === least) maskAll(cell);
  }
  for (const cell of exposed) {
    const reason = via.get(cell);
    maskNear(reason ? [reason] : (equationsOf.get(cell) ?? []));
  }
  // Several masked counts, too small even together.
  for (const equation of equations) {
    const { terms, total } = equation;
    if (total?.kind !== 'count') continue;
    const unknowns = terms.filter(({ cell }) => isUnknown(cell));
    if (unknowns.length < 2 || isUnknown(total)) continue;
    const left = terms.reduce((sum, { cell, by }) => sum - by * (readerOf(cell) ?? 0), 0);
    if (isSmall(left, total)) maskNear([equation]);
  }
  return { found, whole };
}

/** Whether anything depends on the value of a cell. */
function usefulOf(cells: readonly Cell[]): (cell: Cell) => boolean {
  const parts = new Set(cells.flatMap(({ parts }) => (parts ? [parts.top, parts.below] : [])));
  return (cell) => cell.hidden || cell.kind === 'count' || cell.kind === 'distinct' || parts.has(cell);
}

const divisorOf = (a: number, b: number): number => (b === 0 ? a : divisorOf(b, a % b));
/** What a reader finds. `via`: the equation that gives a value, when all the rest of it is known. */
function solve(
  equations: readonly Equation[],
  isUseful: (cell: Cell) => boolean,
  rowsOf: ReadonlyMap<Cell, number>,
  supposed: ReadonlyMap<Cell, number>,
  budget: Budget,
) {
  const known = new Map<Cell, number>();
  const via = new Map<Cell, Equation>();
  const readerOf = (cell: Cell) => cell.value ?? known.get(cell);
  const leftOf = ({ terms }: Equation) => terms.filter(({ cell }) => readerOf(cell) === undefined);
  const sumOf = ({ terms }: Equation) =>
    terms.reduce((sum, { cell, by }) => sum - by * (readerOf(cell) ?? 0), 0);
  function learn(cell: Cell, value: number): void {
    known.set(cell, value);
    if (value === 0) empty(cell);
  }
  function empty({ inside }: Cell): void {
    for (const one of inside) if (readerOf(one) === undefined) learn(one, 0);
  }
  for (const { terms } of equations) for (const { cell } of terms) if (cell.value === 0) empty(cell);
  let left: Part[] = equations.map((equation) => ({ equation, unknowns: leftOf(equation) }));
  /** One equation at a time, while one of them has a single unknown. */
  function peel(): void {
    for (let more = true; more; ) {
      more = false;
      const rest: Part[] = [];
      for (const { equation } of left) {
        const unknowns = leftOf(equation);
        const [only] = unknowns;
        if (!only) continue;
        if (unknowns.length > 1) {
          rest.push({ equation, unknowns });
          continue;
        }
        const value = sumOf(equation) / only.by;
        const whole = Math.round(value);
        const isWhole = Math.abs(value - whole) <= 1e-6 * Math.max(1, Math.abs(value));
        learn(only.cell, isWhole ? whole : value);
        via.set(only.cell, equation);
        more = true;
      }
      left = rest;
    }
  }
  peel();
  const { rows, loose } = withoutEmpty(left, sumOf);

  // A total that nothing else limits, not even a least number of rows, says nothing of its parts. Nor do several sums
  // of one total, when each of them has a rest of its own: whatever the parts are, the total may be larger, and each
  // rest is what is missing.
  const uses = new Map<Cell, Set<Part>>();
  for (const one of rows)
    for (const { cell } of one.unknowns) uses.set(cell, (uses.get(cell) ?? new Set()).add(one));
  const isFree = (cell: Cell) => !cell.hidden && readerOf(cell) === undefined;
  const hasRest = ({ equation: { total }, unknowns }: Part) =>
    unknowns.some(({ cell, by }) => cell !== total && by > 0 && isFree(cell) && uses.get(cell)?.size === 1);
  const hasLeast = (cell: Cell) => (rowsOf.get(cell) ?? 0) > 0 || (supposed.get(cell) ?? 0) > 0;
  const totals = new Set(
    rows.flatMap(({ equation: { total } }) => (total && isFree(total) && !hasLeast(total) ? [total] : [])),
  );
  const dropped = new Set<Part>();
  for (let before = -1; before !== dropped.size; ) {
    before = dropped.size;
    for (const total of totals) {
      const sums = [...(uses.get(total) ?? [])];
      const isLimited =
        sums.some(({ equation }) => equation.total !== total) || (sums.length > 1 && !sums.every(hasRest));
      if (isLimited) continue;
      for (const sum of sums) {
        dropped.add(sum);
        for (const { cell } of sum.unknowns) uses.get(cell)?.delete(sum);
      }
      totals.delete(total);
    }
  }
  const useful = rows.filter((one) => !dropped.has(one));

  const inside = [...new Set(useful.flatMap(({ unknowns }) => unknowns.map(({ cell }) => cell)))];
  const ranks = new Map(inside.map((cell, rank) => [cell, rank]));
  // A rate of 1/7 has a denominator of 7, 14, 21… and with another one of 2/9 on the same rows, 63, 126…
  const steps = new Map<Cell, number>();
  // Nothing is divided by 0, and a rate that is not 0 has a numerator.
  const leasts = new Map<Cell, number>();
  for (const { equation, unknowns } of useful)
    if (equation.quotient && unknowns.length === 2)
      unknowns.forEach(({ cell }, i) => {
        const step = Math.abs(unknowns[1 - i]?.by as number);
        if (cell.kind !== 'count' || !Number.isInteger(step)) return;
        const other = steps.get(cell) ?? 1;
        const both = (step / divisorOf(step, other)) * other;
        steps.set(cell, both > 1e9 ? Math.max(step, other) : both);
        // The values of a mean may not be whole.
        leasts.set(cell, equation.quotient?.parts?.top.kind === 'count' ? (steps.get(cell) as number) : 1);
      });
  const { found, unchecked } = pinned(
    inside.map((cell) => ({
      low: leasts.get(cell) ?? 0,
      more: (cell.kind === 'count' && rowsOf.get(cell)) || 0,
      named: cell.kind === 'count' ? cell.least : 0,
      supposed: (cell.kind === 'count' && supposed.get(cell)) || 0,
      step: cell.kind === 'count' ? (steps.get(cell) ?? 1) : 0,
    })),
    useful.map(({ equation, unknowns }) => ({
      terms: unknowns.map(({ cell, by }) => [ranks.get(cell) as number, by] as const),
      value: sumOf(equation),
    })),
    budget,
    (members) => !members.some((rank) => isUseful(inside[rank] as Cell) && !loose.has(inside[rank] as Cell)),
  );
  for (const [rank, value] of found) {
    const cell = inside[rank] as Cell;
    if (!loose.has(cell)) learn(cell, value);
  }
  const notChecked = new Set(unchecked.flat().map((rank) => inside[rank]));
  peel();
  return {
    known,
    via,
    unchecked: useful.flatMap(({ equation, unknowns }) =>
      unknowns.some(({ cell }) => notChecked.has(cell)) ? [equation] : [],
    ),
  };
}

/** What is left to find in an equation. */
type Part = { equation: Equation; unknowns: Equation['terms'] };
/**
 * Leaves out the groups of rows that no block shows, such as the failures of one type when the page has failures, and
 * this type: they could all be empty, whatever the rest is. That is so when each equation that has some of them has
 * nothing else to find and is right with zeros, or has a rest of its own to take their place. The values that the
 * other cells may have stay the same; those of the rests do not, and are `loose`.
 */
function withoutEmpty(left: readonly Part[], sumOf: (equation: Equation) => number) {
  const uses = new Map<Cell, number>();
  for (const { unknowns } of left) for (const { cell } of unknowns) uses.set(cell, (uses.get(cell) ?? 0) + 1);
  const isApart = ({ hidden, least, places }: Cell) => !hidden && least === 0 && places.length === 0;
  const empty = new Set([...uses.keys()].filter(isApart));
  const all = left.map((one) => ({ ...one, value: sumOf(one.equation) }));
  const restOf = ({ equation: { total, quotient }, unknowns }: Part) =>
    quotient
      ? undefined
      : unknowns.find(({ cell, by }) => cell !== total && by > 0 && uses.get(cell) === 1 && isApart(cell))
          ?.cell;
  const isRight = ({ unknowns, value }: (typeof all)[number]) =>
    value === 0 && unknowns.every(({ cell }) => empty.has(cell));
  for (let before = -1; before !== empty.size; ) {
    before = empty.size;
    for (const one of all) {
      if (!one.unknowns.some(({ cell }) => empty.has(cell))) continue;
      if (!one.equation.quotient && isRight(one)) continue;
      const rest = restOf(one);
      if (rest) empty.delete(rest);
      for (const { cell, by } of one.unknowns) if (!rest || by < 0) empty.delete(cell);
    }
  }
  const loose = new Set<Cell>();
  const rows = all.flatMap((one): Part[] => {
    const unknowns = one.unknowns.filter(({ cell }) => !empty.has(cell));
    if (unknowns.length === one.unknowns.length) return [one];
    const rest = restOf(one);
    if (rest) loose.add(rest);
    return unknowns.some(({ cell }) => cell !== rest) ? [{ equation: one.equation, unknowns }] : [];
  });
  return { rows, loose };
}
