import type { DataPoint, DataResult } from '@mapstudio/core/schema';

type Shown = { result: DataResult; others: readonly DataResult[]; reference: DataResult | null };

type Mask = 'masked' | 'previousMasked';
const hiddenIn = (points: readonly DataPoint[], mask: Mask) =>
  points.flatMap((point) => (point[mask] ? [point.key] : []));
/** The groups of which a crossed table hides a cell, or that are hidden as a whole. */
const groupsOf = ({ points, series = [] }: DataResult, mask: Mask) =>
  [points, ...series.map((one) => one.points)].flatMap((some) => hiddenIn(some, mask));
// A group that hides some cells alone is not hidden in the same way as in the others.
const signOf = (one: DataResult, mask: Mask) => {
  const whole = new Set(hiddenIn(one.points, mask));
  const partly = groupsOf(one, mask).filter((key) => !whole.has(key));
  const total = mask === 'masked' ? one.totalMasked : one.previousTotalMasked;
  return `${[...whole].sort()} ${partly.sort()} ${total}`;
};
const differ = (all: readonly string[]) => new Set(all).size > 1;

/**
 * What a block hides for one of its indicators, it hides for all: a rate and its number of cases give the numerator
 * back. A cell hidden in a crossed table hides its group too: another indicator may count this very cell. Unless
 * each one already hid the same groups, no total stays either, or it would give back what was added. The same object
 * when there is nothing to do.
 */
export function maskTogether<T extends Shown>(shown: T): T {
  const { result, others, reference } = shown;
  if (others.length === 0) return shown;
  const all = [result, ...others];
  const compared = all.filter(({ compare }) => compare !== 'none');
  if (
    !differ(all.map((one) => signOf(one, 'masked'))) &&
    !differ(compared.map((one) => signOf(one, 'previousMasked')))
  )
    return shown;
  const hidden = new Set(all.flatMap((one) => groupsOf(one, 'masked')));
  const uncompared = new Set(all.flatMap((one) => groupsOf(one, 'previousMasked')));
  const without = (one: DataResult): DataResult => {
    const isCompared = one.compare !== 'none';
    const blank = isCompared ? { previous: null } : {};
    const mask = (point: DataPoint): DataPoint => {
      const { key, label } = point;
      const before =
        isCompared && uncompared.has(key) ? { previous: null, previousMasked: true as const } : {};
      if (hidden.has(key)) return { key, label, value: null, ...blank, ...before, masked: true };
      return { ...point, ...before };
    };
    const listOf = (points: readonly DataPoint[]) => {
      if (one.grouping.kind !== 'dimension') return points.map(mask);
      // The rank of a hidden group would tell its size: they come last.
      const last = points.filter(({ key }) => hidden.has(key)).sort((a, b) => (a.key < b.key ? -1 : 1));
      return [...points.filter(({ key }) => !hidden.has(key)), ...last].map(mask);
    };
    return {
      ...one,
      points: listOf(one.points),
      ...(one.series && {
        series: one.series.map((column) => ({ ...column, points: listOf(column.points) })),
      }),
      ...{ total: null, totalMasked: true },
      ...(isCompared ? { previousTotal: null, previousTotalMasked: true } : {}),
    };
  };
  return {
    ...shown,
    result: without(result),
    others: others.map(without),
    reference: reference && without(reference),
  };
}
