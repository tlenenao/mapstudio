// `core/schema`, not `core`: a Worker holds neither the charts nor the files that they load on demand.
import {
  bucketsOf,
  type DataPoint,
  type DataRequest,
  type DataResult,
  type GroupBy,
  type Indicator,
  MAX_ZONES,
  MIN_PROTECTED_SPREAD_ROWS,
  orderShown,
  type SimpleMeasure,
  type SplitBy,
  type TimeUnit,
} from '@mapstudio/core/schema';
import type { LayerCapabilities } from '../planner/capabilities.ts';
import { DataError, type Plan, type PlannedQuery, SPREAD } from '../planner/plan.ts';
import { crossDisclose } from './cross.ts';
import { disclose } from './disclosure.ts';

export type Cell = string | number | null;
export type Table = readonly Record<string, Cell>[];
export type ComputeInput = {
  indicator: Indicator;
  request: DataRequest;
  plan: Extract<Plan, { kind: 'queries' }>;
  // One for each query of the plan, in the same order, with the columns of `columnsOf`.
  tables: readonly Table[];
  updatedAt: string | null;
  queriedAt: string;
  domains?: LayerCapabilities['domains'];
  // Of the groups to show, whatever their size: those of another indicator, to lay both side by side. The rest
  // goes to the others. Only for the groups of a dimension.
  keys?: readonly string[];
};

export const NONE = '__none__';
export const OTHERS = '__others__';
// The most periods in a result.
const MAX_PERIODS = 1000;
const MIN_SPREAD_ROWS = 5;

const unexpected = () => new DataError('unexpected');

/** The columns that the computation reads in the answer to a query. */
export function columnsOf({ shape, measure, groupFields, spread }: PlannedQuery): string[] {
  const fields = groupFields.map(({ field }) => field);
  if (shape === 'rows') return [...new Set(measure.kind === 'count' ? fields : [...fields, measure.field])];
  const statistics = { count: [], distinct: [], sum: ['c', 's'], mean: ['c', 's'], percentile: ['c', 'p'] };
  const names = ['n', ...statistics[measure.kind], ...(spread ? Object.keys(SPREAD) : [])];
  // The layer would answer with one value for two columns.
  if (fields.some((field) => names.includes(field.toLowerCase()))) throw unexpected();
  return [...new Set([...fields, ...names])];
}

/** The rows without a code, and those with an empty or a blank one, are one group. */
export const isBlank = (code: Cell): boolean => String(code ?? '').trim() === '';

export function cellOf(row: Table[number], column: string): Cell {
  const cell = Object.hasOwn(row, column) ? row[column] : undefined;
  if (typeof cell === 'string' || cell === null) return cell;
  // Beyond this, a double no longer tells two whole numbers apart: two codes would become one.
  if (typeof cell !== 'number' || !(Math.abs(cell) <= Number.MAX_SAFE_INTEGER)) throw unexpected();
  return cell;
}
// Some databases write their big integers as texts.
export function numberOf(row: Table[number], column: string): number | null {
  const cell = cellOf(row, column);
  if (typeof cell !== 'string') return cell;
  const value = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(cell) ? Number(cell) : Number.NaN;
  if (!(Math.abs(value) <= Number.MAX_SAFE_INTEGER)) throw unexpected();
  return value;
}
export function countOf(row: Table[number], column: string): number {
  const count = numberOf(row, column);
  if (count === null || count < 0 || !Number.isSafeInteger(count)) throw unexpected();
  return count;
}

/** The rows that a rate of counts is divided by, without any group. Null: another measure. */
export function denominatorsOf({ indicator: { measure }, plan, tables }: ComputeInput) {
  if (measure.kind !== 'rate' || measure.numerator.kind !== 'count' || measure.denominator.kind !== 'count')
    return null;
  const rowsOf = (series: PlannedQuery['series']) => {
    const rank = plan.queries.findIndex((query) => query.series === series && query.term === 'denominator');
    const table = tables[rank] ?? [];
    if (plan.queries[rank]?.shape === 'rows') return table.length;
    return table[0] ? countOf(table[0], 'n') : 0;
  };
  return { total: rowsOf('current'), previousTotal: rowsOf('previous') };
}

// What is known of one group, for one measure. Everything but `p` can be merged with another group.
type Tally = {
  n: number;
  // Values that are not null, and their sum.
  c: number;
  s: number;
  // Percentile given by the layer. Undefined: not given.
  p: number | null | undefined;
  // Those of SPREAD, given by the layer. Null: two groups were merged.
  spread: number[] | null | undefined;
  values: number[];
  distinct: Set<Cell>;
};
const emptyTally = (): Tally => ({
  n: 0,
  c: 0,
  s: 0,
  p: undefined,
  spread: undefined,
  values: [],
  distinct: new Set(),
});

function tallyOf(row: Table[number], { shape, measure, spread }: PlannedQuery): Tally {
  const tally = emptyTally();
  tally.n = shape === 'rows' ? 1 : countOf(row, 'n');
  if (measure.kind === 'count') return tally;
  if (measure.kind === 'distinct') {
    const value = cellOf(row, measure.field);
    if (value !== null) tally.distinct.add(value);
    return tally;
  }
  if (shape === 'rows') {
    const value = numberOf(row, measure.field);
    if (value === null) return tally;
    return { ...tally, c: 1, s: value, values: spread || measure.kind === 'percentile' ? [value] : [] };
  }
  const name = measure.kind === 'percentile' ? 'p' : 's';
  const statistic = numberOf(row, name);
  tally.c = countOf(row, 'c');
  // Some layers give 0 for the sum of nothing. Any other contradiction is an answer that cannot be read.
  if (tally.c > tally.n || (tally.c === 0 ? !!statistic : statistic === null)) throw unexpected();
  if (name === 's') tally.s = statistic ?? 0;
  else tally.p = tally.c === 0 ? null : statistic;
  if (spread && tally.c > 0) {
    tally.spread = Object.keys(SPREAD).map((column) => numberOf(row, column) ?? Number.NaN);
    // Interpolated one by one: two equal ones may differ by their last digit.
    const isAfter = (value: number, last: number) => value >= last - Math.abs(last) * 1e-9;
    if (!tally.spread.every((value, i, all) => isAfter(value, all[i - 1] ?? value))) throw unexpected();
    tally.spread = tally.spread.map((_, i, all) => Math.max(...all.slice(0, i + 1)));
  }
  return tally;
}

function merge(into: Tally, tally: Tally): void {
  if (tally.p !== undefined) {
    // Two percentiles cannot be merged, and neither of them is the right one.
    if (into.p !== undefined) throw unexpected();
    into.p = tally.p;
  }
  if (tally.spread !== undefined) into.spread = into.spread === undefined ? tally.spread : null;
  into.n += tally.n;
  into.c += tally.c;
  into.s += tally.s;
  for (const value of tally.values) into.values.push(value);
  for (const value of tally.distinct) into.distinct.add(value);
}

/** Interpolated between the two nearest values, like PERCENTILE_CONT. */
function percentileOf(values: readonly number[], percentile: number): number | null {
  const sorted = Float64Array.from(values).sort();
  const rank = percentile * (sorted.length - 1);
  const low = sorted[Math.floor(rank)];
  const high = sorted[Math.ceil(rank)];
  return low === undefined || high === undefined ? null : low + (high - low) * (rank - Math.floor(rank));
}
function resultOf(tally: Tally, measure: SimpleMeasure): number | null {
  switch (measure.kind) {
    case 'count':
      return tally.n;
    case 'distinct':
      return tally.distinct.size;
    case 'sum':
      return tally.c === 0 ? null : tally.s;
    case 'mean':
      return tally.c === 0 ? null : tally.s / tally.c;
    case 'percentile':
      return tally.p !== undefined ? tally.p : percentileOf(tally.values, measure.percentile);
  }
}
function spreadOf({ c, spread, values }: Tally, least: number): Pick<DataPoint, 'spread'> {
  if (c < least || spread === null) return {};
  const found = spread ?? Object.values(SPREAD).map((percentile) => percentileOf(values, percentile));
  const [low, q1, median, q3, high] = found as [number, number, number, number, number];
  return { spread: { low, q1, median, q3, high } };
}
/** The counts that the threshold judges: what the value is made of. */
function judged({ n, c, distinct }: Tally, { kind }: SimpleMeasure): number[] {
  // Many rows can hold one value, and few rows few values.
  if (kind === 'distinct') return [n, distinct.size];
  return [kind === 'count' ? n : c];
}

/**
 * Both terms count rows, and the numerator counts some of those of the denominator: the difference is a count that
 * the rate gives away. Conditions are only compared as texts.
 */
function isShare(measure: Indicator['measure']): boolean {
  if (measure.kind !== 'rate') return false;
  const { numerator, denominator } = measure;
  if (numerator.kind !== 'count' || denominator.kind !== 'count') return false;
  const [some = '', all] = [numerator.where, denominator.where];
  return !all || some === all || (some.startsWith(`${all} AND `) && !/\bor\b/i.test(some));
}

const keyOfDay = (day: string, unit: TimeUnit) => {
  if (unit === 'year') return day.slice(0, 4);
  if (unit === 'month') return day.slice(0, 7);
  return `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
};
/** The day of an answer: a moment, or the text of a field of days, which has no time zone. */
function dayOf(cell: Cell, timeZone: string): string {
  try {
    if (typeof cell === 'number')
      return Temporal.Instant.fromEpochMilliseconds(cell)
        .toZonedDateTimeISO(timeZone)
        .toPlainDate()
        .toString();
    if (cell !== null && /^\d{4}-\d\d-\d\d$/.test(cell)) return Temporal.PlainDate.from(cell).toString();
  } catch {} // same error as below
  throw unexpected();
}

type Series = PlannedQuery['series'];
type Tallies = Map<string, Tally>;
// `columns` and `cells`, by column then by row: only with a second grouping.
type Groups = { rows: Tallies; columns: Tallies; cells: Map<string, Tallies>; total: Tally };
const emptyGroups = (): Groups => ({
  rows: new Map(),
  columns: new Map(),
  cells: new Map(),
  total: emptyTally(),
});
function add(tallies: Tallies, key: string, tally: Tally): void {
  const group = tallies.get(key) ?? emptyTally();
  merge(group, tally);
  tallies.set(key, group);
}
function addCell({ cells }: Groups, column: string, row: string, tally: Tally): void {
  const tallies = cells.get(column) ?? new Map();
  add(tallies, row, tally);
  cells.set(column, tallies);
}
/** The rows of the denominator that are not in the numerator. */
function complementOf(some: Groups, all: Groups): Groups {
  const left = (tally: Tally, part = emptyTally()) => ({ ...emptyTally(), n: Math.max(0, tally.n - part.n) });
  const leftOf = (tallies: Tallies, parts?: Tallies) =>
    new Map([...tallies].map(([key, tally]) => [key, left(tally, parts?.get(key))]));
  return {
    rows: leftOf(all.rows, some.rows),
    columns: leftOf(all.columns, some.columns),
    cells: new Map([...all.cells].map(([key, tallies]) => [key, leftOf(tallies, some.cells.get(key))])),
    total: left(all.total, some.total),
  };
}
// One of the two groupings. `labels`: rows behind each label of each key, the most frequent one is shown.
type Axis = {
  name: 'rows' | 'columns';
  by: GroupBy | SplitBy;
  roles: readonly [key: string, label: string];
  refusal: 'others-not-computable' | 'split-not-computable';
  labels: Map<string, Map<string, number>>;
};

/** Turns the answers to the queries of a plan into a result, masked if the indicator asks for it. */
export function compute({
  indicator,
  request,
  plan,
  tables,
  updatedAt,
  queriedAt,
  domains,
  keys: chosen,
}: ComputeInput): DataResult {
  const { groupBy, splitBy, compare } = request;
  const { measure } = indicator;
  // That of the page, see `withPageThreshold`.
  const { disclosureThreshold: threshold } = indicator;
  const terms: { term: string; simple: SimpleMeasure }[] =
    measure.kind === 'rate'
      ? [
          { term: 'numerator', simple: measure.numerator },
          { term: 'denominator', simple: measure.denominator },
        ]
      : [{ term: 'value', simple: measure }];
  if (tables.length !== plan.queries.length) throw unexpected();

  const ranges = { current: plan.period, previous: plan.previous };
  function periodsOf(by: GroupBy | SplitBy, series: Series): string[] {
    const range = ranges[series];
    if (by.kind !== 'time' || !range) return [];
    const keys = bucketsOf(range, by.unit).map(({ key }) => key);
    if (keys.length > MAX_PERIODS) throw new DataError('refused', 'too-many-rows');
    return keys;
  }

  const groups = new Map<string, Groups>();
  const groupsOf = (series: Series, term: string) => {
    const name = `${series} ${term}`;
    const found = groups.get(name) ?? emptyGroups();
    groups.set(name, found);
    return found;
  };
  const rowAxis: Axis = {
    name: 'rows',
    by: groupBy,
    roles: ['dimension', 'label'],
    labels: new Map(),
    refusal: 'others-not-computable',
  };
  const columnAxis: Axis | null = splitBy && {
    name: 'columns',
    by: splitBy,
    roles: ['split', 'split-label'],
    labels: new Map(),
    refusal: 'split-not-computable',
  };
  const seen = new Set<string>();

  /** Key of the group that a row belongs to. Null: it only counts in the total. */
  function keyOf(
    { by, roles, labels }: Axis,
    row: Table[number],
    { bucket, groupFields, series }: PlannedQuery,
    n: number,
  ): string | null {
    const field = (role: string) => groupFields.find((group) => group.role === role)?.field;
    if (by.kind === 'time') {
      const day = field('day');
      if (day === undefined) return bucket;
      const range = ranges[series];
      const date = dayOf(cellOf(row, day), plan.layerTimeZone);
      if (!range || date < range.from || date > range.to) throw unexpected();
      return keyOfDay(date, by.unit);
    }
    const dimension = field(roles[0]);
    if (dimension === undefined) return null;
    const code = cellOf(row, dimension);
    if (code === NONE || code === OTHERS) throw unexpected();
    const key = isBlank(code) ? NONE : String(code);
    const labelField = field(roles[1]);
    const label = labelField === undefined ? null : cellOf(row, labelField);
    const named = (cell: Cell, name = '') => domains?.get(name)?.get(String(cell)) ?? cell;
    const names = key === NONE ? [] : [named(label, labelField), named(code, dimension), code];
    const text = names.map((name) => String(name ?? '')).find((name) => name.trim()) ?? 'Non renseigné';
    const known = labels.get(key) ?? new Map<string, number>();
    labels.set(key, known.set(text, (known.get(text) ?? 0) + n));
    return key;
  }

  plan.queries.forEach((query, index) => {
    const { series, term, shape, bucket, groupFields } = query;
    const table = tables[index] as Table;
    columnsOf(query);
    if (shape === 'total' && table.length !== 1) throw unexpected();
    const found = groupsOf(series, term);
    for (const row of table) {
      if (shape === 'groups') {
        // A group given twice would be counted twice. Slices of days have no day in common.
        const cells = groupFields.map(({ field }) => cellOf(row, field));
        const id = JSON.stringify([series, term, bucket, groupFields.map(({ role }) => role), cells]);
        if (seen.has(id)) throw unexpected();
        seen.add(id);
      }
      const tally = tallyOf(row, query);
      const key = keyOf(rowAxis, row, query, tally.n);
      const column = columnAxis && keyOf(columnAxis, row, query, tally.n);
      // The percentile of a layer only counts for the group it was asked for.
      const { p } = tally;
      if (column !== null) {
        add(found.columns, column, { ...tally, p: undefined });
        if (key !== null) addCell(found, column, key, tally);
      }
      if (key !== null && (column === null || p === undefined)) add(found.rows, key, tally);
      if (key === null || p === undefined) merge(found.total, tally);
    }
  });
  // Judged like the terms of the measure, but never shown.
  const judgedTerms = [...terms];
  if (isShare(measure)) {
    judgedTerms.push({ term: 'complement', simple: { kind: 'count' } });
    for (const series of ['current', 'previous'] as const) {
      const complement = complementOf(groupsOf(series, 'numerator'), groupsOf(series, 'denominator'));
      groups.set(`${series} complement`, complement);
    }
  }

  const nothing = emptyTally();
  const isSmall = (tally: Tally, simple: SimpleMeasure) =>
    threshold !== null && judged(tally, simple).some((count) => count > 0 && count < threshold);
  /** Judges every group of a series, before any of them goes to the others. */
  function judge({ name, by }: Axis, series: Series, codes: readonly string[]) {
    const keys = by.kind === 'time' ? periodsOf(by, series) : codes;
    const talliesOf = (term: string) => {
      const { [name]: tallies, total } = groupsOf(series, term);
      return by.kind === 'none' ? [total] : keys.map((key) => tallies.get(key) ?? nothing);
    };
    const parts = judgedTerms.map(({ term, simple }) => {
      const { [name]: tallies, total } = groupsOf(series, term);
      const counts = talliesOf(term).map((tally) => judged(tally, simple));
      const of =
        isShare(measure) && term !== 'denominator' ? talliesOf('denominator').map(({ n }) => n) : undefined;
      const hidden = new Set<string>();
      // Different values do not add up: their total can be small when their sum is not.
      let totalHidden = isSmall(total, simple);
      for (const rank of threshold === null ? [] : judged(nothing, simple).keys()) {
        const found = disclose(
          counts.map((some) => some[rank] as number),
          threshold as number,
          of,
        );
        for (const index of found.hidden) hidden.add(keys[index] ?? '');
        totalHidden ||= found.total;
      }
      return { simple, tallies, totalHidden, hidden };
    });
    return { keys, parts, totalHidden: parts.some(({ totalHidden }) => totalHidden) };
  }

  /** The groups to show of each series, those beyond the limit together. `cut`: some of them are left out. */
  function arrange(axis: Axis) {
    const { name, by, labels, refusal } = axis;
    const [rankTerm, ranked] = [terms.at(-1)?.term as string, terms.at(-1)?.simple as SimpleMeasure];
    const { [name]: ranks } = groupsOf('current', rankTerm);
    // The largest first: the largest sums, otherwise the most rows, those of the denominator for a rate.
    const sizeOf = (key: string) => {
      const tally = ranks.get(key) ?? nothing;
      return measure.kind === 'sum' ? (resultOf(tally, ranked) ?? -Infinity) : tally.n;
    };
    const given = name === 'rows' ? chosen : undefined;
    const wanted = given?.filter((key) => key !== OTHERS) ?? [];
    const codes = [...new Set([...labels.keys(), ...wanted])].sort((a, b) => {
      const [first, second] = [sizeOf(a), sizeOf(b)];
      return first === second ? (a < b ? -1 : 1) : second - first;
    });
    // A map without some of its zones, or with others together, would be a wrong one.
    if (by.kind === 'dimension' && by.limit > MAX_ZONES && codes.length > by.limit)
      throw new DataError('refused', 'too-detailed');
    const current = judge(axis, 'current', codes);
    const previous = compare === 'none' ? null : judge(axis, 'previous', codes);
    const arranged = (keys: readonly string[], cut = false) => ({
      cut,
      folded: 0,
      current: { ...current, keys },
      previous: previous && { ...previous, keys },
    });
    if (by.kind !== 'dimension') return { cut: false, folded: 0, current, previous };
    const rest = codes.length > wanted.length;
    if (given ? !rest && !given.includes(OTHERS) : codes.length <= by.limit) return arranged(given ?? codes);
    // Nothing can be shown, not even together: "others" would tell that there are more groups than the limit,
    // and the largest groups that they are the largest.
    if (!given && current.totalHidden) return arranged(codes.toSorted().slice(0, by.limit), true);
    if (rest && terms.some(({ simple }) => simple.kind === 'percentile'))
      throw new DataError('refused', refusal);
    // A masked point beside the others would tell that each of them is smaller than it: with the total, that
    // gives small counts away. So the groups to hide go to the others, which can then be shown.
    const top = given
      ? wanted
      : codes.filter((key) => !current.parts.some(({ hidden }) => hidden.has(key))).slice(0, by.limit - 1);
    const kept = new Set(top);
    const toOthers = (key: string) => {
      for (const found of groups.values()) {
        add(found[name], OTHERS, found[name].get(key) ?? nothing);
        if (name === 'columns')
          for (const [row, tally] of found.cells.get(key) ?? []) addCell(found, OTHERS, row, tally);
        else for (const column of found.cells.values()) add(column, OTHERS, column.get(key) ?? nothing);
      }
    };
    for (const key of codes) if (!kept.has(key)) toOthers(key);
    // Groups that hold the same few values are still few values together.
    while (
      !given &&
      top.length > 0 &&
      current.parts.some(({ tallies, simple }) => isSmall(tallies.get(OTHERS) ?? nothing, simple))
    ) {
      const last = top.pop() as string;
      kept.delete(last);
      toOthers(last);
    }
    // These groups were not chosen for what the series hides. Judged from what all its groups would show, no more.
    const fixed = [...(given ? current.parts : []), ...(previous?.parts ?? [])];
    for (const { simple, tallies, hidden, totalHidden } of fixed) {
      const others = tallies.get(OTHERS) ?? nothing;
      const folded = [...hidden].filter((key) => !kept.has(key)).length;
      // With a part of the hidden groups only, the others would give the rest of them away.
      const partial = folded > 0 && folded < hidden.size;
      if (partial || isSmall(others, simple) || (totalHidden && judged(others, simple).some(Boolean)))
        hidden.add(OTHERS);
    }
    return { ...arranged([...top, OTHERS]), folded: codes.length - kept.size };
  }
  const rows = arrange(rowAxis);
  const columns = columnAxis && arrange(columnAxis);
  type Judged = typeof rows.current;

  function ratio(tallyIn: (term: string) => Tally): number | null {
    const [value = null, divisor] = terms.map(({ term, simple }) => resultOf(tallyIn(term), simple));
    const result =
      measure.kind !== 'rate' ? value : value === null || !divisor ? null : (value / divisor) * measure.per;
    if (result !== null && !(Math.abs(result) <= Number.MAX_SAFE_INTEGER)) throw unexpected();
    return result;
  }
  const isHidden = ({ parts }: Judged, key: string) => parts.some(({ hidden }) => hidden.has(key));
  // The value of a group, by its rank: periods are compared by rank. Undefined: masked. Null: there is none.
  type Values = (rank: number) => number | null | undefined;
  const valuesOf = (series: Series): Values => {
    const judgedRows = rows[series];
    return (rank) => {
      const key = judgedRows?.keys[rank];
      if (!judgedRows || key === undefined) return null;
      if (isHidden(judgedRows, key)) return undefined;
      return ratio((term) => groupsOf(series, term).rows.get(key) ?? nothing);
    };
  };

  /** Ranks of the cells to hide, as `row:column`. */
  function hiddenCells(series: Series, ofRows: Judged, ofColumns: Judged): ReadonlySet<string> {
    if (threshold === null) return new Set();
    const cellsOf = (term: string, numberIn: (tally: Tally) => number) => {
      const { cells } = groupsOf(series, term);
      return ofRows.keys.map((row) =>
        ofColumns.keys.map((column) => numberIn(cells.get(column)?.get(row) ?? nothing)),
      );
    };
    const ranksOf = (axis: Judged) =>
      new Set(axis.keys.flatMap((key, i) => (isHidden(axis, key) ? [i] : [])));
    // What one of the two groupings shows is known.
    const total = ofRows.totalHidden && ofColumns.totalHidden;
    const margins = { rows: ranksOf(ofRows), columns: ranksOf(ofColumns), total };
    const found = terms.flatMap(({ term, simple }) =>
      judged(nothing, simple).flatMap((_, rank) => {
        const counts = cellsOf(term, (tally) => judged(tally, simple)[rank] as number);
        const options = {
          margins,
          ...(term === 'numerator' && isShare(measure) ? { of: cellsOf('denominator', ({ n }) => n) } : {}),
          // The rows of a mean may be known: it then gives its sum.
          ...(simple.kind === 'sum' || simple.kind === 'mean'
            ? { amounts: cellsOf(term, ({ s }) => s) }
            : {}),
        };
        return [...crossDisclose(counts, threshold, options)];
      }),
    );
    return new Set(found);
  }
  function cellValues(series: Series): (column: number) => Values {
    const [ofRows, ofColumns] = [rows[series], columns?.[series]];
    if (!ofRows || !ofColumns) return () => () => null;
    const hidden = hiddenCells(series, ofRows, ofColumns);
    return (column) => (row) => {
      const [rowKey, columnKey] = [ofRows.keys[row], ofColumns.keys[column]];
      if (rowKey === undefined || columnKey === undefined) return null;
      if (rows.cut || columns?.cut || hidden.has(`${row}:${column}`)) return undefined;
      const value = ratio((term) => groupsOf(series, term).cells.get(columnKey)?.get(rowKey) ?? nothing);
      return measure.kind === 'sum' ? (value ?? 0) : value;
    };
  }

  const pointsOf = (values: Values, compared: Values) =>
    rows.current.keys.map((key, rank): DataPoint => {
      const value = values(rank);
      const before = value === undefined ? null : compared(rank);
      return {
        key,
        label: labelOf(key, rowAxis.labels.get(key)),
        value: value ?? null,
        // A masked point loses its comparison, whatever it was: to say that it was small would tell something.
        ...(compare === 'none' ? {} : { previous: before ?? null }),
        ...(before === undefined ? { previousMasked: true as const } : {}),
        ...(value === undefined ? { masked: true as const } : {}),
      };
    });
  const [current, previous] = [valuesOf('current'), valuesOf('previous')];
  const points = pointsOf(current, previous).map((point, i): DataPoint => {
    const key = rows.current.keys[i] as string;
    // The others are not one group.
    if (!request.spread || point.masked || key === OTHERS) return point;
    // With the threshold of the page, a group that is shown is never too small for its spread.
    const least = threshold === null ? MIN_SPREAD_ROWS : MIN_PROTECTED_SPREAD_ROWS;
    return { ...point, ...spreadOf(groupsOf('current', 'value').rows.get(key) ?? nothing, least) };
  });
  function seriesOf(
    by: SplitBy,
    axis: Axis,
    arranged: typeof rows,
  ): Pick<DataResult, 'split' | 'series' | 'seriesMasked'> {
    const [cells, compared] = [cellValues('current'), cellValues('previous')];
    const all = arranged.current.keys.map((key, rank) => ({
      key,
      label: labelOf(key, axis.labels.get(key)),
      points: pointsOf(cells(rank), compared(rank)),
    }));
    const split = groupingOf(by);
    if (all.length === 0) return { split, series: all };
    // A column is there because it is not empty, and a visible 0 says that the hidden cells beside it are not: with
    // nothing else in a period, three hidden cells and a total of 3 are 1, 1 and 1.
    const cellsOf = all.flatMap(({ points }) => points);
    const tells = cellsOf.some(({ masked }) => masked) && !cellsOf.some(({ value }) => value);
    const tellsBefore =
      cellsOf.some(({ previousMasked }) => previousMasked) && !cellsOf.some(({ previous }) => previous);
    // The whole comparison is then hidden, with the columns that only the year before has. Those of time are always there.
    const series = tellsBefore
      ? all
          .filter(({ points }) => by.kind === 'time' || points.some(({ value, masked }) => value || masked))
          .map((one) => ({
            ...one,
            points: one.points.map((point) =>
              point.masked ? point : { ...point, previous: null, previousMasked: true as const },
            ),
          }))
      : all;
    // The others alone say no more than the rows, but would be hidden for some values of the other period only.
    if (tells || (threshold !== null && series.every(({ key }) => key === OTHERS)))
      return { split, series: [], seriesMasked: true };
    return { split, series };
  }
  const totalOf = (series: Series) =>
    rows[series]?.totalHidden ? undefined : ratio((term) => groupsOf(series, term).total);
  const total = totalOf('current');
  const previousTotal = compare === 'none' ? null : totalOf('previous');
  function groupingOf<By extends GroupBy | SplitBy>(by: By) {
    if (by.kind !== 'dimension') return by as Exclude<By, { kind: 'dimension' }>;
    const { dimension } = by;
    const name = indicator.dimensions.find(({ id }) => id === dimension)?.name ?? '';
    return { kind: 'dimension' as const, dimension, name };
  }

  const result: DataResult = {
    indicator: `${indicator.id}@${indicator.version}`,
    name: indicator.name,
    unit: indicator.unit,
    decimals: indicator.decimals,
    additivity: indicator.additivity,
    direction: indicator.direction,
    // Without a date the period filtered nothing.
    period: indicator.date ? plan.period : null,
    grouping: groupingOf(groupBy),
    compare,
    ...(indicator.date && plan.previous ? { previousPeriod: plan.previous } : {}),
    points,
    total: total ?? null,
    ...(total === undefined ? { totalMasked: true as const } : {}),
    ...(compare === 'none' ? {} : { previousTotal: previousTotal ?? null }),
    ...(previousTotal === undefined ? { previousTotalMasked: true as const } : {}),
    ...(plan.provisional ? { provisional: true as const } : {}),
    ...(threshold === null ? {} : { disclosureThreshold: threshold }),
    ...(threshold === null && rows.folded > 0 ? { foldedGroups: rows.folded } : {}),
    ...(splitBy && columnAxis && columns ? seriesOf(splitBy, columnAxis, columns) : {}),
    source: { label: indicator.source.label, updatedAt, queriedAt },
  };
  return orderShown(result, chosen !== undefined);
}

function labelOf(key: string, labels: ReadonlyMap<string, number> | undefined): string {
  if (key === OTHERS) return 'Autres';
  const [first] = [...(labels ?? [])].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1));
  return first ? first[0] : key;
}
