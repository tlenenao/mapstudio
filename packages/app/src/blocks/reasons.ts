import {
  type BlockOf,
  type ChartKind,
  type ChartProblem,
  type DataRequest,
  type Entity,
  type GroupBy,
  type Indicator,
  PANELS,
  questionOf,
  type SplitBy,
  type Zoning,
} from '@mapstudio/core';
import type { Loaded } from '../data/bindings.ts';
import type { chartTexts as say } from '../texts/charts.ts';
import { canSplit, knows, refOf } from './data-blocks.ts';

export type Fix = keyof typeof say.fixes;
/** Why a form cannot be drawn, and what to do. Without `why`, the words of the problem. */
export type Reason = { why?: keyof typeof say.why; fix?: Fix | null };
/** What the settings of the block can offer. */
export type Offer = {
  indicator: Indicator;
  indicators: readonly Indicator[];
  zonings: readonly Zoning[];
  /** Of the block, or else of the page. */
  entity: Entity | null;
};

/** Whether the values of its groups can tell how they spread. */
export const canSpread = ({ measure }: Indicator) => ['sum', 'mean', 'percentile'].includes(measure.kind);
/** Cut by the level of its own entity, there would be a single group. */
export const isCutByOwn = (by: GroupBy | SplitBy | null, { dimensions }: Indicator, entity: Entity | null) =>
  by?.kind === 'dimension' &&
  entity !== null &&
  dimensions.some(({ id, zoning }) => id === by.dimension && zoning === entity.level);
type Zonings = readonly Zoning[];
/** Whether the groups are zones that a map can draw. */
const isDrawn = (one: Indicator['dimensions'][number], zonings: Zonings) =>
  zonings.some(({ id, hasShapes }) => id === one.zoning && hasShapes);
/** The indicator with only what a map can group by. */
export const drawnBy = (indicator: Indicator, zonings: Zonings): Indicator => ({
  ...indicator,
  dimensions: indicator.dimensions.filter((one) => isDrawn(one, zonings)),
});
/** Whether a map can draw these groups. */
export const isMapped = (by: GroupBy, indicator: Indicator, zonings: Zonings) =>
  by.kind === 'dimension' && knows(drawnBy(indicator, zonings), by);
/** The second groupings that these groups allow. */
export const splitsOf = (indicator: Indicator, { groupBy }: DataRequest): SplitBy[] =>
  [
    ...indicator.dimensions.map(({ id }) => ({ kind: 'dimension' as const, dimension: id, limit: 5 })),
    ...(['year', 'quarter', 'month'] as const).map((unit) => ({ kind: 'time' as const, unit })),
  ].filter((by) => canSplit(indicator, groupBy, by));

/** Never a setting that the panel does not show, nor one that is already as it should be. */
export function reasonOf(
  kind: ChartKind,
  problem: ChartProblem,
  request: DataRequest,
  { options, result }: Pick<BlockOf<'chart'>, 'options'> & Pick<Loaded, 'result'>,
  { indicator, indicators, zonings, entity }: Offer,
): Reason {
  const { groupBy, splitBy, compare, reference } = request;
  const { date, dimensions } = indicator;
  const isDimension = groupBy.kind === 'dimension';
  const other = (works: (one: Indicator) => boolean): Fix | null =>
    indicators.some((one) => one.id !== indicator.id && works(one)) ? 'indicator' : null;
  const regroup: Fix | null = dimensions.some((one) => !isDimension || one.id !== groupBy.dimension)
    ? 'groups'
    : null;
  if (questionOf(kind) === 'where' && !isMapped(groupBy, indicator, zonings)) {
    const isZone = isDimension && dimensions.some(({ id, zoning }) => id === groupBy.dimension && zoning);
    const canDraw = (one: Indicator) => drawnBy(one, zonings).dimensions.length > 0;
    return {
      why: isZone ? 'noContours' : 'notZones',
      fix: canDraw(indicator) ? 'zones' : other(canDraw),
    };
  }
  // Of the groups. A number only goes with a dimension.
  const fewer: Fix | null = isDimension ? 'fewer' : 'shorter';
  const longer: Fix | null = date && (groupBy.kind === 'time' || splitBy?.kind === 'time') ? 'longer' : null;
  // Another indicator, for the same groups. Those already chosen did not do.
  const beside = indicators.filter(
    (one) => one.id !== indicator.id && !request.with.includes(refOf(one)) && knows(one, groupBy),
  );

  switch (problem) {
    case 'no-data':
      return { fix: date && 'period' };
    case 'all-masked':
    case 'masked-values':
      return { fix: date && 'longer' };
    case 'needs-entity':
      return {
        why: 'shown',
        fix:
          options.highlight !== null || result.points.some(({ value }) => value !== null)
            ? 'highlight'
            : date && 'longer',
      };
    case 'codes-differ':
      return { fix: 'codes' };
    case 'too-many-maps':
      return { fix: 'onePanel' };
    case 'not-loaded':
      return { fix: 'reload' };
    case 'negative-values':
      return { fix: other(() => true) };
    case 'not-additive':
      return { fix: other(({ additivity }) => additivity === 'sum') };
    case 'not-ordered':
      return { fix: date && 'byDate' };
    case 'too-many-slices':
      if (kind === 'stacked-area') return { why: 'slices', fix: 'fewerSeries' };
      return { why: 'slices', fix: isDimension ? 'fewer' : (regroup ?? 'shorter') };
    case 'too-many-groups':
      return { fix: fewer };
    case 'too-many-points': {
      if (kind === 'heatmap' ? result.points.length <= 20 : kind === 'slope' && !isDimension)
        return { fix: splitBy?.kind === 'time' ? 'shorter' : 'fewerSeries' };
      return { fix: fewer };
    }
    case 'no-comparison':
      if (compare === 'none' && !(kind === 'slope' && splitBy?.kind === 'time'))
        return { fix: date && 'compare' };
      return { why: 'nothingBefore', fix: 'period' };
    case 'not-two-periods':
      if (!date || (!isDimension && !regroup)) return {};
      if (isDimension) return { fix: 'periods' };
      return { fix: compare === 'none' ? 'groupsAndPeriods' : 'groups' };
    case 'needs-series': {
      if (options.multiples && PANELS.includes(kind)) return { fix: 'onePanel' };
      if (kind === 'pyramid' && splitBy?.kind === 'dimension' && (result.series?.length ?? 0) > 2)
        return { why: 'twoSeries', fix: 'fewerSeries' };
      if (groupBy.kind === 'none') return { fix: regroup };
      const isUseful = (by: SplitBy) =>
        !isCutByOwn(by, indicator, entity) && (kind !== 'pyramid' || by.kind === 'dimension');
      if (splitBy && isUseful(splitBy)) return { fix: splitBy.kind === 'time' ? 'longer' : null };
      if (!splitsOf(indicator, request).some(isUseful)) return {};
      return { fix: kind === 'pyramid' ? 'splitByGroup' : splitBy ? 'otherSplit' : 'split' };
    }
    case 'needs-two-measures': {
      if (kind !== 'dumbbell') return { fix: beside.length > 0 ? 'second' : null };
      if (date && compare === 'none') return { why: 'twoValues', fix: 'compare' };
      return { why: 'twoValues', fix: beside.some(({ unit }) => unit === indicator.unit) ? 'second' : null };
    }
    case 'needs-three-measures': {
      if (request.with.length === 0 && beside.length > 1) return { fix: 'secondAndThird' };
      return { fix: request.with.length === 1 && beside.length > 0 ? 'third' : null };
    }
    case 'needs-reference': {
      if (kind === 'bullet') return { why: 'level', fix: 'target' };
      if (indicator.references.length === 0) return {};
      if (entity) return { fix: reference === null ? 'reference' : null };
      if (!zonings.some(({ id }) => Object.hasOwn(indicator.entityFields, id))) return {};
      return { fix: reference === null ? 'referenceAndEntity' : 'entity' };
    }
    case 'needs-spread':
      if (!canSpread(indicator)) return { why: 'spread', fix: other(canSpread) };
      if (groupBy.kind === 'none') return { fix: regroup };
      if (request.spread) return {};
      return { fix: splitBy || request.normaliseBy !== null ? 'plain' : 'again' };
    case 'not-enough-points':
      if (kind === 'timeline' && result.points.length > 1) return { why: 'event', fix: 'event' };
      return { fix: groupBy.kind === 'none' ? regroup : longer };
    case 'not-a-share': {
      if (kind !== 'pictograms') return { fix: regroup };
      const { points, additivity, unit } = result;
      if (additivity !== 'sum' && unit !== '%')
        return { fix: other((one) => one.additivity === 'sum' || one.unit === '%') };
      if (additivity === 'sum' && points.length < 2) return { fix: regroup };
      const isChosen = points.some(({ key }) => key === options.highlight);
      return isChosen ? {} : { why: 'shown', fix: 'highlight' };
    }
    // Nothing in the settings can do it, or nothing says what would.
    default:
      return {};
  }
}
