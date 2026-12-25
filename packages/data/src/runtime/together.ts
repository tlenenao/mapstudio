import type { DataPoint, DataResult } from '@mapstudio/core/schema';

type Shown = { result: DataResult; others: readonly DataResult[]; reference: DataResult | null };

const masksOf = ({ points, totalMasked }: DataResult) =>
  `${points.flatMap(({ key, masked }) => (masked ? [key] : [])).sort()} ${totalMasked}`;
const comparisonsOf = ({ points, previousTotalMasked }: DataResult) =>
  `${points.flatMap(({ key, previousMasked }) => (previousMasked ? [key] : [])).sort()} ${previousTotalMasked}`;
const differ = (all: readonly string[]) => new Set(all).size > 1;

/**
 * What a block hides for one of its indicators, it hides for all: a rate and its number of cases give the numerator
 * back. Unless each one already hid the same groups, no total stays either, or it would give back what was added.
 * The same object when there is nothing to do.
 */
export function maskTogether<T extends Shown>(shown: T): T {
  const { result, others, reference } = shown;
  if (others.length === 0) return shown;
  const all = [result, ...others];
  const compared = all.filter(({ compare }) => compare !== 'none');
  if (!differ(all.map(masksOf)) && !differ(compared.map(comparisonsOf))) return shown;
  const points = all.flatMap((one) => one.points);
  const hidden = new Set(points.flatMap(({ key, masked }) => (masked ? [key] : [])));
  const uncompared = new Set(points.flatMap(({ key, previousMasked }) => (previousMasked ? [key] : [])));
  const without = (one: DataResult): DataResult => {
    const isCompared = one.compare !== 'none';
    const blank = isCompared ? { previous: null } : {};
    const mask = (point: DataPoint): DataPoint => {
      const { key, label } = point;
      if (hidden.has(key)) return { key, label, value: null, ...blank, masked: true };
      return isCompared && uncompared.has(key) ? { ...point, previous: null, previousMasked: true } : point;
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
