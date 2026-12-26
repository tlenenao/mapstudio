import {
  bucketsOf,
  type DataRequest,
  type DayRange,
  type Entity,
  type GroupBy,
  type Indicator,
  type Measure,
  type Period,
  previousRange,
  resolvePeriod,
  type SimpleMeasure,
  type SplitBy,
  startIn,
} from '@mapstudio/core/schema';
import { isNumber, isText, type LayerCapabilities, quoted } from './capabilities.ts';
import type * as filters from './filter.ts';

export const MAX_QUERIES = 60;
export const MAX_ROWS = 100_000;
/** Never the least nor the greatest value, which is that of a single row. */
export const SPREAD = { p05: 0.05, p25: 0.25, p50: 0.5, p75: 0.75, p95: 0.95 };
// The most a DataResult can hold.
const MAX_SERIES = 12;

// `today` and the days of the period are those of `timeZone`, the configured time zone.
export type DataScope = { period: Period; entity: Entity | null; today: string; timeZone: string };
export type RefusalReason =
  | 'unknown-field'
  | 'unknown-dimension'
  | 'unknown-zoning'
  | 'unknown-entity'
  | 'no-date-field'
  | 'period-not-started'
  | 'unknown-time-zone'
  | 'no-pagination'
  | 'too-many-queries'
  | 'too-many-rows'
  // Of the list of entities, not of the figures.
  | 'too-many-entities'
  // The contours of a zoning: too many, or too heavy.
  | 'too-detailed'
  | 'entities-denied'
  | 'others-not-computable'
  | 'split-not-computable'
  | 'spread-not-computable'
  | 'not-normalisable'
  // One of the indicators of a block does not have the dimension of its filter.
  | 'filter-not-computable'
  // A value that its field cannot have.
  | 'filter-wrong-value'
  | 'filter-too-long'
  // A page asks more of a layer with a threshold than what `disclosure/page.ts` allows.
  | 'protected-period'
  | 'protected-entity'
  | 'protected-split'
  | 'protected-reference'
  | 'protected-grouping'
  | 'protected-list'
  | 'protected-measure'
  | 'protected-conditions'
  | 'protected-compare'
  | 'protected-fields'
  | 'protected-mixed'
  | 'protected-request';

export type Term = 'value' | 'numerator' | 'denominator';
export type PlannedQuery = {
  series: 'current' | 'previous';
  term: Term;
  measure: SimpleMeasure;
  // Key of the only period asked for, otherwise null.
  bucket: string | null;
  // groups: one row for each value of `groupFields`. total: one row. rows: rows to compute in a Worker.
  shape: 'groups' | 'total' | 'rows';
  // dimension: value of the dimension. day: days, grouped into periods later. distinct: counted value.
  // split: value of the dimension of `splitBy`. One field may have two roles; the query then asks for it once.
  groupFields: {
    field: string;
    role: 'dimension' | 'label' | 'split' | 'split-label' | 'day' | 'distinct';
  }[];
  // The percentiles of SPREAD are asked too.
  spread?: true;
  // Names of the statistics: `n` rows, `s` sum of the field, `p` percentile of the field, `c` values of the
  // field that are not null, `least`, `most` and `vari` (variance) of the field, and those of SPREAD.
  params: Readonly<Record<string, string>>;
};
export type Plan =
  // layerTimeZone: also needed to read the dates of the answers, always given in UTC.
  | {
      kind: 'queries';
      period: DayRange;
      previous: DayRange | null;
      // The period asked is not over.
      provisional?: true;
      layerTimeZone: string;
      queries: readonly PlannedQuery[];
      /** The filter of these rows, in words. */
      filter?: string;
    }
  // `about`: the name of what is refused.
  | { kind: 'refused'; reason: RefusalReason; about?: string };

type GroupField = PlannedQuery['groupFields'][number];
// What one query covers.
type Part = { bucket: string | null; range: DayRange; groupFields: GroupField[] };

const refuse = (reason: RefusalReason): Plan => ({ kind: 'refused', reason });
const addDays = (day: string, days: number) => Temporal.PlainDate.from(day).add({ days }).toString();
const list = (fields: string[]) => [...new Set(fields)].join(',');

function termsOf(measure: Measure): { term: Term; measure: SimpleMeasure }[] {
  if (measure.kind !== 'rate') return [{ term: 'value', measure }];
  return [
    { term: 'numerator', measure: measure.numerator },
    { term: 'denominator', measure: measure.denominator },
  ];
}
const measured = (measure: SimpleMeasure) => (measure.kind === 'count' ? [] : [measure.field]);

/** The rows that a measure counts, as it is written in a query. */
export const conditionOf = ({ where }: Pick<Indicator, 'where'>, measure: SimpleMeasure): string =>
  [where, measure.where, measure.kind === 'count' ? '' : `${measure.field} IS NOT NULL`]
    .filter(Boolean)
    .map((one) => `(${one})`)
    .join(' AND ');

/**
 * The code comes from a definition: it is not trusted. Null: it cannot be a value of the field. Codes are compared
 * as texts, so "01" is not the number 1.
 */
export function entityCondition(field: string, type: string | undefined, code: string): string | null {
  if (isText(type)) return `${field} = ${quoted(code)}`;
  if (isNumber(type) && /^(0|-?[1-9]\d*)$/.test(code)) return `${field} = ${code}`;
  return null;
}

function statisticsOf(measure: SimpleMeasure, objectIdField: string, spread: boolean): string {
  const count = (field: string, name: string) => ({
    statisticType: 'count',
    onStatisticField: field,
    outStatisticFieldName: name,
  });
  const statistics: object[] = [count(objectIdField, 'n')];
  const percentile = (field: string, value: number, name: string) => ({
    statisticType: 'PERCENTILE_CONT',
    statisticParameters: { value },
    onStatisticField: field,
    outStatisticFieldName: name,
  });
  const plain = (field: string, statisticType: string, outStatisticFieldName: string) =>
    statistics.push({ statisticType, onStatisticField: field, outStatisticFieldName });
  if (measure.kind === 'sum' || measure.kind === 'mean' || measure.kind === 'stddev') {
    plain(measure.field, 'sum', 's');
    // Unlike a standard deviation, it can be merged with that of another group.
    if (measure.kind === 'stddev') plain(measure.field, 'var', 'vari');
    statistics.push(count(measure.field, 'c'));
  } else if (measure.kind === 'min' || measure.kind === 'max') {
    plain(measure.field, measure.kind, measure.kind === 'min' ? 'least' : 'most');
    statistics.push(count(measure.field, 'c'));
  } else if (measure.kind === 'percentile') {
    statistics.push(percentile(measure.field, measure.percentile, 'p'));
    statistics.push(count(measure.field, 'c'));
  }
  if (spread && measure.kind !== 'count')
    statistics.push(...Object.entries(SPREAD).map(([name, value]) => percentile(measure.field, value, name)));
  return JSON.stringify(statistics);
}

/** Ranges of at most `size` days. One more than the allowed queries is enough to refuse. */
function slicesOf(range: DayRange, size: number): DayRange[] {
  const slices: DayRange[] = [];
  let from = range.from;
  while (from <= range.to && slices.length <= MAX_QUERIES) {
    const left = Temporal.PlainDate.from(from).until(range.to).days;
    const to = left < size ? range.to : addDays(from, size - 1);
    slices.push({ from, to });
    from = addDays(to, 1);
  }
  return slices;
}

/** The range to compare with, for a period under way: it stops where `period` stands today. */
function previousToDate(
  period: DayRange,
  compare: 'previous-period' | 'previous-year',
  today: string,
): DayRange {
  // The same days, one year before.
  if (compare === 'previous-year') return previousRange({ from: period.from, to: today }, compare);
  const { from } = previousRange(period, compare);
  const start = Temporal.PlainDate.from(period.from);
  const tomorrow = addDays(today, 1);
  const wholeMonths = start.day === 1 && addDays(period.to, 1).endsWith('-01');
  // Shifted by a number of days: as many days on both sides.
  if (!wholeMonths) return { from, to: addDays(from, start.until(tomorrow).days - 1) };
  // Shifted by months: as many months, then the same day of the next one, or its last day if it is shorter.
  const { months, days } = start.until(tomorrow, { largestUnit: 'months' });
  const reached = Temporal.PlainDate.from(from).add({ months });
  return { from, to: days === 0 ? addDays(reached.toString(), -1) : reached.with({ day: days }).toString() };
}

/** The entity that a request is about. In a request, null means none, and nothing means that of the page. */
export const entityOf = (request: DataRequest, scope: DataScope): Entity | null =>
  request.entity === undefined ? scope.entity : request.entity;

/** The days that a request reads. `notStarted`: none of them has come. */
export function rangesOf({ date, disclosureThreshold }: Indicator, request: DataRequest, scope: DataScope) {
  const asked = resolvePeriod(request.period ?? scope.period, scope.today);
  // Nothing goes beyond today, so that a total and a curve of one page always agree. With a threshold, not even to
  // today: the same page, read twice in a day, would give the rows of the hours between.
  const last = disclosureThreshold === null ? scope.today : addDays(scope.today, -1);
  const underWay = date !== null && asked.to > last;
  const compared = (kind: 'previous-period' | 'previous-year') =>
    underWay ? previousToDate(asked, kind, last) : previousRange(asked, kind);
  return {
    period: underWay ? { from: asked.from, to: last } : asked,
    previous: request.compare === 'none' ? null : compared(request.compare),
    underWay,
    notStarted: date !== null && asked.from > last,
  };
}

/** `filter.ts`, which is only loaded for a request with a filter. */
export type FilterWriter = Pick<typeof filters, 'whereOf' | 'wordsOf'>;
/** Plans the queries that give an indicator, without sending any. */
export function planRequest(
  indicator: Indicator,
  request: DataRequest,
  layer: LayerCapabilities,
  scope: DataScope,
  writer: FilterWriter | null = null,
): Plan {
  const { groupBy, splitBy, compare, filter } = request;
  const { date } = indicator;
  const terms = termsOf(indicator.measure);
  if (indicator.disclosureThreshold !== null) {
    // Whoever asks: what it leaves out is found by subtraction, and an end is the value of a single row.
    if (filter) return refuse('protected-request');
    if (terms.some(({ measure }) => ['min', 'max', 'stddev'].includes(measure.kind)))
      return refuse('protected-measure');
  }
  // Never without it: the figure would be that of every row.
  if (filter && !writer) return refuse('filter-not-computable');
  const filtered = (filter && writer?.whereOf(filter, indicator, layer.fields)) || '';
  if (typeof filtered !== 'string') return { kind: 'refused', ...filtered };
  const entity = entityOf(request, scope);

  const dimensionOf = (by: GroupBy | SplitBy | null) =>
    by?.kind === 'dimension' ? indicator.dimensions.find(({ id }) => id === by.dimension) : null;
  const [dimension, split] = [dimensionOf(groupBy), dimensionOf(splitBy)];
  if (dimension === undefined || split === undefined) return refuse('unknown-dimension');
  if (splitBy && (groupBy.kind === 'none' || (groupBy.kind === 'time' && splitBy.kind === 'time')))
    return refuse('split-not-computable');
  if (dimension && dimension.field === split?.field) return refuse('split-not-computable');
  const fieldOf = (one: Entity | null) =>
    one && Object.hasOwn(indicator.entityFields, one.level) ? indicator.entityFields[one.level] : undefined;
  const entityField = fieldOf(entity);
  if (entity && entityField === undefined) return refuse('unknown-zoning');
  // Without a date, both series of a comparison would be the same: "stable" would be false.
  if (!date && (groupBy.kind === 'time' || splitBy?.kind === 'time' || compare !== 'none'))
    return refuse('no-date-field');

  if (
    request.spread &&
    (splitBy || groupBy.kind === 'none' || ['count', 'distinct', 'rate'].includes(indicator.measure.kind))
  )
    return refuse('spread-not-computable');

  const used = [
    ...terms.flatMap(({ measure }) => measured(measure)),
    ...[date?.field, entityField, ...[dimension, split].flatMap((by) => [by?.field, by?.labelField])].filter(
      (field) => field !== undefined,
    ),
  ];
  if (!used.every((field) => layer.fields.has(field))) return refuse('unknown-field');

  const ofEntity =
    entity && entityField !== undefined
      ? entityCondition(entityField, layer.fields.get(entityField), entity.code)
      : '';
  if (ofEntity === null) return refuse('unknown-zoning');

  const dateType = date ? layer.fields.get(date.field) : undefined;
  // A field of days has no time zone, whatever the precision declared by the indicator.
  const daysOnly = dateType === 'esriFieldTypeDateOnly';
  if (date && !daysOnly && dateType !== 'esriFieldTypeDate') return refuse('no-date-field');
  const zone = date && !daysOnly ? layer.timeZones.get(date.field) : 'UTC';
  if (!zone) return refuse('unknown-time-zone');
  // Esri asks not to convert dates whose time zone is unknown.
  const converted = date?.precision === 'instant' && !daysOnly && zone !== 'unknown';

  // An hour repeated when summer time ends is ambiguous in the time zone of the layer. It only matters if
  // midnight of the configured zone falls in it; `where` has no way to say which of the two hours is meant.
  const bound = (day: string) => {
    if (daysOnly) return `DATE '${day}'`;
    return `TIMESTAMP '${converted ? startIn(day, scope.timeZone, zone) : `${day} 00:00:00`}'`;
  };
  const during = ({ from, to }: DayRange) =>
    date ? `${date.field} >= ${bound(from)} AND ${date.field} < ${bound(addDays(to, 1))}` : '';
  const rowsIn = (measure: SimpleMeasure, range: DayRange) =>
    [indicator.where, measure.where, filtered, ofEntity, during(range)]
      .filter(Boolean)
      .map((condition) => `(${condition})`)
      .join(' AND ') || '1=1';

  // With a threshold, groups are put together: the percentiles of a layer cannot be.
  const isWhole = layer.percentiles && (indicator.disclosureThreshold === null || groupBy.kind === 'none');
  const needsRows = (measure: SimpleMeasure, spread: boolean) =>
    !layer.statistics || ((spread || measure.kind === 'percentile') && !isWhole);

  /** `crossed`: by both groupings at once. */
  function partsBy(crossed: boolean, measure: SimpleMeasure, range: DayRange, spread: boolean): Part[] {
    const time = [groupBy, crossed ? splitBy : null].find((by) => by?.kind === 'time');
    const second = crossed ? split : null;
    const fields = [
      { field: dimension?.field, role: 'dimension' },
      { field: dimension?.labelField, role: 'label' },
      { field: second?.field, role: 'split' },
      { field: second?.labelField, role: 'split-label' },
    ].filter((group): group is GroupField => group.field !== undefined);
    const distinct: GroupField[] =
      measure.kind === 'distinct' ? [{ field: measure.field, role: 'distinct' }] : [];
    const whole: Part = { bucket: null, range, groupFields: [...fields, ...distinct] };
    if (time?.kind !== 'time' || !date) return [whole];
    // Neither a percentile nor a distinct count can be added up.
    const additive = measure.kind !== 'percentile' && measure.kind !== 'distinct' && !spread;
    if (additive && !needsRows(measure, spread) && (daysOnly || date.precision === 'day')) {
      // One row for each day at most: without another field, a slice always fits in one page.
      const groupFields: GroupField[] = [{ field: date.field, role: 'day' }, ...fields];
      return slicesOf(range, layer.maxRecordCount).map(
        (slice): Part => ({
          ...whole,
          range: slice,
          groupFields,
        }),
      );
    }
    const buckets = bucketsOf(range, time.unit).slice(0, MAX_QUERIES + 1);
    return buckets.map(({ key, from, to }): Part => ({ ...whole, bucket: key, range: { from, to } }));
  }
  function partsOf(measure: SimpleMeasure, range: DayRange, spread: boolean): Part[] {
    const parts = partsBy(true, measure, range, spread);
    // The percentiles of a layer cannot be merged: those of the groups and of the whole are asked for too.
    if (groupBy.kind === 'none' || measure.kind !== 'percentile' || needsRows(measure, spread)) return parts;
    if (splitBy) parts.push(...partsBy(false, measure, range, spread));
    return [...parts, { bucket: null, range, groupFields: [] }];
  }

  const common = {
    returnGeometry: 'false',
    // Without it, a feature service whose time zone is unknown refuses every query.
    ...(/\/FeatureServer\//i.test(indicator.source.layerUrl) &&
    [...layer.timeZones.values()].includes('unknown')
      ? { timeReferenceUnknownClient: 'true' }
      : {}),
  };
  const sortedBy = (order: string) => (layer.orderBy ? { orderByFields: order } : {});

  function paramsOf(
    measure: SimpleMeasure,
    { range, groupFields }: Part,
    spread: boolean,
  ): PlannedQuery['params'] {
    const params = { ...common, where: rowsIn(measure, range) };
    const fields = groupFields.map(({ field }) => field);
    if (needsRows(measure, spread)) {
      const outFields = list([layer.objectIdField, ...fields, ...measured(measure)]);
      return { ...params, outFields, ...sortedBy(layer.objectIdField) };
    }
    const statistics = { ...params, outStatistics: statisticsOf(measure, layer.objectIdField, spread) };
    if (fields.length === 0) return statistics;
    const keys = list(fields);
    // Every group field, or groups that tie could be repeated or lost between two pages.
    const byCount = layer.orderByStatistics && groupFields[0]?.role !== 'day';
    return {
      ...statistics,
      groupByFieldsForStatistics: keys,
      ...sortedBy(byCount ? `n DESC,${keys}` : keys),
    };
  }

  const { period, previous, underWay, notStarted } = rangesOf(indicator, request, scope);
  if (notStarted) return refuse('period-not-started');
  if (splitBy?.kind === 'time' && bucketsOf(period, splitBy.unit).length > MAX_SERIES)
    return refuse('split-not-computable');
  const planned = (series: PlannedQuery['series'], range: DayRange) =>
    terms.flatMap(({ term, measure }) => {
      const spread = request.spread && series === 'current';
      return partsOf(measure, range, spread).map((part): PlannedQuery => {
        const { bucket, groupFields } = part;
        const shape = needsRows(measure, spread) ? 'rows' : groupFields.length > 0 ? 'groups' : 'total';
        const params = paramsOf(measure, part, spread);
        const query = { series, term, measure, bucket, shape, groupFields, params } as const;
        return spread ? { ...query, spread } : query;
      });
    });
  const queries = [...planned('current', period), ...(previous ? planned('previous', previous) : [])];
  if (queries.length > MAX_QUERIES) return refuse('too-many-queries');
  return {
    kind: 'queries',
    period,
    previous,
    ...(underWay ? { provisional: true } : {}),
    layerTimeZone: zone === 'unknown' ? 'UTC' : zone,
    queries,
    ...(filter && writer && { filter: writer.wordsOf(filter, indicator, layer.domains) }),
  };
}

export class DataError extends Error {
  override name = 'DataError';
  // `changed`: the layer was edited during the reading, twice in a row.
  code:
    | 'aborted'
    | 'unreachable'
    | 'timeout'
    | 'token'
    | 'denied'
    // By a server that gets no token.
    | 'sign-in-needed'
    | 'query'
    | 'unexpected'
    | 'changed'
    | 'refused';
  reason: RefusalReason | null;
  /** The name of what is refused. */
  about: string | null;
  constructor(code: DataError['code'], reason: RefusalReason | null = null, about: string | null = null) {
    super(reason ? `${code}: ${reason}` : code);
    this.code = code;
    this.reason = reason;
    this.about = about;
  }
}
