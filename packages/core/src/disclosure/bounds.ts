// What the equations of a page say of its unknown values, when none of them is negative.

export type Unknown = {
  // The least that it can be.
  low: number;
  // It is a multiple of this. 0: any number.
  step: number;
};
// The sum of `by` times each unknown, given by its rank, is `value`. NaN: known by readers, not by us.
export type Row = { terms: readonly (readonly [unknown: number, by: number])[]; value: number };

const EPSILON = 1e-9;
// Far beyond any real page. The unknowns not decided by then are said to be known: more is hidden.
const MAX_PIVOTS = 20_000;
const QUICK_PIVOTS = 1000;

/** The unknowns that have a single possible value, with this value. */
export function pinned(unknowns: readonly Unknown[], rows: readonly Row[]): Map<number, number> {
  const found = new Map<number, number>();
  const rowsOf: Row[][] = unknowns.map(() => []);
  for (const row of rows) for (const [unknown] of row.terms) rowsOf[unknown]?.push(row);
  const seen = new Set<number>();
  for (const start of unknowns.keys()) {
    if (seen.has(start)) continue;
    // Unknowns that no equation relates are apart: small tables are much faster than a large one.
    const members = [start];
    const linked = new Set<Row>();
    seen.add(start);
    for (const member of members)
      for (const row of rowsOf[member] ?? []) {
        if (linked.has(row)) continue;
        linked.add(row);
        for (const [other] of row.terms) {
          if (seen.has(other)) continue;
          seen.add(other);
          members.push(other);
        }
      }
    if (linked.size === 0) continue;
    const ranks = new Map(members.map((member, rank) => [member, rank]));
    const tableOf = (some: readonly Unknown[]) =>
      [...linked].map(({ terms, value }) => {
        const line = new Float64Array(members.length + 1);
        line[members.length] = value;
        for (const [unknown, by] of terms) {
          const rank = ranks.get(unknown) as number;
          line[rank] = (line[rank] as number) + by;
          line[members.length] = (line[members.length] as number) - by * (some[rank] as Unknown).low;
        }
        return line;
      });
    const some = members.map((member) => unknowns[member] as Unknown);
    const zeros = some.map(({ step }) => ({ low: 0, step }));
    // When the least values cannot all be right, some of them are 0.
    const answer = pinnedTogether(some, tableOf(some)) ?? pinnedTogether(zeros, tableOf(zeros));
    for (const [rank, value] of answer ?? determined(tableOf(zeros)))
      found.set(members[rank] as number, value);
  }
  return found;
}

// Unknowns counted from their least value; the last column is the value of each row.
type Table = Float64Array[];
function pivot(table: Table, basis: number[], row: number, column: number, tolerance: number): void {
  const line = table[row] as Float64Array;
  const width = line.length - 1;
  const by = line[column] as number;
  for (let j = 0; j <= width; j++) line[j] = (line[j] as number) / by;
  for (const other of table) {
    const times = other[column] as number;
    if (other === line || times === 0) continue;
    for (let j = 0; j <= width; j++) {
      const left = (other[j] as number) - times * (line[j] as number);
      other[j] = Math.abs(left) < (j === width ? tolerance * 1e-3 : EPSILON) ? 0 : left;
    }
  }
  basis[row] = column;
}
/** Leaves one row for each unknown of `basis`: the one that gives it, when the unknowns out of it are 0. */
function eliminate(table: Table) {
  const width = (table[0]?.length ?? 1) - 1;
  const at = (row: number, column: number) => table[row]?.[column] as number;
  const tolerance = EPSILON * Math.max(1, ...table.map((line) => Math.abs(line[width] as number) || 0));
  const basis: number[] = [];
  for (let column = 0; column < width && basis.length < table.length; column++) {
    const row = basis.length;
    let best = row;
    for (let i = row; i < table.length; i++)
      if (Math.abs(at(i, column)) > Math.abs(at(best, column))) best = i;
    if (Math.abs(at(best, column)) <= EPSILON) continue;
    [table[row], table[best]] = [table[best] as Float64Array, table[row] as Float64Array];
    pivot(table, basis, row, column, tolerance);
  }
  // The equations left say nothing, or contradict the others: the data changed between two blocks.
  const left = table.splice(basis.length);
  const possible =
    left.every((line) => Math.abs(line[width] as number) <= tolerance) &&
    table.every((line) => !Number.isNaN(line[width]));
  return { width, at, basis, tolerance, possible };
}

/** What the equations determine whatever the least values are. */
function determined(table: Table): Map<number, number> {
  const { width, at, basis } = eliminate(table);
  const isAlone = (row: number) =>
    (table[row] as Float64Array).every((by, j) => j === width || j === basis[row] || by === 0);
  return new Map(basis.flatMap((column, row) => (isAlone(row) ? [[column, at(row, width)] as const] : [])));
}

/** The simplex method, with the rule of Bland, which never turns in circles. Null: no values are possible. */
function pinnedTogether(unknowns: readonly Unknown[], table: Table): Map<number, number> | null {
  const { width, at, basis, tolerance, possible } = eliminate(table);
  if (!possible) return null;
  let pivots = 0;
  const turn = (row: number, column: number) => {
    pivots++;
    pivot(table, basis, row, column, tolerance);
  };

  const isFree = (column: number) => !basis.includes(column);
  /** The first column not in the basis whose sign is this one in a row. */
  function entering(row: number, sign: 1 | -1): number {
    const line = table[row] as Float64Array;
    for (let j = 0; j < width; j++)
      if ((line[j] as number) * sign > EPSILON && (sign === -1 || isFree(j))) return j;
    return -1;
  }
  // Any order reaches possible values. The largest numbers first are quick and exact; the rule of Bland ends.
  for (;;) {
    const isQuick = pivots < QUICK_PIVOTS;
    let row = -1;
    for (const [i, column] of basis.entries()) {
      if (at(i, width) >= -tolerance) continue;
      if (row < 0 || (isQuick ? at(i, width) < at(row, width) : column < (basis[row] as number))) row = i;
    }
    if (row < 0) break;
    let column = entering(row, -1);
    if (column < 0 || pivots > MAX_PIVOTS) return null;
    for (let j = column; isQuick && j < width; j++) if (at(row, j) < at(row, column)) column = j;
    turn(row, column);
  }

  const found = new Map<number, number>();
  // The least and the greatest values met: every value between them is possible too.
  const least = new Float64Array(width).fill(Infinity);
  const most = new Float64Array(width).fill(-Infinity);
  const meet = (column: number, value: number) => {
    least[column] = Math.min(least[column] as number, value);
    most[column] = Math.max(most[column] as number, value);
  };
  const meetAll = () => {
    const values = new Float64Array(width);
    for (const [row, column] of basis.entries()) values[column] = at(row, width);
    values.forEach((value, column) => {
      meet(column, value);
    });
  };
  /** Its first possible value, or null if it has several. */
  function onlyValue(column: number): number | null {
    const { low, step } = unknowns[column] as Unknown;
    const [from, to] = [low + (least[column] as number), low + (most[column] as number)];
    if (step === 0) return to - from > 1e-6 * Math.max(1, Math.abs(to)) ? null : from;
    const margin = Math.max(tolerance, 1e-6) / step;
    const first = Math.ceil(from / step - margin);
    return Math.floor(to / step + margin) > first ? null : first * step;
  }
  meetAll();
  for (let target = 0; target < width; target++) {
    for (const up of [true, false]) {
      while (onlyValue(target) !== null && pivots <= MAX_PIVOTS) {
        const row = basis.indexOf(target);
        // Not in the basis, it is at its least.
        if (row < 0 && !up) break;
        const column = row < 0 ? target : entering(row, up ? -1 : 1);
        if (column < 0) break;
        let leaving = -1;
        let limit = Infinity;
        for (let i = 0; i < table.length; i++) {
          const by = at(i, column);
          if (by <= EPSILON) continue;
          const ratio = Math.max(0, at(i, width)) / by;
          const isFirst = leaving < 0 || (basis[i] as number) < (basis[leaving] as number);
          if (ratio < limit - EPSILON || (ratio <= limit + EPSILON && isFirst)) {
            limit = Math.min(limit, ratio);
            leaving = i;
          }
        }
        if (leaving < 0) {
          meet(column, Infinity);
          for (let i = 0; i < table.length; i++)
            if (at(i, column) < -EPSILON) meet(basis[i] as number, Infinity);
          break;
        }
        turn(leaving, column);
        meetAll();
      }
    }
    const value = onlyValue(target);
    if (value !== null) found.set(target, value);
  }
  return found;
}
