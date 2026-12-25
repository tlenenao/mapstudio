import { type DataPoint, type DataResult, orderShown } from '@mapstudio/core/schema';

type Shown = { result: DataResult; others: readonly DataResult[]; reference: DataResult | null };

type Mask = 'masked' | 'previousMasked';
const hiddenIn = (points: readonly DataPoint[], mask: Mask) =>
  points.flatMap((point) => (point[mask] ? [point.key] : []));
/** The groups of which a crossed table hides a cell, or that are hidden as a whole. */
const groupsOf = ({ points, series, seriesMasked }: DataResult, mask: Mask) =>
  seriesMasked
    ? points.map(({ key }) => key)
    : [points, ...(series ?? []).map((one) => one.points)].flatMap((some) => hiddenIn(some, mask));
const OTHERS = '__others__';
const isOthers = ({ key }: DataPoint) => key === OTHERS;
const named = (points: readonly DataPoint[]) => points.filter((point) => !isOthers(point));
const differ = (all: readonly unknown[]) => new Set(all).size > 1;

/**
 * What a block hides for one of its indicators, it hides for all: a rate and its number of cases give the numerator
 * back. A cell hidden in a crossed table hides its group too: another indicator may count this very cell. No
 * total stays beside a hidden group, even one hidden everywhere: 6 repairs and 4 failures left for the same two zones
 * can be enough to know each. The same object when there is nothing to do.
 */
export function maskTogether<T extends Shown>(shown: T): T {
  const { result, reference } = shown;
  if (shown.others.length === 0) return shown;
  const all = [result, ...shown.others];
  const compared = all.filter(({ compare }) => compare !== 'none');
  const hidden = new Set(all.flatMap((one) => groupsOf(one, 'masked')));
  const uncompared = new Set(all.flatMap((one) => groupsOf(one, 'previousMasked')));
  if (
    hidden.size + uncompared.size === 0 &&
    !differ(all.map(({ totalMasked }) => totalMasked)) &&
    !differ(compared.map(({ previousTotalMasked }) => previousTotalMasked))
  )
    return shown;
  const hasOthers = result.points.some(isOthers);
  // With « Autres » hidden, what stays visible can tell the groups that it holds: one that the first indicator does not
  // list is a 0 there, and few values make a total hidden. With a small count
  // first, a whole block is often hidden this way: the count of all the rows is a better first indicator.
  const widen = (keys: Set<string>, hasNoTotal: boolean) => {
    if (!keys.has(OTHERS) || !(hasNoTotal || (!hasOthers && keys.size > 1))) return;
    for (const { points } of all) for (const { key } of points) keys.add(key);
  };
  widen(
    hidden,
    all.some(({ totalMasked }) => totalMasked),
  );
  widen(
    uncompared,
    compared.some(({ previousTotalMasked }) => previousTotalMasked),
  );
  // Nor is « Autres » shown without the first one: it would say that there are more groups than the limit, or a 0.
  const others = hasOthers
    ? shown.others
    : shown.others.map((one) => ({
        ...one,
        points: named(one.points),
        ...(one.series && {
          series: one.series.map((column) => ({ ...column, points: named(column.points) })),
        }),
      }));
  const without = (one: DataResult): DataResult => {
    const isCompared = one.compare !== 'none';
    const blank = isCompared ? { previous: null } : {};
    const mask = (point: DataPoint): DataPoint => {
      const { key, label } = point;
      if (hidden.has(key)) return { key, label, value: null, ...blank, masked: true };
      return isCompared && uncompared.has(key) ? { ...point, previous: null, previousMasked: true } : point;
    };
    const { foldedGroups: _, ...rest } = one;
    return {
      ...rest,
      points: one.points.map(mask),
      ...(one.series && {
        series: one.series.map((column) => ({ ...column, points: column.points.map(mask) })),
      }),
      ...{ total: null, totalMasked: true },
      ...(isCompared ? { previousTotal: null, previousTotalMasked: true } : {}),
    };
  };
  const first = orderShown(without(result));
  const ranks = new Map(first.points.map(({ key }, rank) => [key, rank]));
  const rankOf = ({ key }: DataPoint) => ranks.get(key) ?? ranks.size;
  const alike = (points: readonly DataPoint[]) => points.toSorted((a, b) => rankOf(a) - rankOf(b));
  return {
    ...shown,
    result: first,
    // In the same order, which their own values do not explain.
    others: others.map(without).map((one) =>
      orderShown(
        {
          ...one,
          points: alike(one.points),
          ...(one.series && {
            series: one.series.map((column) => ({ ...column, points: alike(column.points) })),
          }),
        },
        true,
      ),
    ),
    reference: reference && without(reference),
  };
}
