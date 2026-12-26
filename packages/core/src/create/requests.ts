import type { Question } from '../charts/index.ts';
import { ofFewRows, thresholdsOf, withPageThreshold } from '../disclosure/threshold.ts';
import {
  type ChartKind,
  type DataRequest,
  type Definition,
  type GroupBy,
  type Indicator,
  type Measure,
  neutralRequest,
  type Period,
  type SplitBy,
  type TimeUnit,
} from '../schema/index.ts';
import type { Catalogue, Choice } from './variants.ts';

const MONTHS = { day: 0, month: 1, quarter: 3, year: 12 };
/** Whole months. */
export function monthsOf(period: Period): number {
  switch (period.kind) {
    case 'last-complete':
      return MONTHS[period.unit];
    case 'last-months':
      return period.count;
    case 'year':
      return 12;
    case 'between': {
      const end = Temporal.PlainDate.from(period.to).add({ days: 1 });
      return Temporal.PlainDate.from(period.from).until(end, { largestUnit: 'months' }).months;
    }
  }
}

/** The indicators of a subject that have data for this entity and this period, with what can group or compare them. */
export function usableOf(
  { subject, entity, period }: Omit<Choice, 'format'>,
  { indicators, zonings, thresholds }: Pick<Catalogue, 'indicators' | 'zonings' | 'thresholds'>,
): Indicator[] {
  const above = new Set<string>();
  const parentOf = (level: string) => zonings.find(({ id }) => id === level)?.parent?.zoning;
  let level = entity ? parentOf(entity.level) : undefined;
  while (level !== undefined && !above.has(level)) {
    above.add(level);
    level = parentOf(level);
  }
  const known = [...thresholds, ...thresholdsOf(indicators)];
  const raised = withPageThreshold(
    indicators.map((indicator) => ({ indicator, spread: false })),
    thresholds,
  );
  return raised
    .filter(
      (indicator) =>
        indicator.subject === subject &&
        !ofFewRows(indicator, null, known) &&
        (!entity || Object.hasOwn(indicator.entityFields, entity.level)) &&
        (!indicator.date || monthsOf(period) >= MONTHS[indicator.date.finest]),
    )
    .map((indicator) => ({
      ...indicator,
      // The entity is in a single group of the levels above.
      dimensions: indicator.dimensions.filter(({ zoning }) => zoning === null || !above.has(zoning)),
      // Compared to itself, an entity says nothing; without an entity, neither does the level of one.
      references: indicator.references.filter((one) => one.level === null || above.has(one.level)),
    }));
}

export const unitOf = ({ finest }: NonNullable<Indicator['date']>): TimeUnit =>
  finest === 'day' ? 'month' : finest;

/**
 * The default request of a form, or of a question. Null: this indicator cannot answer it. A form that needs a second
 * indicator (`with`) says so itself, once it has the data.
 */
export function requestFor(
  question: Question,
  kind: ChartKind | null,
  indicator: Indicator,
): DataRequest | null {
  const { id, version, date, dimensions, measure, additivity } = indicator;
  const plain = dimensions.find(({ zoning }) => zoning === null) ?? dimensions[0];
  const place = dimensions.find(({ zoning }) => zoning !== null);
  const second = dimensions.find(({ field }) => field !== plain?.field);
  const compare = date ? 'previous-year' : 'none';
  const reference = indicator.references[0]?.id ?? null;
  const time = date && { kind: 'time' as const, unit: unitOf(date) };
  const by = (dimension: typeof plain, limit: number) =>
    dimension ? { kind: 'dimension' as const, dimension: dimension.id, limit } : null;
  const ask = (groupBy: GroupBy | null, more: Partial<DataRequest> = {}): DataRequest | null =>
    groupBy && {
      ...{ indicator: `${id}@${version}`, groupBy, compare: 'none', ...neutralRequest() },
      ...more,
    };
  const split = (groupBy: GroupBy | null, splitBy: SplitBy | null) => splitBy && ask(groupBy, { splitBy });
  const compared = () => (date ? ask(by(place ?? plain, 10), { compare }) : null);

  switch (kind) {
    case 'grouped-bar':
    case 'dumbbell':
    case 'slope':
      return compared();
    case 'reference-bar':
      return reference === null ? null : ask(by(place ?? plain, 10), { reference });
    case 'bullet':
      return ask({ kind: 'none' }, { reference });
    case 'stacked-area':
      return split(time, by(plain, 5));
    case 'pyramid':
      return split(by(plain, 20), by(second, 2));
    case 'heatmap':
      return split(by(plain, 12), by(second, 12) ?? time);
    case 'scatter':
    case 'bubble':
      return ask(by(place ?? plain, 50));
    case 'box-plot':
      return ['sum', 'mean', 'percentile'].includes(measure.kind)
        ? ask(by(plain, 10), { spread: true })
        : null;
    case 'histogram':
      return ask(time ?? by(plain, 20));
    case 'line':
    case 'area':
    case 'timeline':
      return ask(time);
    case 'donut':
    case 'waffle':
    case 'pictograms':
      return ask(by(plain, 5));
    case 'stacked-bar-100':
      return ask(by(plain, 8));
    case 'bar':
    case 'lollipop':
    case 'ranking':
      return ask(by(place ?? plain, 10));
    case 'schematic-map':
    case 'locator-map':
      return ask(by(place, 50));
    case null:
  }
  const as = (form: ChartKind) => requestFor(question, form, indicator);
  switch (question) {
    case 'how-much':
      return ask({ kind: 'none' }, { compare });
    case 'over-time':
      return as('line');
    case 'who-leads':
      return as('bar');
    case 'what-share':
      return additivity === 'sum' ? as('stacked-bar-100') : null;
    case 'how-spread':
      return as('box-plot') ?? as('histogram');
    case 'related':
      return as('heatmap');
    case 'where':
      return as('schematic-map');
    case 'against':
      // Beside the sum of a whole, that of its parts is always small.
      return additivity === 'sum' ? (compared() ?? as('reference-bar')) : (as('reference-bar') ?? compared());
  }
}

// The most that a result holds.
const MAX_SERIES = 12;
// Of the months, enough to compare two seasons; of the years, enough to see a trend.
const CURVE = { months: 12, years: 5 };
/** The period of a curve when that of the page holds a single point. Null: no period can say it. */
export function periodOf(unit: TimeUnit, period: Period): { period?: Period } | null {
  // Its first or its last point, if cut, would look like a fall.
  if (period.kind === 'last-months' && unit !== 'month') return null;
  if (period.kind === 'between' && !isAligned(unit, period)) return null;
  if (monthsOf(period) >= 2 * MONTHS[unit]) return {};
  if (period.kind === 'year') {
    const from = Math.max(1900, period.year - CURVE.years + 1);
    return { period: { kind: 'between', from: `${from}-01-01`, to: `${period.year}-12-31` } };
  }
  if (unit !== 'month' || period.kind === 'between') return null;
  return { period: { kind: 'last-months', count: CURVE.months } };
}
// From the first day of a unit to the last day of one.
function isAligned(unit: TimeUnit, { from, to }: { from: string; to: string }): boolean {
  const next = Temporal.PlainDate.from(to).add({ days: 1 });
  return [Temporal.PlainDate.from(from), next].every(
    ({ day, month }) => day === 1 && (month - 1) % MONTHS[unit] === 0,
  );
}
/** The entity of the page is shown among the others of its level. */
export const isAmongPeers = (
  { groupBy }: DataRequest,
  { dimensions }: { dimensions: readonly Pick<Indicator['dimensions'][number], 'id' | 'zoning'>[] },
  entity: Choice['entity'],
): boolean =>
  groupBy.kind === 'dimension' &&
  entity !== null &&
  dimensions.some(({ id, zoning }) => id === groupBy.dimension && zoning === entity.level);

const termsOf = (measure: Measure) =>
  measure.kind === 'rate' ? [measure.numerator, measure.denominator] : [measure];
/** What the blocks of a page ask, together, of a layer with a threshold. */
export type Frame = { groups: string | null; fields: string; conditions: ReadonlySet<string> };
const MAX_CONDITIONS = 2;
/**
 * The frame once this request is in it. Null: the page would ask too much. Two groupings, or a third condition,
 * could give by subtraction what the threshold hides.
 */
export function framed(
  frame: Frame | undefined,
  { groupBy }: DataRequest,
  { date, dimensions, entityFields, measure, where }: Indicator,
  entity: Choice['entity'],
): Frame | null {
  const by = groupBy.kind === 'dimension' && dimensions.find(({ id }) => id === groupBy.dimension);
  const groups = by
    ? JSON.stringify([by.field, by.zoning, by.values])
    : groupBy.kind === 'time'
      ? groupBy.unit
      : null;
  const fields = JSON.stringify([date?.field, date?.precision, entity && entityFields[entity.level]]);
  const conditions = new Set(frame?.conditions);
  for (const term of termsOf(measure)) {
    const parts = [where, term.where, term.kind === 'count' ? '' : term.field];
    if (parts.some(Boolean)) conditions.add(JSON.stringify(parts));
  }
  if (conditions.size > MAX_CONDITIONS || (frame && frame.fields !== fields)) return null;
  if (groups && frame?.groups && groups !== frame.groups) return null;
  return { groups: groups ?? frame?.groups ?? null, fields, conditions };
}

// The year before would share days with this period.
const isOverYear = (period: Period): boolean =>
  period.kind === 'between'
    ? Temporal.PlainDate.compare(Temporal.PlainDate.from(period.from).add({ years: 1 }), period.to) <= 0
    : monthsOf(period) > 12;

/**
 * The request of a question on a page: what differs from its parameters is written in it. With a threshold, nothing
 * differs: the period and the entity of the page, by a list that everyone knows, no reference, and no
 * comparison that would count a day twice.
 */
export function askFor(
  question: Question,
  asked: Indicator,
  { period, entity }: Pick<Choice, 'period' | 'entity'>,
): DataRequest | null {
  const isProtected = asked.disclosureThreshold !== null;
  if (isProtected && termsOf(asked.measure).some(({ kind }) => kind === 'distinct')) return null;
  // Its groups are those of a zoning, or of the list of the catalogue.
  const isListed = ({ zoning, values }: Indicator['dimensions'][number]) =>
    (zoning !== null || values !== undefined) && zoning !== entity?.level;
  const indicator = isProtected
    ? { ...asked, references: [], dimensions: asked.dimensions.filter(isListed) }
    : asked;
  const first = requestFor(question, null, indicator);
  const isPeers = first !== null && isAmongPeers(first, indicator, entity);
  // Peers are in several entities of the levels above: only everything is above them all.
  const references = indicator.references.filter(({ level }) => level === null);
  const request = isPeers ? requestFor(question, null, { ...indicator, references }) : first;
  if (!request) return null;
  const { groupBy, splitBy } = request;
  const time = [groupBy, splitBy].find((by) => by?.kind === 'time');
  const own = time?.kind === 'time' ? periodOf(time.unit, period) : {};
  if (!own || (isProtected && (splitBy || own.period))) return null;
  if (splitBy?.kind === 'time' && monthsOf(own.period ?? period) > MAX_SERIES * MONTHS[splitBy.unit])
    return null;
  const compare = isProtected && isOverYear(period) ? 'none' : request.compare;
  return { ...request, compare, ...own, ...(isPeers ? { entity: null } : {}) };
}

/**
 * Those of the blocks of every page, each once, in their order. That of a statistic of the author names an indicator that
 * the catalogue does not have: whoever looks it up there finds nothing, and must refuse.
 */
export function requestsIn({ pages }: Definition): DataRequest[] {
  const asked = pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) => ('data' in block && block.data.from !== 'table' ? [block.data.request] : [])),
  );
  return [...new Map(asked.map((request) => [JSON.stringify(request), request])).values()];
}
