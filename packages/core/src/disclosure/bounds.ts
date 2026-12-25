// What the equations of a page say of its unknown values, when none of them is negative.

export type Unknown = {
  // The least that it can be.
  low: number;
  // The same, as long as the others allow it: what the numbers that are shown say, then what the names of a list say,
  // then what is only supposed.
  more?: number;
  named?: number;
  supposed?: number;
  // It is a multiple of this. 0: any number.
  step: number;
};
// The sum of `by` times each unknown, given by its rank, is `value`. NaN: known by readers, not by us.
export type Row = { terms: readonly (readonly [unknown: number, by: number])[]; value: number };

const EPSILON = 1e-9;
const QUICK_PIVOTS = 1000;
// Beyond, a rounding error may be larger than what tells two numbers apart.
const MAX_SIZE = 1e7;
const MIN_SIZE = 1e-6;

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

type Sized = Row & { unit: number };
/**
 * Sums of money are thousands of times larger than the counts beside them, so that a rounding error on them would be
 * large for a count. Each sum is read in a unit near the largest mean of its field: it is then the size of a count.
 * Units are powers of 2, which round nothing. Null: some of the numbers are still too far apart.
 */
function sized(some: readonly Unknown[], rows: readonly Row[]): { units: number[]; rows: Sized[] } | null {
  const isCount = (rank: number) => (some[rank] as Unknown).step > 0;
  // Only compared with one another.
  if (!some.some((_, rank) => isCount(rank)))
    return { units: some.map(() => 1), rows: rows.map((row) => ({ ...row, unit: 1 })) };
  const units = some.map(() => 1);
  // The size of a count beside a sum: the mean.
  const means = rows.flatMap(({ terms }) => {
    const sum = terms.find(([rank]) => !isCount(rank));
    return terms.flatMap(([rank, by]) =>
      sum && isCount(rank) ? [[sum[0], Math.abs(by / sum[1])] as const] : [],
    );
  });
  for (const [sum, mean] of means)
    units[sum] = Math.max(units[sum] as number, 2 ** Math.floor(Math.log2(Math.max(1, mean))));
  const unitOf = ({ terms }: Row) => Math.max(1, ...terms.map(([rank]) => units[rank] as number));
  // The sums of one row are of the same field.
  for (let more = true; more; ) {
    more = false;
    for (const row of rows) {
      const unit = unitOf(row);
      for (const [rank] of row.terms)
        if (!isCount(rank) && units[rank] !== unit) {
          units[rank] = unit;
          more = true;
        }
    }
  }
  const isApart = means.some(([sum, mean]) => {
    const unit = units[sum] as number;
    return unit > 1 && mean > 0 && mean / unit < MIN_SIZE;
  });
  const all = rows.map((row) => ({ ...row, unit: unitOf(row) }));
  return isApart || all.some(({ value, unit }) => Math.abs(value) / unit > MAX_SIZE)
    ? null
    : { units, rows: all };
}

/** Null: not checked. */
function answerOf(
  given: readonly Unknown[],
  all: readonly Row[],
  budget: Budget,
): Map<number, number> | null {
  const width = given.length;
  const read = sized(given, all);
  if (!read) return null;
  const { units, rows } = read;
  const some = given.map(({ low, more = 0, named = 0, supposed = 0, step }, rank) => ({
    ...{ low, more: Math.max(low, more), named: Math.max(low, more, named), step },
    supposed: Math.max(low, more, named, supposed),
    unit: units[rank] as number,
  }));
  const tableOf = (unknowns: readonly Measured[], of: readonly Sized[]): Table =>
    of.map(({ terms, value, unit }) => {
      const line = new Float64Array(width + 1);
      line[width] = value / unit;
      for (const [rank, by] of terms) {
        const own = unknowns[rank] as Measured;
        line[rank] = (line[rank] as number) + by * (own.unit / unit);
        line[width] = (line[width] as number) - by * (own.low / unit);
      }
      return line;
    });
  try {
    spend(budget, rows.length * width);
    const zeros = some.map((one) => ({ ...one, low: 0 }));
    // A value that only readers know has no bounds for us, and must not hide those of the others.
    const bounded = rows.filter(({ value }) => !Number.isNaN(value));
    // The mean of whole values has at least the denominator of its fraction; with other values, only 1. And when the
    // least values cannot all be right, some of them are 0.
    const whole = some.map((one) => ({
      ...one,
      low: one.supposed > 0 ? Math.max(one.supposed, one.step) : 0,
    }));
    // A number may hide that there is nothing: this must not cost what the names say.
    const named = some.map((one) => ({ ...one, low: one.named > 0 ? Math.max(one.named, one.step) : 0 }));
    const sure = some.map((one) => ({ ...one, low: one.more }));
    const ones = some.map((one) => ({ ...one, low: Math.max(one.low, Math.min(1, one.supposed)) }));
    const solved = (of: readonly Sized[]) => {
      for (const least of [whole, named, sure, ones, zeros]) {
        const next = pinnedTogether(least, tableOf(least, of), budget);
        if (next) return next;
      }
      return null;
    };
    const learnt = [...bounded];
    let answer: Map<number, number> | null = null;
    // A single multiple between two bounds is a value to go on with.
    for (let next = solved(learnt); next; next = solved(learnt)) {
      answer = next.found;
      if (next.rounded.length === 0) break;
      for (const rank of next.rounded)
        learnt.push({ terms: [[rank, 1]], value: answer.get(rank) as number, unit: 1 });
    }
    const isExact = answer !== null && rows.every(({ value }) => !Number.isNaN(value));
    const found = [...(isExact ? [] : determined(tableOf(zeros, rows), budget)), ...(answer ?? [])];
    return new Map(found.map(([rank, value]) => [rank, value * (units[rank] as number)]));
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

// What is found is in this unit, `low` is not. A count has a unit of 1.
type Measured = Unknown & { unit: number };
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
  unknowns: readonly Measured[],
  table: Table,
  budget: Budget,
): { found: Map<number, number>; rounded: number[] } | null {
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
  // Those that only their step leaves alone.
  const rounded: number[] = [];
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
  /** Its possible values: the first and the last multiple of its step. */
  function multiplesOf(column: number, step: number): [first: number, last: number] {
    const { low } = unknowns[column] as Measured;
    const margin = Math.max(tolerance, 1e-6) / step;
    return [
      Math.ceil((low + (least[column] as number)) / step - margin),
      Math.floor((low + (most[column] as number)) / step + margin),
    ];
  }
  /** Whether it has several possible values. */
  function isOpen(column: number): boolean {
    const { low, step, unit } = unknowns[column] as Measured;
    if (step > 0) {
      const [first, last] = multiplesOf(column, step);
      return last > first;
    }
    const [from, to] = [low / unit + (least[column] as number), low / unit + (most[column] as number)];
    return (
      to === Infinity ||
      to - from > Math.max(1e-6 * Math.max(1 / unit, Math.abs(to)), unit > 1 ? tolerance : 0)
    );
  }
  /** Its only possible value, or null. */
  function onlyValue(column: number): number | null {
    if (isOpen(column)) return null;
    const { low, step, unit } = unknowns[column] as Measured;
    if (step === 0) {
      const [from, to] = [low / unit + (least[column] as number), low / unit + (most[column] as number)];
      // Nearly alone is not nothing.
      return to * unit > 1e-6 ? to : from;
    }
    const [first, last] = multiplesOf(column, step);
    if (first === last) return first * step;
    // The values of a mean are not whole after all: its fraction says nothing of their number.
    const [one, other] = multiplesOf(column, 1);
    // None at all: two blocks contradict each other, and it is said to be known.
    return other > one ? null : one;
  }
  meetAll();
  for (let target = 0; target < width; target++) {
    for (const up of [true, false]) {
      while (!isOpen(target)) {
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
    if (value === null) continue;
    found.set(target, value);
    const isWide = (most[target] as number) - (least[target] as number) > Math.max(tolerance, 1e-6);
    if (isWide && (unknowns[target] as Measured).step > 0) rounded.push(target);
  }
  return { found, rounded };
}
