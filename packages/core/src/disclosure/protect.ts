import type { DataPoint, DataResult } from '../schema/index.ts';
import { pinned } from './bounds.ts';
import { type Cell, type Equation, type Model, modelOf, type Place, type Shown } from './cells.ts';

export type { Shown } from './cells.ts';
export type Protected = {
  // The same objects where nothing changes.
  results: ReadonlyMap<string, DataResult>;
  // What was masked here, by block. Key of a point; `series/point` in a series; `*` for the total; the same after
  // `previous:` when only the comparison is masked.
  added: readonly { block: string; keys: readonly string[] }[];
};

/**
 * Masks what the blocks of a page would give away together, before anything reads them. Each result comes already
 * masked alone.
 *
 * The strictest threshold of the page holds for all of it. Then a reader is supposed to solve every equation that
 * the page contains: groups and their total, periods, rates and their terms, all of them together, knowing that no
 * count is negative. While this gives a masked value, or a count too small to be shown, one more number is masked.
 *
 * What it does not see:
 * - another page, and what a reader knows from elsewhere;
 * - groups that the page does not say to be all of them, such as one figure for each zone;
 * - two groupings of one rate, when no block gives its denominator by both: a reader who knows that a group of
 *   both is empty may find a small numerator. With this count among the blocks, even if it is not drawn, it is seen;
 * - what a group of two blocks at once would hold, when no block shows this group;
 * - conditions that are the same but written otherwise, and those after the third;
 * - the order of the points;
 * - a reader who knows this rule and tries every table that it could have masked so;
 * - whole numbers, beyond a single multiple left between two bounds;
 * - the bounds, when two blocks contradict each other because the data changed between them.
 */
export function protect(shown: ReadonlyMap<string, Shown>): Protected {
  const results = new Map([...shown].map(([id, { result }]) => [id, result]));
  // A typed table belongs to its author.
  const blocks = [...shown].filter(([, { result }]) => !result.typed).sort(([a], [b]) => (a < b ? -1 : 1));
  const thresholds = blocks.flatMap(([, { indicator }]) => indicator.disclosureThreshold ?? []);
  if (thresholds.length === 0) return { results, added: [] };
  const threshold = Math.max(...thresholds);

  const keys = new Map<string, Set<string>>();
  for (;;) {
    // From the results each time: applied to its own answer, this function starts where it stopped.
    const model = modelOf(blocks.map(([id, one]) => [id, { ...one, result: results.get(id) as DataResult }]));
    const found = toMask(model, threshold);
    if (found.size === 0) break;
    const byBlock = Map.groupBy(found, ({ block }) => block);
    for (const [block, places] of byBlock) {
      const result = results.get(block) as DataResult;
      const names = keys.get(block) ?? new Set();
      keys.set(block, names);
      for (const place of places) names.add(nameOf(result, place));
      results.set(block, mask(result, places));
    }
  }
  const added = [...shown.keys()].flatMap((block) => {
    const names = keys.get(block);
    return names ? [{ block, keys: [...names].sort() }] : [];
  });
  return { results, added };
}

function nameOf({ points, series }: DataResult, place: Place): string {
  const point = place.point === null ? '*' : (points[place.point]?.key as string);
  const name = place.series === null ? point : `${series?.[place.series]?.key}/${point}`;
  return place.previous ? `previous:${name}` : name;
}

function mask(result: DataResult, places: readonly Place[]): DataResult {
  const changed = { ...result };
  const maskIn = (points: readonly DataPoint[], series: number | null) => {
    const kept = [...points];
    for (const { point, previous, ...place } of places) {
      if (place.series !== series || point === null) continue;
      const one = kept[point] as DataPoint;
      if (one.masked) continue;
      const { spread, previousMasked, ...rest } = one;
      kept[point] = previous
        ? { ...one, previous: null, previousMasked: true }
        : { ...rest, value: null, ...('previous' in one ? { previous: null } : {}), masked: true };
    }
    return kept;
  };
  const points = maskIn(result.points, null);
  // The rank of a masked group would tell its size.
  const isGrouped = result.grouping.kind === 'dimension';
  const order = isGrouped ? maskedLast(points, ({ masked }) => masked === true) : [...points.keys()];
  const sorted = (some: readonly DataPoint[]) => order.map((rank) => some[rank] as DataPoint);
  changed.points = sorted(points);
  if (result.series) {
    const series = result.series.map((one, i) => ({ ...one, points: sorted(maskIn(one.points, i)) }));
    const isWhole = (one: (typeof series)[number]) => one.points.every(({ masked }) => masked);
    changed.series =
      result.split?.kind === 'dimension'
        ? maskedLast(series, isWhole).map((rank) => series[rank] as (typeof series)[number])
        : series;
  }
  for (const { point, previous } of places) {
    if (point !== null) continue;
    if (!previous) Object.assign(changed, { total: null, totalMasked: true });
    if (previous || changed.previousTotal != null)
      Object.assign(changed, { previousTotal: null, previousTotalMasked: true });
  }
  return changed;
}
/** Ranks in the new order. */
function maskedLast<T extends { key: string }>(all: readonly T[], isMasked: (one: T) => boolean): number[] {
  const ranks = [...all.keys()];
  const keyOf = (rank: number) => (all[rank] as T).key;
  const hidden = ranks.filter((rank) => isMasked(all[rank] as T));
  return [
    ...ranks.filter((rank) => !hidden.includes(rank)),
    ...hidden.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1)),
  ];
}

/** What to mask next. Everything found at once is masked at once: no order matters. */
function toMask({ cells, equations }: Model, threshold: number): Set<Place> {
  const found = new Set<Place>();
  const visible = ({ places }: Cell) => places.filter(({ masked }) => !masked);
  const maskAll = (cell: Cell) => {
    for (const place of visible(cell)) found.add(place);
  };
  const isCount = ({ kind }: Cell) => kind === 'count' || kind === 'distinct';
  const isSmall = (value: number) => value > 0.5 && value < threshold - 0.5;

  for (const cell of cells) {
    const small = isCount(cell) && cell.value !== undefined && isSmall(cell.value);
    if (cell.hidden || small) maskAll(cell);
  }
  if (found.size > 0) return found;

  const { known, via } = solve(equations);
  const readerOf = (cell: Cell) => cell.value ?? known.get(cell);
  // Found by readers, though not to be shown. A zero is not a small count.
  const exposed = new Set<Cell>();
  for (const [cell, value] of known)
    if ((cell.hidden && value !== 0) || (isCount(cell) && isSmall(value))) exposed.add(cell);
  for (const cell of cells) {
    if (!cell.parts) continue;
    const { top, below, rest } = cell.parts;
    const [some, all] = [readerOf(top), readerOf(below)];
    if (cell.hidden) {
      // A rate of 0 or of 100 % needs no denominator to be found.
      if (all === 0) continue;
      if (some === 0 || (some !== undefined && all !== undefined)) exposed.add(top);
      else if (rest && readerOf(rest) === 0) exposed.add(rest);
    } else if (top.kind === 'sum' && below.kind === 'count' && some && cell.value) {
      // Some values of the field may be missing: a mean gives their number, not that of the rows.
      if (isSmall(Math.round(some / cell.value))) maskAll(cell);
    }
  }
  // Shown, or beside something that gives it.
  for (const cell of exposed) maskAll(cell);
  if (found.size > 0) return found;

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
        if (quotient && visible(quotient).length > 0)
          choices.push({ unknowns, value: Infinity, cell: quotient });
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
    if (isSmall(left)) maskNear([equation]);
  }
  return found;
}

/** What a reader finds. `via`: the equation that gives a value, when all the rest of it is known. */
function solve(equations: readonly Equation[]) {
  const known = new Map<Cell, number>();
  const via = new Map<Cell, Equation>();
  const readerOf = (cell: Cell) => cell.value ?? known.get(cell);
  const leftOf = ({ terms }: Equation) => terms.filter(({ cell }) => readerOf(cell) === undefined);
  const sumOf = ({ terms }: Equation) =>
    terms.reduce((sum, { cell, by }) => sum - by * (readerOf(cell) ?? 0), 0);
  let left = equations.map((equation) => ({ equation, unknowns: leftOf(equation) }));
  /** One equation at a time, while one of them has a single unknown. */
  function peel(): void {
    for (let more = true; more; ) {
      more = false;
      const rest: typeof left = [];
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
        known.set(only.cell, isWhole ? whole : value);
        via.set(only.cell, equation);
        more = true;
      }
      left = rest;
    }
  }
  peel();

  // A total that nothing else limits says nothing of its parts.
  const uses = new Map<Cell, number>();
  for (const { unknowns } of left) for (const { cell } of unknowns) uses.set(cell, (uses.get(cell) ?? 0) + 1);
  let useful = left;
  for (let before = -1; before !== useful.length; ) {
    before = useful.length;
    useful = useful.filter(({ equation: { total }, unknowns }) => {
      if (!total || total.hidden || readerOf(total) !== undefined || uses.get(total) !== 1) return true;
      for (const { cell } of unknowns) uses.set(cell, (uses.get(cell) as number) - 1);
      return false;
    });
  }

  const inside = [...new Set(useful.flatMap(({ unknowns }) => unknowns.map(({ cell }) => cell)))];
  const ranks = new Map(inside.map((cell, rank) => [cell, rank]));
  // A rate of 1/7 has a denominator of 7, 14, 21…
  const steps = new Map<Cell, number>();
  for (const { equation, unknowns } of useful)
    if (equation.quotient && unknowns.length === 2)
      unknowns.forEach(({ cell }, i) => {
        const step = Math.abs(unknowns[1 - i]?.by as number);
        if (cell.kind === 'count' && Number.isInteger(step))
          steps.set(cell, Math.max(step, steps.get(cell) ?? 1));
      });
  const answers = pinned(
    inside.map((cell) => ({
      // Zeros are shown, except in a table of two groupings.
      low: cell.kind === 'count' && cell.hidden && !cell.crossed ? 1 : 0,
      step: cell.kind === 'count' ? (steps.get(cell) ?? 1) : 0,
    })),
    useful.map(({ equation, unknowns }) => ({
      terms: unknowns.map(({ cell, by }) => [ranks.get(cell) as number, by] as const),
      value: sumOf(equation),
    })),
  );
  for (const [rank, value] of answers) known.set(inside[rank] as Cell, value);
  peel();
  return { known, via };
}
