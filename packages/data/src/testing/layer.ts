/**
 * Answers the planned queries from rows in memory, as Esri documents it. It reads the few forms of `where` that
 * the planner and the invented indicators write, and refuses any other: a filter is never silently ignored.
 */
export type LayerRow = Record<string, string | number | null> & { [SHAPE]?: Geometry };
/** Beside the fields of a row, which only hold what a query can filter. */
export const SHAPE = Symbol('shape');
export type Geometry = Readonly<Record<string, unknown>>;
type Statistic = {
  statisticType: string;
  onStatisticField: string;
  outStatisticFieldName: string;
  statisticParameters?: { value: number };
};
export type LayerOptions = {
  objectIdField?: string;
  maxRecordCount: number;
  // Of the dates written in `where`. The rows hold moments in milliseconds.
  timeZone?: string;
};

const DATE = "(TIMESTAMP|DATE) '([^']+)'";
const DURING = new RegExp(`^(\\w+) >= ${DATE} AND \\1 < ${DATE}$`);
const EQUAL = /^(\w+) = (?:'((?:[^']|'')*)'|(-?\d+))$/;

function conditionOf(text: string, zone: string): (row: LayerRow) => boolean {
  if (text === '1=1') return () => true;
  const during = DURING.exec(text);
  if (during) {
    const [, field = '', kind, from = '', , to = ''] = during;
    const read = (value: string) =>
      kind === 'DATE'
        ? value
        : Temporal.PlainDateTime.from(value.replace(' ', 'T')).toZonedDateTime(zone).epochMilliseconds;
    const [low, high] = [read(from), read(to)];
    return (row) => row[field] != null && (row[field] as string) >= low && (row[field] as string) < high;
  }
  const empty = /^(\w+) IS (NOT )?NULL$/.exec(text);
  if (empty) {
    const [, field = '', not] = empty;
    return (row) => (row[field] == null) === !not;
  }
  const equal = EQUAL.exec(text);
  const either = text.split(' OR ');
  // Several codes of one field. A code that holds this word is one text.
  if (!equal && either.length > 1 && either.every((one) => EQUAL.test(one))) {
    const tests = either.map((one) => conditionOf(one, zone));
    return (row) => tests.some((test) => test(row));
  }
  if (!equal) throw new Error(`The synthetic layer does not read this condition: ${text}`);
  const [, field = '', quoted, number] = equal;
  const expected = quoted === undefined ? Number(number) : quoted.replaceAll("''", "'");
  return (row) => row[field] === expected;
}

/** The conditions that a `where` joins, each one in its own parentheses, which may hold others. */
function partsOf(where: string): string[] {
  const parts: string[] = [];
  let [depth, start, end, isQuoted] = [0, 0, 0, false];
  for (let i = 0; i < where.length; i++) {
    if (where[i] === "'") isQuoted = !isQuoted;
    if (isQuoted) continue;
    if (where[i] === '(' && depth++ === 0) {
      start = i + 1;
      if (where.slice(end, i) !== (end === 0 ? '' : ' AND ')) return [where];
    }
    if (where[i] === ')' && --depth === 0) {
      parts.push(...partsOf(where.slice(start, i)));
      end = i + 1;
    }
  }
  return end === where.length ? parts : [where];
}

/** Interpolated, like PERCENTILE_CONT. */
export function percentileOf(values: readonly number[], p: number): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  const position = p * (sorted.length - 1);
  const low = sorted[Math.floor(position)];
  const high = sorted[Math.ceil(position)];
  return low === undefined || high === undefined
    ? null
    : low + (high - low) * (position - Math.floor(position));
}

function statistic({ statisticType, onStatisticField, statisticParameters }: Statistic, rows: LayerRow[]) {
  const values = rows.flatMap((row) => row[onStatisticField] ?? []);
  if (statisticType === 'count') return values.length;
  if (values.length === 0) return null;
  const numbers = values as number[];
  if (statisticType === 'sum') return numbers.reduce((total, value) => total + value, 0);
  if (statisticType === 'max') return values.reduce((a, b) => (compare(a, b) > 0 ? a : b));
  if (statisticType === 'PERCENTILE_CONT') return percentileOf(numbers, statisticParameters?.value ?? 0);
  throw new Error(`The synthetic layer does not compute this statistic: ${statisticType}`);
}

const compare = (a: string | number | null, b: string | number | null) =>
  a === b ? 0 : a === null ? 1 : b === null || a < b ? -1 : 1;

/** Of the corners found. Over nothing, ArcGIS writes a text. */
function extentOf(rows: readonly LayerRow[]) {
  const points = rows.flatMap((row) => ((row[SHAPE]?.rings ?? []) as number[][][]).flat());
  const side = (axis: 0 | 1, pick: (...values: number[]) => number) => {
    const values = points.flatMap((point) => point[axis] ?? []).filter(Number.isFinite);
    return values.length > 0 ? pick(...values) : 'NaN';
  };
  return {
    ...{ xmin: side(0, Math.min), ymin: side(1, Math.min) },
    ...{ xmax: side(0, Math.max), ymax: side(1, Math.max) },
  };
}

type Answer =
  | { count: number; extent?: ReturnType<typeof extentOf> }
  | { features: { attributes: LayerRow; geometry?: Geometry }[]; exceededTransferLimit?: true };
/** The body of the answer to a query, without the description of the fields. */
export function answerQuery(
  rows: readonly LayerRow[],
  params: Readonly<Record<string, string>>,
  { objectIdField = 'OBJECTID', maxRecordCount, timeZone = 'UTC' }: LayerOptions,
): Answer {
  const { where = '', outStatistics, groupByFieldsForStatistics, orderByFields, outFields } = params;
  const tests = partsOf(where).map((condition) => conditionOf(condition, timeZone));
  const found = rows.filter((row) => tests.every((test) => test(row)));
  if (params.returnCountOnly === 'true')
    return { count: found.length, ...(params.returnExtentOnly === 'true' && { extent: extentOf(found) }) };

  let table: LayerRow[] = found;
  if (outStatistics) {
    const statistics: Statistic[] = JSON.parse(outStatistics);
    const fields = groupByFieldsForStatistics?.split(',') ?? [];
    const groups = Map.groupBy(found, (row) => JSON.stringify(fields.map((field) => row[field])));
    // Without groups there is one row, even over nothing.
    table = (fields.length > 0 ? [...groups.values()] : [found]).map((group) =>
      Object.fromEntries([
        ...fields.map((field) => [field, group[0]?.[field] ?? null]),
        ...statistics.map((s) => [s.outStatisticFieldName, statistic(s, group)]),
      ]),
    );
  }
  for (const order of (orderByFields ?? '').split(',').filter(Boolean).reverse()) {
    const [field = '', direction] = order.split(' ');
    const sign = direction === 'DESC' ? -1 : 1;
    table = table.toSorted((a, b) => sign * compare(a[field] ?? null, b[field] ?? null));
  }
  const start = Number(params.resultOffset ?? 0);
  const page = table.slice(start, start + maxRecordCount);
  const columns = outStatistics ? null : (outFields ?? objectIdField).split(',');
  return {
    features: page.map((row) => ({
      attributes: columns ? Object.fromEntries(columns.map((field) => [field, row[field] ?? null])) : row,
      ...(params.returnGeometry === 'true' && row[SHAPE] && { geometry: row[SHAPE] }),
    })),
    ...(start + maxRecordCount < table.length ? { exceededTransferLimit: true as const } : {}),
  };
}
