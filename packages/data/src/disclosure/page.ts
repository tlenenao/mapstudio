/**
 * What a page may ask of a layer whose indicators have a threshold: one period, one grouping, no filter of a block,
 * no crossed table. Judged on the requests alone, before any row is read, and refused unless it is known here.
 * Why this is enough, and what it does not cover: ADR 0076.
 */
import {
  type DataRequest,
  floorOf,
  type Indicator,
  type LayerThreshold,
  layerId,
  mayFilter,
  mayWriteOn,
  ofFewRows,
  thresholdsOf,
  withPageThreshold,
} from '@mapstudio/core';
import { bucketsOf, type Compare, type SimpleMeasure, type TimeUnit } from '@mapstudio/core/schema';
import { conditionOf, type DataScope, entityOf, type RefusalReason, rangesOf } from '../planner/plan.ts';

/** `own`: written by the author, in the definition. */
export type Asked = { indicator: Indicator; request: DataRequest; own?: boolean };
type Dimension = Indicator['dimensions'][number];
/** The only grouping of a page. The members of a dimension come from its zoning, or from its list of values. */
type Grouping =
  { kind: 'time'; unit: TimeUnit } | ({ kind: 'dimension' } & Pick<Dimension, 'field' | 'zoning' | 'values'>);
/** What all the blocks of a page ask, together, of one layer. */
export type Frame = {
  // Of the date and of the entity of the page. Null: there is none.
  date: string | null;
  entity: string | null;
  groupBy: Grouping | null;
  compare: Compare;
  // The rows that each number counts, in order. '': all of them.
  conditions: readonly string[];
};
type Reason = Extract<RefusalReason, `protected-${string}` | 'filter-not-computable'>;

const MAX_CONDITIONS = 2;

const hasOnly = (one: object, keys: readonly string[]) => Object.keys(one).every((key) => keys.includes(key));
function isKnown(measure: SimpleMeasure): boolean {
  switch (measure.kind) {
    case 'count':
      return hasOnly(measure, ['kind', 'where']);
    case 'sum':
    case 'mean':
      return hasOnly(measure, ['kind', 'field', 'where']);
    case 'percentile':
      return hasOnly(measure, ['kind', 'field', 'where', 'percentile']);
    // The number of different values is not a number of rows. The least and the greatest are those of a single row.
    default:
      return false;
  }
}
function termsOf({ measure }: Indicator): SimpleMeasure[] | null {
  if (measure.kind !== 'rate') return isKnown(measure) ? [measure] : null;
  const terms = [measure.numerator, measure.denominator];
  return hasOnly(measure, ['kind', 'numerator', 'denominator', 'per']) && terms.every(isKnown) ? terms : null;
}
function groupingOf(by: DataRequest['groupBy'], { dimensions }: Indicator): Grouping | Reason | null {
  switch (by.kind) {
    case 'none':
      return hasOnly(by, ['kind']) ? null : 'protected-request';
    case 'time':
      return hasOnly(by, ['kind', 'unit']) && ['year', 'quarter', 'month'].includes(by.unit)
        ? { kind: 'time', unit: by.unit }
        : 'protected-request';
    case 'dimension': {
      const found = dimensions.find(({ id }) => id === by.dimension);
      if (!found || !hasOnly(by, ['kind', 'dimension', 'limit'])) return 'protected-request';
      const { field, zoning, values } = found;
      // The groups that have rows are not a list that everyone knows.
      if (zoning === null && !values) return 'protected-list';
      return { kind: 'dimension', field, zoning, ...(values && { values }) };
    }
    default:
      return 'protected-request';
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const KEYS = ['indicator', 'groupBy', 'compare', 'period', 'entity'];
const NEUTRAL = ['splitBy', 'with', 'reference', 'normaliseBy', 'spread', 'filter'];
/** The frame of the page once this request is in it, or why it cannot be. `scope`: that of the page. */
export function admit(
  frame: Frame | null,
  { indicator, request }: Omit<Asked, 'own'>,
  scope: DataScope,
): { frame: Frame } | { reason: Reason } {
  const { splitBy, reference, compare, filter } = request;
  if (!hasOnly(request, [...KEYS, ...NEUTRAL])) return { reason: 'protected-request' };
  // The rows that it leaves out are found by subtraction.
  if (filter !== null) return { reason: 'protected-request' };
  if (splitBy !== null) return { reason: 'protected-split' };
  // Another filter: the entity, and what is around it.
  if (reference !== null) return { reason: 'protected-reference' };
  if (!['none', 'previous-period', 'previous-year'].includes(compare)) return { reason: 'protected-request' };

  const plain: DataRequest = { ...request, period: scope.period };
  const { period, previous, notStarted } = rangesOf(indicator, plain, scope);
  if (!same(rangesOf(indicator, request, scope).period, period)) return { reason: 'protected-period' };
  const [entity, own] = [scope.entity, entityOf(request, scope)];
  if (entity?.level !== own?.level || entity?.code !== own?.code) return { reason: 'protected-entity' };

  const terms = termsOf(indicator);
  if (!terms) return { reason: 'protected-measure' };
  const conditions = new Set([
    ...(frame?.conditions ?? []),
    ...terms.map((term) => conditionOf(indicator, term)),
  ]);
  if ([...conditions].filter(Boolean).length > MAX_CONDITIONS) return { reason: 'protected-conditions' };

  const grouping = groupingOf(request.groupBy, indicator);
  if (typeof grouping === 'string') return { reason: grouping };
  if (grouping && frame?.groupBy && !same(grouping, frame.groupBy)) return { reason: 'protected-grouping' };

  const fields = {
    date: indicator.date && `${indicator.date.field} ${indicator.date.precision}`,
    entity: (entity && indicator.entityFields[entity.level]) ?? null,
  };
  if (frame && !same(fields, { date: frame.date, entity: frame.entity }))
    return { reason: 'protected-fields' };

  const next: Frame = {
    ...fields,
    groupBy: grouping ?? frame?.groupBy ?? null,
    compare: compare === 'none' ? (frame?.compare ?? 'none') : compare,
    conditions: [...conditions].sort(),
  };
  if (frame && frame.compare !== 'none' && next.compare !== frame.compare)
    return { reason: 'protected-compare' };
  const before = previous ?? rangesOf(indicator, { ...plain, compare: next.compare }, scope).previous;
  if (before && !notStarted) {
    // A day of both periods would be counted twice.
    if (before.to >= period.from) return { reason: 'protected-compare' };
    // Periods are compared by rank, and put together by rank.
    const { groupBy } = next;
    const count = (range: typeof period) =>
      groupBy?.kind === 'time' ? bucketsOf(range, groupBy.unit).length : 0;
    if (count(before) !== count(period)) return { reason: 'protected-compare' };
  }
  return { frame: next };
}

/**
 * Judges the blocks of a page, in their order: the first grouping is that of the page. Gives back what each block
 * asks, with the threshold of the page and the frame that its layer has for all of them: `run` needs both. Null:
 * no threshold, so everything is free. `published`: the thresholds of the whole catalogue. `offered`: its indicators
 * of today, without which an author may write no statistic.
 */
export function judgePage<T extends Asked>(
  blocks: readonly (readonly T[])[],
  scope: DataScope,
  published: readonly LayerThreshold[],
  offered: readonly Indicator[] = [],
): ({ asked: (T & { frame: Frame | null })[] } | { reason: Reason })[] {
  const all = blocks.flat();
  const known = [
    ...published,
    ...thresholdsOf(all.filter(({ own }) => !own).map(({ indicator }) => indicator)),
  ];
  const floor = floorOf(known);
  const raised = withPageThreshold(
    all.map(({ indicator, request, own }) => {
      const disclosureThreshold = Math.max(indicator.disclosureThreshold ?? 0, floor);
      return { indicator: own ? { ...indicator, disclosureThreshold } : indicator, spread: request.spread };
    }),
    published,
  );
  const frames = new Map<string, Frame>();
  const layerOf = ({ source }: Indicator) => layerId(source.layerUrl);
  let rank = 0;
  const judged = blocks.map((block) => {
    const asked = block.map((one) => ({ ...one, indicator: raised[rank++] as Indicator }));
    // Its fields and its groups are those of its author: beside a rule, they would show what it hides.
    if (block.some(({ own, indicator }) => own && !mayWriteOn(indicator.source.layerUrl, offered, known)))
      return { reason: 'protected-request' as const };
    for (const { own, indicator, request } of asked) {
      const few = own ? null : ofFewRows(indicator, request.filter, known);
      const reason: Reason = few === 'filter' ? 'protected-request' : 'protected-measure';
      if (few) return { reason };
    }
    const mine = new Map(frames);
    // One line of a table would hold a zone of one layer, and several of the other.
    const grouped = asked
      .filter(({ request }) => request.groupBy.kind !== 'none')
      .map((one) => one.indicator);
    if (new Set(grouped.map(layerOf)).size > 1 && grouped.some((one) => one.disclosureThreshold !== null))
      return { reason: 'protected-mixed' as const };
    for (const one of asked) {
      if (one.indicator.disclosureThreshold === null) continue;
      const layer = layerOf(one.indicator);
      const found = admit(mine.get(layer) ?? null, one, scope);
      if ('reason' in found) return found;
      mine.set(layer, found.frame);
    }
    // Not one indicator of the block without the others: it would be shown beside those that are filtered.
    if (asked.some(({ indicator, request }) => !mayFilter(request.filter, indicator.dimensions)))
      return { reason: 'filter-not-computable' as const };
    // A block that is refused leaves nothing behind.
    for (const [layer, frame] of mine) frames.set(layer, frame);
    return { asked };
  });
  return judged.map((one) =>
    'reason' in one
      ? one
      : {
          asked: one.asked.map((ask) => ({
            ...ask,
            frame:
              ask.indicator.disclosureThreshold === null
                ? null
                : (frames.get(layerOf(ask.indicator)) ?? null),
          })),
        },
  );
}
