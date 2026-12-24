type Table = readonly (readonly number[])[];
type Cell = readonly [row: number, column: number];
export type Margins = { rows: ReadonlySet<number>; columns: ReadonlySet<number>; total: boolean };
export type CrossOptions = {
  // The totals that each grouping alone hides.
  margins: Margins;
  // The rows that each count is a part of, when a reader may know them: the denominators of a rate. What is left
  // of them is then judged as the counts are.
  of?: Table;
  // What is shown instead of the counts: their sums. A reader supposes that none is negative.
  amounts?: Table;
};

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
/** The table with its totals, as a last row and a last column. */
const withTotals = (table: Table) => {
  const rows = [
    ...table,
    (table[0] ?? []).map((_, column) => sum(table.map((row) => row[column] as number))),
  ];
  return rows.map((row) => [...row, sum(row)]);
};
const at = (table: Table, row: number, column: number) => table[row]?.[column] as number;

/**
 * Which cells of a table of counts to hide (ADR-73), as `row:column`, when a reader also knows the total of every
 * row and of every column that `margins` leaves visible.
 *
 * Two hidden cells in each line are not enough: lines can be combined. So a hidden cell must be part of a loop of
 * hidden cells, taken in turn along a row and along a column, that one can add to and one subtract from without
 * changing any visible number. The table is a graph: rows and columns are its nodes, cells its edges.
 *
 * The cells added to close a loop are chosen by the totals of their lines, never by their own values, which the
 * choice would give a clue about. The result depends neither on the order of the lines, nor on which dimension is
 * in rows.
 */
export function crossDisclose(
  counts: Table,
  threshold: number,
  { margins, of, amounts }: CrossOptions,
): ReadonlySet<string> {
  const height = counts.length;
  const width = counts[0]?.length ?? 0;
  const known = withTotals(of ?? counts);
  const sums = amounts && withTotals(amounts);
  // The counts, and what is left of `of`: one grows when the other shrinks.
  const tables = [withTotals(counts)];
  if (of) tables.push(known.map((line, i) => line.map((most, j) => most - at(tables[0] as Table, i, j))));
  const rows = counts.map((_, row) => row);
  const columns = (counts[0] ?? []).map((_, column) => column);
  const some = (test: (table: Table) => boolean) => tables.some(test);

  // The cells of a line whose visible total is 0 are known to be 0.
  const isEmptyRow = (row: number) => !margins.rows.has(row) && some((table) => at(table, row, width) === 0);
  const isEmptyColumn = (column: number) =>
    !margins.columns.has(column) && some((table) => at(table, height, column) === 0);
  const isKnown = (row: number, column: number) => isEmptyRow(row) || isEmptyColumn(column);
  const filledRows = rows.filter((row) => !isEmptyRow(row)).length;
  const filledColumns = columns.filter((column) => !isEmptyColumn(column)).length;
  // Hidden zeros included, so that nothing is known of these cells. First, the lines whose total is hidden: a
  // visible cell would tell how large it is. Then those that could hold nothing but ones.
  const whole = rows.map((row) =>
    columns.map(
      (column) =>
        !isKnown(row, column) &&
        (margins.rows.has(row) ||
          margins.columns.has(column) ||
          some((table) => at(table, row, width) <= filledColumns || at(table, height, column) <= filledRows)),
    ),
  );
  const isSmall = (row: number, column: number) =>
    some((table) => at(table, row, column) > 0 && at(table, row, column) < threshold);
  const hidden = [
    ...rows.map((row) => [
      ...columns.map((column) => whole[row]?.[column] || isSmall(row, column)),
      margins.rows.has(row),
    ]),
    [...columns.map((column) => margins.columns.has(column)), margins.total],
  ];
  const isHidden = (row: number, column: number) => hidden[row]?.[column] === true;
  /** Infinite: it cannot be hidden, or that would tell nothing new. Zeros come last. */
  function costOf(row: number, column: number): number {
    if (isHidden(row, column)) return 0;
    if (row === height || column === width || isKnown(row, column)) return Infinity;
    const cost = at(known, row, width) * at(known, height, column);
    return some((table) => at(table, row, column) === 0) ? at(known, height, width) ** 2 + cost : cost;
  }

  // A hidden cell is known not to be 0, except in a whole line, or when what is left of `of` would be small then.
  const canBeZero = (row: number, column: number) =>
    whole[row]?.[column] === true || (of !== undefined && at(known, row, column) < threshold);
  const canShrink = (table: Table, row: number, column: number) =>
    at(table, row, column) >= (canBeZero(row, column) ? 1 : 2);
  // Rows are the first nodes, columns the next ones. An edge goes from its row to its column when the cell grows,
  // the other way when it shrinks; a total does the opposite of the cells that it adds up.
  const nodes = height + width + 2;
  const nodeOf = (column: number) => height + 1 + column;
  function goes(row: number, column: number, down: boolean): boolean {
    const grows = down === ((row === height) === (column === width));
    const shrinking = tables[grows ? 1 : 0];
    if (shrinking && !canShrink(shrinking, row, column)) return false;
    return grows || !sums || at(sums, row, column) > 0;
  }
  /**
   * Least cost from a node to the others, without one cell, and the last cell on the way to each of them.
   * Stops at `end`. `back`: against the edges.
   */
  function costsFrom(start: number, end: number, without: Cell, back: boolean) {
    const last: Cell[] = [];
    const costs = new Array<number>(nodes).fill(Infinity);
    const done = new Set<number>();
    costs[start] = 0;
    // Nodes to visit at the present cost: most cells are in a loop already, and are found without any sorting.
    const next = [start];
    for (let node = next.pop(); node !== undefined && node !== end; node = next.pop()) {
      const isRow = node <= height;
      for (let line = done.has(node) ? nodes : 0; line <= (isRow ? width : height); line++) {
        const row = isRow ? node : line;
        const column = isRow ? line : node - height - 1;
        const other = isRow ? nodeOf(line) : line;
        if (done.has(other) || (row === without[0] && column === without[1])) continue;
        const cost = (costs[node] as number) + costOf(row, column);
        if (cost >= (costs[other] as number) || !goes(row, column, isRow !== back)) continue;
        costs[other] = cost;
        last[other] = [row, column];
        if (cost > (costs[node] as number)) continue;
        if (other === end) return { costs, last };
        next.push(other);
      }
      done.add(node);
      if (next.length > 0) continue;
      const nearest = costs.reduce((best, cost, i) => (done.has(i) ? best : Math.min(best, cost)), Infinity);
      if (nearest < Infinity) next.push(costs.findIndex((cost, i) => cost === nearest && !done.has(i)));
    }
    return { costs, last };
  }
  // Hiding more never breaks a loop.
  const looped = new Set<string>();
  /** The cells to hide so that this one is in a loop. When several loops cost the same, all of them. */
  function toLoop(cell: Cell): Cell[] {
    const [row, column] = cell;
    if (looped.has(cell.join())) return [];
    let best = Infinity;
    let way: readonly [start: number, end: number] = [0, 0];
    for (const down of [true, false]) {
      if (!goes(row, column, down)) continue;
      const [start, end] = down ? ([nodeOf(column), row] as const) : ([row, nodeOf(column)] as const);
      const { costs, last } = costsFrom(start, end, cell, false);
      const cost = costs[end] as number;
      if (cost < best) [best, way] = [cost, [start, end]];
      if (cost > 0) continue;
      // The whole loop is found at once.
      looped.add(cell.join());
      for (let node = end; node !== start; ) {
        const [i, j] = last[node] as Cell;
        looped.add([i, j].join());
        node = node === i ? nodeOf(j) : i;
      }
      return [];
    }
    // Without any loop, nothing less than the whole table protects a small one, unless its line is shown at 0 or
    // 100 %, which gives it anyway.
    if (best === Infinity)
      return isSmall(row, column) && !isKnown(row, column)
        ? cells.filter((other) => costOf(...other) > 0 && costOf(...other) < Infinity)
        : [];
    const { costs } = costsFrom(way[0], -1, cell, false);
    const { costs: rest } = costsFrom(way[1], -1, cell, true);
    return cells.filter(([i, j]) => {
      const onWay = (from: number, to: number, down: boolean) =>
        goes(i, j, down) && (costs[from] as number) + costOf(i, j) + (rest[to] as number) === best;
      return !isHidden(i, j) && (onWay(i, nodeOf(j), true) || onWay(nodeOf(j), i, false));
    });
  }
  /** What is hidden in a line whose total is visible is a count too: it must not be small. */
  function toFill(line: readonly Cell[]): Cell[] {
    const inside = line.filter((cell) => isHidden(...cell));
    const others = line.filter((cell) => costOf(...cell) > 0 && costOf(...cell) < Infinity);
    const isFew = some((table) => {
      const count = sum(inside.map((cell) => at(table, ...cell)));
      return count > 0 && count < threshold;
    });
    const cheapest = Math.min(...others.map((cell) => costOf(...cell)));
    return isFew ? others.filter((cell) => costOf(...cell) === cheapest) : [];
  }

  const cells = [...rows, height].flatMap((row) => [...columns, width].map((column): Cell => [row, column]));
  const lines = [
    ...rows.flatMap((i) => (margins.rows.has(i) ? [] : [columns.map((j): Cell => [i, j])])),
    ...columns.flatMap((j) => (margins.columns.has(j) ? [] : [rows.map((i): Cell => [i, j])])),
  ];
  for (;;) {
    let more = cells.filter((cell) => isHidden(...cell)).flatMap(toLoop);
    if (more.length === 0) more = lines.flatMap(toFill);
    if (more.length === 0) break;
    for (const [row, column] of more) (hidden[row] as boolean[])[column] = true;
  }
  // This table alone must protect too: a line at 0 or 100 % may not be shown beside it.
  for (let more: Cell[] = []; of; ) {
    more = lines.flatMap((line) => {
      const filled = line.filter((cell) => at(known, ...cell) > 0);
      return filled.filter((cell) => isHidden(...cell)).length === 1
        ? filled.filter((cell) => !isHidden(...cell))
        : [];
    });
    if (more.length === 0) break;
    for (const [row, column] of more) (hidden[row] as boolean[])[column] = true;
  }
  const found = cells.filter(([row, column]) => row < height && column < width && isHidden(row, column));
  return new Set(found.map(([row, column]) => `${row}:${column}`));
}
