// `core/schema`, not `core`: a Worker holds neither the charts nor the files that they load on demand.
import {
  bucketsOf,
  type DataPoint,
  type DataRequest,
  type DataResult,
  type GroupBy,
  type Indicator,
  MAX_ZONES,
  type SimpleMeasure,
  type SplitBy,
  type TimeUnit,
} from '@mapstudio/core/schema';
import { type Counts, countKey, type SharedGroup } from '../disclosure/groups.ts';
import type { LayerCapabilities } from '../planner/capabilities.ts';
import { wordsOf } from '../planner/filter.ts';
import { conditionOf, DataError, type Plan, type PlannedQuery, SPREAD } from '../planner/plan.ts';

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
  // For an indicator with a threshold, those of the page. Null: the page has too few rows to show anything.
  shared?: readonly SharedGroup[] | null;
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
  const statistics: Partial<Record<SimpleMeasure['kind'], string[]>> = {
    ...{ sum: ['c', 's'], mean: ['c', 's'], percentile: ['c', 'p'] },
    ...{ min: ['c', 'least'], max: ['c', 'most'], stddev: ['c', 's', 'vari'] },
  };
  const names = ['n', ...(statistics[measure.kind] ?? []), ...(spread ? Object.keys(SPREAD) : [])];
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

// What is known of one group, for one measure. Everything but `p` can be merged with another group.
type Tally = {
  n: number;
  // Values that are not null, and their sum.
  c: number;
  s: number;
  // The squares of their distances to their mean, together.
  squares: number;
  // Beyond any number without a value.
  least: number;
  most: number;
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
  squares: 0,
  least: Number.POSITIVE_INFINITY,
  most: Number.NEGATIVE_INFINITY,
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
    return {
      ...tally,
      c: 1,
      s: value,
      least: value,
      most: value,
      values: spread || measure.kind === 'percentile' ? [value] : [],
    };
  }
  const names = { percentile: 'p', min: 'least', max: 'most', stddev: 'vari', sum: 's', mean: 's' } as const;
  const name = names[measure.kind];
  const statistic = numberOf(row, name);
  tally.c = countOf(row, 'c');
  // Some layers give 0 for the sum of nothing. Any other contradiction is an answer that cannot be read.
  // One value has no variance.
  const isNone = tally.c === 0 || (name === 'vari' && tally.c === 1);
  if (tally.c > tally.n || (isNone ? !!statistic : statistic === null)) throw unexpected();
  if (name === 's') tally.s = statistic ?? 0;
  else if (name === 'p') tally.p = tally.c === 0 ? null : statistic;
  else if (name === 'vari') {
    tally.s = numberOf(row, 's') ?? 0;
    tally.squares = Math.max(0, statistic ?? 0) * (tally.c - 1);
  } else if (tally.c > 0) tally[name] = statistic as number;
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
  if (into.c > 0 && tally.c > 0) {
    const apart = into.s / into.c - tally.s / tally.c;
    into.squares += (apart * apart * into.c * tally.c) / (into.c + tally.c);
  }
  into.squares += tally.squares;
  into.least = Math.min(into.least, tally.least);
  into.most = Math.max(into.most, tally.most);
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
    case 'min':
      return tally.c === 0 ? null : tally.least;
    case 'max':
      return tally.c === 0 ? null : tally.most;
    // Of a sample, as the layers give it.
    case 'stddev':
      return tally.c < 2 ? null : Math.sqrt(tally.squares / (tally.c - 1));
  }
}
function spreadOf({ c, spread, values }: Tally): Pick<DataPoint, 'spread'> {
  if (c < MIN_SPREAD_ROWS || spread === null) return {};
  const found = spread ?? Object.values(SPREAD).map((percentile) => percentileOf(values, percentile));
  const [low, q1, median, q3, high] = found as [number, number, number, number, number];
  return { spread: { low, q1, median, q3, high } };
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
/** The group that a row belongs to, as the layer writes it. Null: it only counts in the total. */
function codeOf(
  row: Table[number],
  { bucket, groupFields, series }: PlannedQuery,
  by: GroupBy | SplitBy,
  role: 'dimension' | 'split',
  plan: ComputeInput['plan'],
): string | null {
  const field = (role: string) => groupFields.find((group) => group.role === role)?.field;
  if (by.kind === 'time') {
    const day = field('day');
    if (day === undefined) return bucket;
    const range = series === 'current' ? plan.period : plan.previous;
    const date = dayOf(cellOf(row, day), plan.layerTimeZone);
    if (!range || date < range.from || date > range.to) throw unexpected();
    return keyOfDay(date, by.unit);
  }
  const dimension = field(role);
  if (dimension === undefined) return null;
  const code = cellOf(row, dimension);
  if (code === NONE || code === OTHERS) throw unexpected();
  return isBlank(code) ? NONE : String(code);
}

/**
 * From a group as the layer writes it to the member of a public list: any other one is not in the list. The periods
 * of a comparison are those of the same rank.
 */
function memberOf(members: Iterable<string>, by: GroupBy, { period, previous }: ComputeInput['plan']) {
  // The spaces around a code do not count.
  const known = new Map([...members].map((key) => [key.trim(), key]));
  const [now, before] = [period, previous].map((range) =>
    by.kind === 'time' && range ? bucketsOf(range, by.unit).map(({ key }) => key) : [],
  ) as [string[], string[]];
  return (code: string | null, series: Series): string => {
    const own = by.kind === 'time' && series === 'previous' ? now[before.indexOf(code ?? '')] : code;
    return known.get(own?.trim() ?? NONE) ?? NONE;
  };
}
/** The rows of each member of a public list. Those that are not in it are under `NONE`. */
export function countsOf({ request, plan, tables }: ComputeInput, members: readonly string[]): Counts {
  const { groupBy } = request;
  const keyOf = memberOf(members, groupBy, plan);
  const counts = { current: new Map<string, number>(), previous: new Map<string, number>() };
  plan.queries.forEach((query, index) => {
    const own = counts[query.series];
    for (const row of tables[index] ?? []) {
      const key = keyOf(codeOf(row, query, groupBy, 'dimension', plan), query.series);
      own.set(key, (own.get(key) ?? 0) + (query.shape === 'rows' ? 1 : countOf(row, 'n')));
    }
  });
  return counts;
}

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
// One of the two groupings. `labels`: rows behind each label of each key, the most frequent one is shown.
type Axis = {
  name: 'rows' | 'columns';
  by: GroupBy | SplitBy;
  roles: readonly [key: 'dimension' | 'split', label: 'label' | 'split-label'];
  refusal: 'others-not-computable' | 'split-not-computable';
  labels: Map<string, Map<string, number>>;
};

/** Turns the answers to the queries of a plan into a result, by the groups of the page if there is a threshold. */
export function compute({
  indicator,
  request,
  plan,
  tables,
  updatedAt,
  queriedAt,
  domains,
  keys: chosen,
  shared,
}: ComputeInput): DataResult {
  const { groupBy, splitBy, compare } = request;
  const { measure } = indicator;
  // Never the groups of a threshold as they are, whoever asks.
  if (indicator.disclosureThreshold !== null && (shared === undefined || splitBy)) throw unexpected();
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
    if (shared) return shared.map(({ key }) => key);
    const keys = bucketsOf(range, by.unit).map(({ key }) => key);
    if (keys.length > MAX_PERIODS) throw new DataError('refused', 'too-many-rows');
    return keys;
  }
  const groupOf = new Map(
    shared?.flatMap((group) => group.members.map((member) => [member, group] as const)),
  );
  const memberIn = shared && memberOf(groupOf.keys(), groupBy, plan);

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
    // From the public list, whatever the rows say, and with the groups that have none.
    labels: new Map(
      groupBy.kind === 'none' ? [] : shared?.map(({ key, label }) => [key, new Map([[label, 1]])]),
    ),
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
  function keyOf({ by, roles, labels }: Axis, row: Table[number], query: PlannedQuery, n: number) {
    const key = codeOf(row, query, by, roles[0], plan);
    if (memberIn) return by.kind === 'none' ? null : (groupOf.get(memberIn(key, query.series))?.key ?? null);
    if (key === null || by.kind === 'time') return key;
    const field = (role: string) => query.groupFields.find((group) => group.role === role)?.field ?? '';
    const [dimension, labelField] = [field(roles[0]), field(roles[1])];
    const code = cellOf(row, dimension);
    const label = labelField ? cellOf(row, labelField) : null;
    const named = (cell: Cell, name: string) => domains?.get(name)?.get(String(cell)) ?? cell;
    const names = key === NONE ? [] : [named(label, labelField), named(code, dimension), code];
    const text = names.map((name) => String(name ?? '')).find((name) => name.trim()) ?? 'Non renseigné';
    const known = labels.get(key) ?? new Map<string, number>();
    labels.set(key, known.set(text, (known.get(text) ?? 0) + n));
    return key;
  }

  // Too few rows in the page: they are not even read, or an error could say something of them.
  (shared === null ? [] : plan.queries).forEach((query, index) => {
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
  const nothing = emptyTally();
  // The groups were made from other answers of the layer: it must not have changed since, or a small number may show.
  for (const series of ['current', ...(compare === 'none' ? [] : ['previous' as const])] as const)
    for (const { term, simple } of shared ? terms : []) {
      const { rows, total } = groupsOf(series, term);
      const numberIn = ({ n, c }: Tally) => (simple.kind === 'count' ? n : c);
      const name = countKey(series, conditionOf(indicator, simple));
      const expected = shared?.map(({ key, counts }) => ({ key, count: counts[name] ?? Number.NaN })) ?? [];
      const isSame =
        numberIn(total) === expected.reduce((sum, { count }) => sum + count, 0) &&
        (groupBy.kind === 'none' ||
          expected.every(({ key, count }) => numberIn(rows.get(key) ?? nothing) === count));
      if (!isSame) throw new DataError('changed');
    }
  /** The keys to show of each series: the largest groups, and those beyond the limit together. */
  function arrange({ name, by, labels, refusal }: Axis): Record<Series, readonly string[]> {
    if (by.kind !== 'dimension')
      return { current: periodsOf(by, 'current'), previous: periodsOf(by, 'previous') };
    const [rankTerm, ranked] = [terms.at(-1)?.term as string, terms.at(-1)?.simple as SimpleMeasure];
    const { [name]: ranks } = groupsOf('current', rankTerm);
    // The largest first: the largest sums, otherwise the most rows, those of the denominator for a rate.
    const sizeOf = (key: string) => {
      const tally = ranks.get(key) ?? nothing;
      if (measure.kind === 'sum') return resultOf(tally, ranked) ?? -Infinity;
      // The groups of a threshold are not judged on the rows without a value.
      return shared && ranked.kind !== 'count' ? tally.c : tally.n;
    };
    const given = name === 'rows' ? chosen : undefined;
    const wanted = given?.filter((key) => key !== OTHERS) ?? [];
    // Groups that were made before the layer changed.
    if (shared && wanted.some((key) => !labels.has(key))) throw new DataError('changed');
    const codes = [...new Set([...labels.keys(), ...wanted])].sort((a, b) => {
      const [first, second] = [sizeOf(a), sizeOf(b)];
      return first === second ? (a < b ? -1 : 1) : second - first;
    });
    // A map without some of its zones, or with others together, would be a wrong one.
    if (by.limit > MAX_ZONES && codes.length > by.limit) throw new DataError('refused', 'too-detailed');
    const both = (keys: readonly string[]) => ({ current: keys, previous: keys });
    const rest = codes.length > wanted.length;
    if (given ? !rest && !given.includes(OTHERS) : codes.length <= by.limit) return both(given ?? codes);
    // With a threshold, a percentile always has its rows: see `planRequest`. No refusal says how many groups there are.
    if (rest && !shared && terms.some(({ simple }) => simple.kind === 'percentile'))
      throw new DataError('refused', refusal);
    const top = given ? wanted : codes.slice(0, by.limit - 1);
    const kept = new Set(top);
    for (const key of codes) {
      if (kept.has(key)) continue;
      for (const found of groups.values()) {
        add(found[name], OTHERS, found[name].get(key) ?? nothing);
        if (name === 'columns')
          for (const [row, tally] of found.cells.get(key) ?? []) addCell(found, OTHERS, row, tally);
        else for (const column of found.cells.values()) add(column, OTHERS, column.get(key) ?? nothing);
      }
    }
    return both([...top, OTHERS]);
  }
  const rows = arrange(rowAxis);
  const columns = columnAxis && arrange(columnAxis);
  const shown = new Set(rows.current);
  const folded = shown.has(OTHERS) ? [...rowAxis.labels.keys()].filter((key) => !shown.has(key)).length : 0;

  function ratio(tallyIn: (term: string) => Tally): number | null {
    const [value = null, divisor] = terms.map(({ term, simple }) => resultOf(tallyIn(term), simple));
    const result =
      measure.kind !== 'rate' ? value : value === null || !divisor ? null : (value / divisor) * measure.per;
    if (result !== null && !(Math.abs(result) <= Number.MAX_SAFE_INTEGER)) throw unexpected();
    return result;
  }
  // The value of a group, by its rank: periods are compared by rank. Null: there is none.
  type Values = (rank: number) => number | null;
  const valuesOf =
    (series: Series): Values =>
    (rank) => {
      const key = rows[series][rank];
      if (key === undefined) return null;
      const value = ratio((term) => groupsOf(series, term).rows.get(key) ?? nothing);
      // Rows without a known code may be of this very group, under another code: that zero would be read as a real
      // figure. It only depends on two numbers of the page.
      const unlisted = groupsOf(series, 'value').rows.get(groupOf.get(NONE)?.key ?? '')?.n ?? 0;
      return measure.kind === 'count' && value === 0 && unlisted > 0 ? null : value;
    };
  const cellValues =
    (series: Series, column: number): Values =>
    (row) => {
      const [rowKey, columnKey] = [rows[series][row], columns?.[series][column]];
      if (rowKey === undefined || columnKey === undefined) return null;
      const value = ratio((term) => groupsOf(series, term).cells.get(columnKey)?.get(rowKey) ?? nothing);
      return measure.kind === 'sum' ? (value ?? 0) : value;
    };
  const pointsOf = (values: Values, compared: Values) =>
    rows.current.map((key, rank): DataPoint => {
      const { members = [] } = groupOf.get(key) ?? {};
      return {
        key,
        label: labelOf(key, rowAxis.labels.get(key)),
        ...(members.length > 1 ? { members } : {}),
        value: values(rank),
        ...(compare === 'none' ? {} : { previous: compared(rank) }),
      };
    });
  const points = pointsOf(valuesOf('current'), valuesOf('previous')).map((point): DataPoint => {
    // The others are not one group.
    if (!request.spread || point.key === OTHERS) return point;
    // Under a threshold, a group that is not empty has enough rows for its spread: see `withPageThreshold`.
    return { ...point, ...spreadOf(groupsOf('current', 'value').rows.get(point.key) ?? nothing) };
  });
  const totalOf = (series: Series) => ratio((term) => groupsOf(series, term).total);
  function groupingOf<By extends GroupBy | SplitBy>(by: By) {
    if (by.kind !== 'dimension') return by as Exclude<By, { kind: 'dimension' }>;
    const { dimension } = by;
    const name = indicator.dimensions.find(({ id }) => id === dimension)?.name ?? '';
    return { kind: 'dimension' as const, dimension, name };
  }

  const filter = request.filter && wordsOf(request.filter, indicator, domains);
  return {
    indicator: `${indicator.id}@${indicator.version}`,
    // Wherever the figure goes, its name says that it is not of every row.
    ...(filter ? { name: `${indicator.name} (${filter})`, filter } : { name: indicator.name }),
    unit: indicator.unit,
    decimals: indicator.decimals,
    additivity: indicator.additivity,
    direction: indicator.direction,
    // Without a date the period filtered nothing.
    period: indicator.date ? plan.period : null,
    grouping: groupingOf(groupBy),
    compare,
    ...(indicator.date && plan.previous ? { previousPeriod: plan.previous } : {}),
    // Too few rows in one of the cases of the page: nothing says in which one.
    ...(shared === null
      ? {
          ...{ points: [], total: null, totalMasked: true },
          ...(compare === 'none' ? {} : { previousTotal: null }),
        }
      : {
          ...{ points, total: totalOf('current') },
          ...(compare === 'none' ? {} : { previousTotal: totalOf('previous') }),
        }),
    ...(plan.provisional ? { provisional: true as const } : {}),
    // With a threshold, their number and their sum could give a small value away.
    ...(shared === undefined && folded > 0 ? { foldedGroups: folded } : {}),
    ...(splitBy && columnAxis && columns
      ? {
          split: groupingOf(splitBy),
          series: columns.current.map((key, rank) => ({
            key,
            label: labelOf(key, columnAxis.labels.get(key)),
            points: pointsOf(cellValues('current', rank), cellValues('previous', rank)),
          })),
        }
      : {}),
    source: { label: indicator.source.label, updatedAt, queriedAt },
  };
}

function labelOf(key: string, labels: ReadonlyMap<string, number> | undefined): string {
  if (key === OTHERS) return 'Autres';
  const [first] = [...(labels ?? [])].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1));
  return first ? first[0] : key;
}
