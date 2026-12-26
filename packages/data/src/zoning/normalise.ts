import type { DataPoint, DataRequest, DataResult, Entity, Indicator, Zoning } from '@mapstudio/core/schema';
import { NONE, OTHERS } from '../runtime/compute.ts';
import { type EntityRow, pathTo } from './reference.ts';

type Denominator = Zoning['denominators'][number];
/** `each`: every group is an entity of the zoning. Otherwise the whole request is about one of them. */
export type Basis = {
  zoning: Zoning;
  // Of the data: it holds the codes of this zoning.
  field: string;
  denominator: Denominator;
  each: boolean;
};

/** What a request is divided by. Null: it cannot be. */
export function basisOf(
  { measure, dimensions, entityFields }: Indicator,
  { groupBy, splitBy, normaliseBy }: DataRequest,
  entity: Entity | null,
  zonings: readonly Zoning[],
): Basis | null {
  // A rate or a mean for a thousand residents means nothing.
  if (measure.kind !== 'count' && measure.kind !== 'sum') return null;
  const dimensionOf = (by: typeof groupBy | typeof splitBy) =>
    by?.kind === 'dimension' ? dimensions.find(({ id }) => id === by.dimension) : undefined;
  const groups = dimensionOf(groupBy);
  const each = groups?.zoning;
  // A series for each zone would be divided by the residents of something else.
  if (dimensionOf(splitBy)?.zoning) return null;
  // Groups wider than the entity, or that cut across it: only a part of each is counted.
  if (each && entity && !pathTo(each, entity.level, zonings)) return null;
  const level = each ?? entity?.level ?? '';
  const zoning = zonings.find(({ id }) => id === level);
  const field = each ? groups.field : Object.hasOwn(entityFields, level) ? entityFields[level] : undefined;
  const denominator = zoning?.denominators.find(({ id }) => id === normaliseBy);
  return zoning && field && denominator ? { zoning, field, denominator, each: !!each } : null;
}

/** Null as soon as one is missing. An entity without anybody adds nothing. */
const plus = (sum: number | null, value: number | null) =>
  sum === null || value === null || value < 0 ? null : sum + value;

/**
 * Divides each value by the denominator of its entity, `rows` being the entities that the result is about. With an
 * `entity`, everything is about it, and is divided by its denominator. `seen`: the codes found in the data, since
 * some may have no row.
 *
 * It only reads what is shown and what is public, so it gives nothing away but one thing: that there are
 * rows without a known entity.
 */
export function normalise(
  result: DataResult,
  rows: readonly EntityRow[],
  { id, per, unit }: Denominator,
  entity: string | null,
  seen: readonly string[] = [],
): DataResult {
  // Several entities may share one value: it is divided by all of them.
  const membersOf = ({ key, members = [key] }: DataPoint) => members;
  const shown = new Set(result.points.flatMap(membersOf));
  // Only those of the points and of the entity, in one pass: a zoning may have 40,000 rows.
  const known = new Map<string, number | null>();
  const unknown = new Set(seen);
  let all: number | null = 0;
  let others: number | null = 0;
  for (const { code, denominators } of rows) {
    const value = Object.hasOwn(denominators, id) ? (denominators[id] ?? null) : null;
    unknown.delete(code);
    all = plus(all, value);
    if (shown.has(code)) known.set(code, value);
    // No row can be its own: the rows without a code are never a part of a value for the others.
    else if (code) others = plus(others, value);
    if (code === entity) known.set(code, value);
  }
  for (const code of unknown) {
    if (!shown.has(code)) others = null;
    // The table and the data disagree. Rows without any code are part of the whole all the same.
    if (code !== NONE) all = null;
  }
  const of = (code: string) => known.get(code) ?? null;
  const whole = entity === null ? all : of(entity);

  const divide = (value: number | null, by: number | null) => {
    if (value === null || by === null || by <= 0) return null;
    const found = (value * per) / by;
    return Number.isFinite(found) ? found : null;
  };
  const isEach = entity === null && result.grouping.kind === 'dimension';
  const ofGroup = (point: DataPoint) => membersOf(point).map(of).reduce(plus, 0);
  const pointOf = ({ spread: _, ...point }: DataPoint): DataPoint => {
    const by = !isEach ? whole : point.key === OTHERS ? others : ofGroup(point);
    return {
      ...point,
      value: divide(point.value, by),
      ...(point.previous === undefined ? {} : { previous: divide(point.previous, by) }),
    };
  };
  const { series, previousTotal } = result;
  const uncodedZones = entity === null ? rows.filter(({ code }) => !code).length : 0;
  return {
    ...result,
    unit,
    // ponytail: a denominator declares no decimals. One is enough as long as `per` is well chosen.
    decimals: Math.max(result.decimals, 1),
    additivity: 'ratio',
    ...(uncodedZones > 0 ? { uncodedZones } : {}),
    points: result.points.map(pointOf),
    total: divide(result.total, whole),
    ...(previousTotal === undefined ? {} : { previousTotal: divide(previousTotal, whole) }),
    ...(series ? { series: series.map((one) => ({ ...one, points: one.points.map(pointOf) })) } : {}),
  };
}
