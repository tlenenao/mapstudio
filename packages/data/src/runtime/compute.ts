// `core/schema`, not `core`: a Worker holds neither the charts nor the files that they load on demand.
import {
  bucketsOf,
  type DataPoint,
  type DataRequest,
  type DataResult,
  type Indicator,
  type SimpleMeasure,
  type TimeUnit,
} from '@mapstudio/core/schema';
import { DataError, type Plan, type PlannedQuery } from '../planner/plan.ts';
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
};

const NONE = '__none__';
const OTHERS = '__others__';
// The most a DataResult can hold.
const MAX_POINTS = 1000;

const unexpected = () => new DataError('unexpected');

/** The columns that the computation reads in the answer to a query. */
export function columnsOf({ shape, measure, groupFields }: PlannedQuery): string[] {
  const fields = groupFields.map(({ field }) => field);
  if (shape === 'rows') return [...new Set(measure.kind === 'count' ? fields : [...fields, measure.field])];
  const statistics = { count: [], distinct: [], sum: ['c', 's'], mean: ['c', 's'], percentile: ['c', 'p'] };
  const names = ['n', ...statistics[measure.kind]];
  // The layer would answer with one value for two columns.
  if (fields.some((field) => names.includes(field.toLowerCase()))) throw unexpected();
  return [...new Set([...fields, ...names])];
}

function cellOf(row: Table[number], column: string): Cell {
  const cell = Object.hasOwn(row, column) ? row[column] : undefined;
  if (typeof cell === 'string' || cell === null) return cell;
  // Beyond this, a double no longer tells two whole numbers apart: two codes would become one.
  if (typeof cell !== 'number' || !(Math.abs(cell) <= Number.MAX_SAFE_INTEGER)) throw unexpected();
  return cell;
}
// Some databases write their big integers as texts.
function numberOf(row: Table[number], column: string): number | null {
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
  // Percentile given by the layer. Undefined: not given.
  p: number | null | undefined;
  values: number[];
  distinct: Set<Cell>;
};
const emptyTally = (): Tally => ({ n: 0, c: 0, s: 0, p: undefined, values: [], distinct: new Set() });

function tallyOf(row: Table[number], { shape, measure }: PlannedQuery): Tally {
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
    return { ...tally, c: 1, s: value, values: measure.kind === 'percentile' ? [value] : [] };
  }
  const name = measure.kind === 'percentile' ? 'p' : 's';
  const statistic = numberOf(row, name);
  tally.c = countOf(row, 'c');
  // Some layers give 0 for the sum of nothing. Any other contradiction is an answer that cannot be read.
  if (tally.c > tally.n || (tally.c === 0 ? !!statistic : statistic === null)) throw unexpected();
  if (name === 's') tally.s = statistic ?? 0;
  else tally.p = tally.c === 0 ? null : statistic;
  return tally;
}

function merge(into: Tally, tally: Tally): void {
  if (tally.p !== undefined) {
    // Two percentiles cannot be merged, and neither of them is the right one.
    if (into.p !== undefined) throw unexpected();
    into.p = tally.p;
  }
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
/** The counts that the threshold judges: what the value is made of. */
function judged({ n, c, distinct }: Tally, { kind }: SimpleMeasure): number[] {
  // Many rows can hold one value, and few rows few values.
  if (kind === 'distinct') return [n, distinct.size];
  return [kind === 'count' ? n : c];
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
type Groups = {
  tallies: Map<string, Tally>;
  total: Tally;
};

/** Turns the answers to the queries of a plan into a result, masked if the indicator asks for it. */
export function compute({
  indicator,
  request,
  plan,
  tables,
  updatedAt,
  queriedAt,
}: ComputeInput): DataResult {
  const { groupBy, compare } = request;
  const { measure } = indicator;
  const terms =
    measure.kind === 'rate'
      ? ([
          ['numerator', measure.numerator],
          ['denominator', measure.denominator],
        ] as const)
      : ([['value', measure]] as const);
  if (tables.length !== plan.queries.length) throw unexpected();

  const ranges = { current: plan.period, previous: plan.previous };
  const keysOf = (series: Series) => {
    const range = ranges[series];
    if (groupBy.kind !== 'time' || !range) return [];
    const keys = bucketsOf(range, groupBy.unit).map(({ key }) => key);
    if (keys.length > MAX_POINTS) throw new DataError('refused', 'too-many-rows');
    return keys;
  };
  const periods = { current: keysOf('current'), previous: keysOf('previous') };

  const groups = new Map<string, Groups>();
  const groupsOf = (series: Series, term: string) => {
    const name = `${series} ${term}`;
    const found = groups.get(name) ?? { tallies: new Map(), total: emptyTally() };
    groups.set(name, found);
    return found;
  };
  // Rows behind each label of each key: the most frequent label is shown.
  const labels = new Map<string, Map<string, number>>();
  const seen = new Set<string>();

  /** Key of the point that a row belongs to. Null: it only counts in the total. */
  function keyOf(
    row: Table[number],
    { bucket, groupFields, series }: PlannedQuery,
    n: number,
  ): string | null {
    const field = (role: string) => groupFields.find((group) => group.role === role)?.field;
    const day = field('day');
    if (day !== undefined && groupBy.kind === 'time') {
      const range = ranges[series];
      const date = dayOf(cellOf(row, day), plan.layerTimeZone);
      if (!range || date < range.from || date > range.to) throw unexpected();
      return keyOfDay(date, groupBy.unit);
    }
    const dimension = field('dimension');
    if (dimension === undefined) return bucket;
    const code = cellOf(row, dimension);
    if (code === NONE || code === OTHERS) throw unexpected();
    const key = code === null ? NONE : String(code);
    const labelField = field('label');
    const label = labelField === undefined ? null : cellOf(row, labelField);
    const text = code === null ? 'Non renseigné' : String(label ?? code);
    const known = labels.get(key) ?? new Map<string, number>();
    labels.set(key, known.set(text, (known.get(text) ?? 0) + n));
    return key;
  }

  plan.queries.forEach((query, index) => {
    const { series, term, shape, bucket, groupFields } = query;
    const table = tables[index] as Table;
    columnsOf(query);
    if (shape === 'total' && table.length !== 1) throw unexpected();
    const { tallies, total } = groupsOf(series, term);
    for (const row of table) {
      if (shape === 'groups') {
        // A group given twice would be counted twice. Slices of days have no day in common.
        const cells = groupFields.map(({ field }) => cellOf(row, field));
        const id = JSON.stringify([series, term, bucket, cells]);
        if (seen.has(id)) throw unexpected();
        seen.add(id);
      }
      const tally = tallyOf(row, query);
      const key = keyOf(row, query, tally.n);
      if (key !== null) {
        const group = tallies.get(key) ?? emptyTally();
        merge(group, tally);
        tallies.set(key, group);
      }
      // The percentile of a layer only counts for the group it was asked for.
      if (key === null || tally.p === undefined) merge(total, tally);
    }
  });

  const nothing = emptyTally();
  const [rankTerm, ranked] = terms.at(-1) as (typeof terms)[number];
  const { tallies: ranks } = groupsOf('current', rankTerm);
  // The largest first: the largest sums, otherwise the most rows, those of the denominator for a rate.
  const sizeOf = (key: string) => {
    const tally = ranks.get(key) ?? nothing;
    return measure.kind === 'sum' ? (resultOf(tally, ranked) ?? -Infinity) : tally.n;
  };
  const codes = [...labels.keys()].sort((a, b) => {
    const [first, second] = [sizeOf(a), sizeOf(b)];
    return first === second ? (a < b ? -1 : 1) : second - first;
  });

  /** Judges every group of a series, before any of them goes to the others. */
  const threshold = indicator.disclosureThreshold;
  const isSmall = (tally: Tally, simple: SimpleMeasure) =>
    threshold !== null && judged(tally, simple).some((count) => count > 0 && count < threshold);
  function judge(series: Series) {
    const keys = groupBy.kind === 'time' ? periods[series] : codes;
    const parts = terms.map(([term, simple]) => {
      const { tallies, total } = groupsOf(series, term);
      const counts = (groupBy.kind === 'none' ? [total] : keys.map((key) => tallies.get(key) ?? nothing)).map(
        (tally) => judged(tally, simple),
      );
      const hidden = new Set<string>();
      // Different values do not add up: their total can be small when their sum is not.
      let totalHidden = isSmall(total, simple);
      for (const rank of threshold === null ? [] : judged(nothing, simple).keys()) {
        const found = disclose(
          counts.map((some) => some[rank] as number),
          threshold as number,
        );
        for (const index of found.hidden) hidden.add(keys[index] ?? '');
        totalHidden ||= found.total;
      }
      return { simple, tallies, total, totalHidden, hidden };
    });
    return { keys, parts, totalHidden: parts.some(({ totalHidden }) => totalHidden) };
  }
  const current = judge('current');
  const previous = compare === 'none' ? null : judge('previous');
  type Judged = typeof current;

  let keys = current.keys;
  if (groupBy.kind === 'dimension' && codes.length > groupBy.limit) {
    if (current.totalHidden) {
      // Nothing can be shown, not even together: "others" would tell that there are more groups than the limit,
      // and the largest groups that they are the largest.
      keys = codes.toSorted().slice(0, groupBy.limit);
    } else {
      if (terms.some(([, { kind }]) => kind === 'percentile'))
        throw new DataError('refused', 'others-not-computable');
      // A masked point beside the others would tell that each of them is smaller than it: with the total, that
      // gives small counts away. So the groups to hide go to the others, which can then be shown.
      const top = codes
        .filter((key) => !current.parts.some(({ hidden }) => hidden.has(key)))
        .slice(0, groupBy.limit - 1);
      const kept = new Set(top);
      const toOthers = (key: string) => {
        for (const { tallies } of groups.values()) {
          const others = tallies.get(OTHERS) ?? emptyTally();
          merge(others, tallies.get(key) ?? nothing);
          tallies.set(OTHERS, others);
        }
      };
      for (const key of codes) if (!kept.has(key)) toOthers(key);
      // Groups that hold the same few values are still few values together.
      while (
        top.length > 0 &&
        current.parts.some(({ tallies, simple }) => isSmall(tallies.get(OTHERS) ?? nothing, simple))
      ) {
        const last = top.pop() as string;
        kept.delete(last);
        toOthers(last);
      }
      for (const { simple, tallies, hidden, totalHidden } of previous?.parts ?? []) {
        const others = tallies.get(OTHERS) ?? nothing;
        const folded = [...hidden].filter((key) => !kept.has(key)).length;
        // With a part of the hidden groups only, the others would give the rest of them away.
        const partial = folded > 0 && folded < hidden.size;
        if (partial || isSmall(others, simple) || (totalHidden && judged(others, simple).some(Boolean)))
          hidden.add(OTHERS);
      }
      keys = [...top, OTHERS];
    }
  }

  function ratio({ parts }: Judged, tallyIn: (part: Judged['parts'][number]) => Tally): number | null {
    const [value = null, divisor] = parts.map((part) => resultOf(tallyIn(part), part.simple));
    const result =
      measure.kind !== 'rate' ? value : value === null || !divisor ? null : (value / divisor) * measure.per;
    if (result !== null && !(Math.abs(result) <= Number.MAX_SAFE_INTEGER)) throw unexpected();
    return result;
  }
  const totalOf = (series: Judged) => (series.totalHidden ? undefined : ratio(series, ({ total }) => total));
  /** Undefined: masked. */
  function valueIn(series: Judged, key: string): number | null | undefined {
    const tallyIn = ({ tallies }: Judged['parts'][number]) => tallies.get(key) ?? nothing;
    return series.parts.some(({ hidden }) => hidden.has(key)) ? undefined : ratio(series, tallyIn);
  }

  let points = keys.map((key, index): DataPoint => {
    const value = valueIn(current, key);
    // Periods are paired by rank.
    const other = groupBy.kind === 'time' ? previous?.keys[index] : key;
    const before = previous && value !== undefined && other !== undefined ? valueIn(previous, other) : null;
    return {
      key,
      label: labelOf(key, labels.get(key)),
      value: value ?? null,
      // A masked point loses its comparison. A masked comparison is null, as that of a period without counterpart.
      ...(previous ? { previous: before ?? null } : {}),
      ...(value === undefined ? { masked: true as const } : {}),
    };
  });
  if (groupBy.kind === 'dimension') {
    // The rank of a masked point would tell its size.
    const masked = points.filter((point) => point.masked).sort((a, b) => (a.key < b.key ? -1 : 1));
    points = [...points.filter((point) => !point.masked), ...masked];
  }
  const total = totalOf(current);

  return {
    indicator: `${indicator.id}@${indicator.version}`,
    name: indicator.name,
    unit: indicator.unit,
    decimals: indicator.decimals,
    additivity: indicator.additivity,
    direction: indicator.direction,
    // Without a date the period filtered nothing.
    period: indicator.date ? plan.period : null,
    grouping:
      groupBy.kind === 'dimension'
        ? {
            kind: 'dimension',
            dimension: groupBy.dimension,
            name: indicator.dimensions.find(({ id }) => id === groupBy.dimension)?.name ?? '',
          }
        : groupBy,
    compare,
    points,
    total: total ?? null,
    ...(total === undefined ? { totalMasked: true as const } : {}),
    ...(previous ? { previousTotal: totalOf(previous) ?? null } : {}),
    source: { label: indicator.source.label, updatedAt, queriedAt },
  };
}

function labelOf(key: string, labels: ReadonlyMap<string, number> | undefined): string {
  if (key === OTHERS) return 'Autres';
  const [first] = [...(labels ?? [])].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1));
  return first ? first[0] : key;
}
