import { disclose } from '../runtime/disclosure.ts';

/** Crossed tables of counts, and what a reader can work out from those that are shown. Everything is invented. */
export type Counts = number[][];
type Shown = {
  counts: Counts;
  hidden: ReadonlySet<string>;
  rows: ReadonlySet<number>;
  columns: ReadonlySet<number>;
  total: boolean;
  // What each count is a part of, and known to be: the denominators of a rate.
  of?: Counts;
};

export const sumOf = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
export const transposed = (counts: Counts): Counts =>
  (counts[0] ?? []).map((_, column) => counts.map((row) => row[column] as number));

/** The totals hidden by both groupings taken alone. Those of a rate are judged with its denominators. */
export function marginsOf(counts: Counts, threshold: number, of?: Counts) {
  const judged = [counts, ...(of ? [of] : [])].map((table) =>
    [table, transposed(table)].map((lines, side) => {
      const known = of && table !== of && (side === 0 ? of : transposed(of)).map(sumOf);
      return disclose(lines.map(sumOf), threshold, known || undefined);
    }),
  );
  const hidden = (side: number) => new Set(judged.flatMap((both) => [...(both[side]?.hidden ?? [])]));
  return { rows: hidden(0), columns: hidden(1), total: judged.flat().some(({ total }) => total) };
}

/** Park-Miller, like the synthetic corpus. */
export function generator(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}
/** Repairs by workshop and by outcome: large and small rows, large and small columns. */
export function drawCounts(random: (limit: number) => number, height: number, width: number, mean: number) {
  const weights = (size: number) => Array.from({ length: size }, () => (1 + random(40)) / 20);
  const [ofRows, ofColumns] = [weights(height), weights(width)];
  return ofRows.map((row) =>
    ofColumns.map((column) => Math.round((row * column * mean * random(1000)) / 500)),
  );
}

/** Every table whose total is at most `most`: no other limit, which a reader would not know either. */
export function* tablesUpTo(height: number, width: number, most: number): Generator<Counts> {
  const cells = new Array<number>(height * width).fill(0);
  function* from(place: number, left: number): Generator<Counts> {
    if (place === cells.length) {
      yield Array.from({ length: height }, (_, row) => cells.slice(row * width, (row + 1) * width));
      return;
    }
    for (let count = 0; count <= left; count++) {
      cells[place] = count;
      yield* from(place + 1, left - count);
    }
  }
  yield* from(0, most);
}

/** Greatest value of one unknown, all being at least 0, by the simplex method with Bland's rule. */
function greatest(equations: readonly number[][], results: readonly number[], goal: readonly number[]) {
  const size = goal.length;
  // One more unknown for each equation, that costs so much that it ends at 0.
  const table = equations.map((equation, i) => {
    const sign = (results[i] as number) < 0 ? -1 : 1;
    const spare = equations.map((_, j) => (i === j ? 1 : 0));
    return [...equation.map((factor) => factor * sign), ...spare, (results[i] as number) * sign];
  });
  const base = equations.map((_, i) => size + i);
  const gains = [...goal, ...equations.map(() => -1e6)];
  for (;;) {
    const gainOf = (column: number) =>
      (gains[column] as number) -
      sumOf(table.map((line, i) => (gains[base[i] as number] as number) * (line[column] as number)));
    const entering = gains.findIndex((_, column) => gainOf(column) > 1e-7);
    if (entering < 0)
      return sumOf(table.map((line, i) => (goal[base[i] as number] ?? 0) * (line.at(-1) as number)));
    let leaving = -1;
    let least = Infinity;
    for (const [i, line] of table.entries()) {
      const factor = line[entering] as number;
      if (factor < 1e-9) continue;
      const ratio = (line.at(-1) as number) / factor;
      if (ratio < least - 1e-9 || (ratio < least + 1e-9 && (base[i] as number) < (base[leaving] as number))) {
        least = Math.min(least, ratio);
        leaving = i;
      }
    }
    if (leaving < 0) return Infinity;
    const pivot = table[leaving] as number[];
    const divisor = pivot[entering] as number;
    table[leaving] = pivot.map((value) => value / divisor);
    for (const [i, line] of table.entries()) {
      const factor = line[entering] as number;
      if (i !== leaving && factor !== 0)
        table[i] = line.map((value, j) => value - factor * (table[leaving]?.[j] as number));
    }
    base[leaving] = entering;
  }
}

/**
 * The least and the greatest value that each hidden cell can have, for a reader who only sees the other cells and
 * the totals that are shown, and knows that a count is not negative. Linear programming over the whole table: it
 * shares nothing with the way the cells are chosen.
 */
export function intervalsOf({ counts, hidden, rows, columns, total, of }: Shown) {
  const height = counts.length;
  const width = counts[0]?.length ?? 0;
  const unknowns = [
    ...hidden,
    ...[...rows].map((row) => `${row}:${width}`),
    ...[...columns].map((column) => `${height}:${column}`),
    ...(total ? [`${height}:${width}`] : []),
  ];
  const withTotals = (table: Counts) =>
    [...table, transposed(table).map(sumOf)].map((row) => [...row, sumOf(row)]);
  const whole = withTotals(counts);
  // In each line, the cells minus their total make 0.
  const lines = [
    ...whole.map((line, row) => line.map((_, column) => [row, column] as const)),
    ...(whole[0] ?? []).map((_, column) => whole.map((_, row) => [row, column] as const)),
  ];
  const signOf = (line: number, row: number, column: number) =>
    (line <= height ? column === width : row === height) ? -1 : 1;
  const equations = lines.map((line, i) => {
    const factors = new Array<number>(unknowns.length).fill(0);
    let known = 0;
    for (const [row, column] of line) {
      const place = unknowns.indexOf(`${row}:${column}`);
      if (place >= 0) factors[place] = signOf(i, row, column);
      else known += signOf(i, row, column) * (whole[row]?.[column] as number);
    }
    return { factors, result: 0 - known };
  });
  // One more unknown for what is left of each denominator: it is not negative either.
  const most = of ? withTotals(of) : null;
  const left = most ? unknowns : [];
  const factors = [
    ...equations.map((one) => [...one.factors, ...left.map(() => 0)]),
    ...left.map((_, i) =>
      [...unknowns, ...left].map((_, j) => (j === i || j === unknowns.length + i ? 1 : 0)),
    ),
  ];
  const results = [
    ...equations.map((one) => one.result),
    ...left.map((cell) => {
      const [row = 0, column = 0] = cell.split(':').map(Number);
      return most?.[row]?.[column] as number;
    }),
  ];
  return [...hidden].map((cell, place) => {
    const towards = (sign: number) =>
      sign *
      greatest(
        factors,
        results,
        [...unknowns, ...left].map((_, i) => (i === place ? sign : 0)),
      );
    return { cell, low: towards(-1), high: towards(1) };
  });
}
