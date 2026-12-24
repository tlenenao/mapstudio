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
const QUICK_PIVOTS = 1000;
// Beyond, a rounding error may be larger than what tells two numbers apart.
const MAX_SIZE = 1e7;

/** What may still be computed, in numbers read or written: the same on every machine, unlike a time. */
export type Budget = { left: number; answers: Map<string, ReadonlyMap<number, number> | null> };
export type Pinned = {
  // The unknowns that have a single possible value, with this value.
  found: Map<number, number>;
  // Groups of unknowns that nobody could check: the budget is spent, or the numbers are too large.
  unchecked: number[][];
};

/** `isIdle`: nothing depends on what is found of these unknowns. */
export function pinned(
  unknowns: readonly Unknown[],
  rows: readonly Row[],
  budget: Budget,
  isIdle: (members: readonly number[]) => boolean = () => false,
): Pinned {
  const found = new Map<number, number>();
  const unchecked: number[][] = [];
  const rowsOf: Row[][] = unknowns.map(() => []);
  for (const row of rows) for (const [unknown] of row.terms) rowsOf[unknown]?.push(row);
  const seen = new Set<number>();
  const groups: { members: number[]; linked: Set<Row> }[] = [];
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
    if (linked.size > 0 && !isIdle(members)) groups.push({ members, linked });
  }
  // The small ones first: a large one may take all that is left.
  for (const { members, linked } of groups.sort((a, b) => a.members.length - b.members.length)) {
    // Its table alone is more than what is left. A small one may have its answer already.
    if (members.length * linked.size > Math.max(budget.left, 1e6)) {
      unchecked.push(members);
      continue;
    }
    const ranks = new Map(members.map((member, rank) => [member, rank]));
    const some = members.map((member) => unknowns[member] as Unknown);
    const own = [...linked].map(({ terms, value }) => ({
      value,
      terms: terms.map(([unknown, by]) => [ranks.get(unknown) as number, by] as const),
    }));
    // Most groups are the same from one round of masks to the next.
    const id = JSON.stringify([some, own.map(({ value, terms }) => [String(value), terms])]);
    const known = budget.answers.get(id);
    const answer = known === undefined ? answerOf(some, own, budget) : known;
    budget.answers.set(id, answer);
    if (!answer) unchecked.push(members);
    else for (const [rank, value] of answer) found.set(members[rank] as number, value + 0);
  }
  return { found, unchecked };
}

/** Null: not checked. */
function answerOf(
  some: readonly Unknown[],
  rows: readonly Row[],
  budget: Budget,
): Map<number, number> | null {
  const width = some.length;
  // Sums are only compared with one another, but a count must be told from the next one.
  const isLarge = some.some(({ step }) => step > 0) && rows.some(({ value }) => Math.abs(value) > MAX_SIZE);
  const tableOf = (unknowns: readonly Unknown[], of: readonly Row[]): Table =>
    of.map(({ terms, value }) => {
      const line = new Float64Array(width + 1);
      line[width] = value;
      for (const [rank, by] of terms) {
        line[rank] = (line[rank] as number) + by;
        line[width] = (line[width] as number) - by * (unknowns[rank] as Unknown).low;
      }
      return line;
    });
  try {
    if (isLarge) return null;
    spend(budget, rows.length * width);
    const zeros = some.map(({ step }) => ({ low: 0, step }));
    // A value that only readers know has no bounds for us, and must not hide those of the others.
    const bounded = rows.filter(({ value }) => !Number.isNaN(value));
    // When the least values cannot all be right, some of them are 0.
    const answer =
      pinnedTogether(some, tableOf(some, bounded), budget) ??
      pinnedTogether(zeros, tableOf(zeros, bounded), budget);
    const isExact = answer !== null && bounded.length === rows.length;
    return new Map([...(isExact ? [] : determined(tableOf(zeros, rows), budget)), ...(answer ?? [])]);
  } catch (error) {
    if (error !== SPENT) throw error;
    return null;
  }
}
const SPENT = new Error('the budget is spent');
function spend(budget: Budget, work: number): void {
  budget.left -= work;
  if (budget.left < 0) throw SPENT;
}

// Unknowns counted from their least value; the last column is the value of each row.
type Table = Float64Array[];
function pivot(
  table: Table,
  basis: number[],
  row: number,
  column: number,
  tolerance: number,
  budget: Budget,
): void {
  const line = table[row] as Float64Array;
  const width = line.length - 1;
  const by = line[column] as number;
  // Nearly all of them are 0.
  const used: number[] = [];
  for (let j = 0; j <= width; j++) {
    if (line[j] === 0) continue;
    line[j] = (line[j] as number) / by;
    used.push(j);
  }
  let work = 4 * table.length + width;
  for (const other of table) {
    const times = other[column] as number;
    if (other === line || times === 0) continue;
    work += used.length;
    for (const j of used) {
      const left = (other[j] as number) - times * (line[j] as number);
      other[j] = Math.abs(left) < (j === width ? tolerance * 1e-3 : EPSILON) ? 0 : left;
    }
  }
  basis[row] = column;
  spend(budget, work);
}
/** Leaves one row for each unknown of `basis`: the one that gives it, when the unknowns out of it are 0. */
function eliminate(table: Table, budget: Budget) {
  const width = (table[0]?.length ?? 1) - 1;
  const at = (row: number, column: number) => table[row]?.[column] as number;
  const tolerance = EPSILON * Math.max(1, ...table.map((line) => Math.abs(line[width] as number) || 0));
  const basis: number[] = [];
  // Those of the fewest rows first: what only one row has costs nothing to the others.
  const uses = new Uint32Array(width);
  for (const line of table)
    for (let j = 0; j < width; j++) if (line[j] !== 0) uses[j] = (uses[j] as number) + 1;
  const columns = [...uses.keys()].sort((a, b) => (uses[a] as number) - (uses[b] as number) || a - b);
  for (const column of columns) {
    if (basis.length === table.length) break;
    const row = basis.length;
    let best = row;
    let size = 0;
    for (let i = row; i < table.length; i++) {
      const by = Math.abs((table[i] as Float64Array)[column] as number);
      if (by > size) [best, size] = [i, by];
    }
    spend(budget, table.length - row);
    if (size <= EPSILON) continue;
    [table[row], table[best]] = [table[best] as Float64Array, table[row] as Float64Array];
    pivot(table, basis, row, column, tolerance, budget);
  }
  // The equations left say nothing, or contradict the others: the data changed between two blocks.
  const left = table.splice(basis.length);
  const possible =
    left.every((line) => Math.abs(line[width] as number) <= tolerance) &&
    table.every((line) => !Number.isNaN(line[width]));
  return { width, at, basis, tolerance, possible };
}

/** What the equations determine whatever the least values are. */
function determined(table: Table, budget: Budget): Map<number, number> {
  const { width, at, basis } = eliminate(table, budget);
  const isAlone = (row: number) =>
    (table[row] as Float64Array).every((by, j) => j === width || j === basis[row] || by === 0);
  return new Map(basis.flatMap((column, row) => (isAlone(row) ? [[column, at(row, width)] as const] : [])));
}

/** The simplex method, with the rule of Bland, which never turns in circles. Null: no values are possible. */
function pinnedTogether(
  unknowns: readonly Unknown[],
  table: Table,
  budget: Budget,
): Map<number, number> | null {
  const { width, at, basis, tolerance, possible } = eliminate(table, budget);
  if (!possible) return null;
  let pivots = 0;
  const turn = (row: number, column: number) => {
    pivots++;
    pivot(table, basis, row, column, tolerance, budget);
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
    if (column < 0) return null;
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
  const values = new Float64Array(width);
  const meetAll = () => {
    values.fill(0);
    for (let row = 0; row < basis.length; row++) values[basis[row] as number] = at(row, width);
    for (let column = 0; column < width; column++) {
      const value = values[column] as number;
      if (value < (least[column] as number)) least[column] = value;
      if (value > (most[column] as number)) most[column] = value;
    }
    spend(budget, width);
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
      while (onlyValue(target) !== null) {
        const row = basis.indexOf(target);
        // Not in the basis, it is at its least.
        if (row < 0 && !up) break;
        const column = row < 0 ? target : entering(row, up ? -1 : 1);
        if (column < 0) break;
        let leaving = -1;
        let limit = Infinity;
        spend(budget, table.length);
        for (let i = 0; i < table.length; i++) {
          const line = table[i] as Float64Array;
          const by = line[column] as number;
          if (by <= EPSILON) continue;
          const ratio = Math.max(0, line[width] as number) / by;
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
