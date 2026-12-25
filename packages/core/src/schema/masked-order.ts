import type { DataPoint, DataResult } from './result.ts';

/**
 * Beside a threshold: five percentiles and a mean give every value of six rows or fewer. Kept out of the files of
 * schemas, which a Worker would load for it.
 */
export const MIN_PROTECTED_SPREAD_ROWS = 7;

const { compare } = new Intl.Collator('fr');
type Group = { key: string; label: string };
const byKey = (a: Group, b: Group) => (a.key < b.key ? -1 : 1);
const byLabel = (a: Group, b: Group) => compare(a.label, b.label) || byKey(a, b);
function byValue(a: DataPoint, b: DataPoint): number {
  const [one, other] = [a.value ?? -Infinity, b.value ?? -Infinity];
  return one === other ? byKey(a, b) : other - one;
}

/** Ranks in the new order: what is shown, then « Autres », then what is hidden. */
function ranksOf<T extends Group>(
  groups: readonly T[],
  isHidden: (one: T) => boolean,
  amongShown: (a: T, b: T) => number,
): number[] {
  const placeOf = (one: T) => (isHidden(one) ? 2 : 0) + Number(one.key === '__others__');
  return [...groups.keys()].sort((i, j) => {
    const [a, b] = [groups[i] as T, groups[j] as T];
    const place = placeOf(a);
    return place - placeOf(b) || (isHidden(a) ? byLabel : amongShown)(a, b);
  });
}

/**
 * The order of the groups, once a number of the result is hidden: it only depends on what is shown, since it would
 * otherwise tell which of two groups has the most rows. First what is shown, by value, then « Autres », then what is
 * hidden, by label. Nothing shows the number of a column: they go by label. Periods stay in order.
 * The same object when nothing is hidden. `isGiven`: another result gave the order of what is shown.
 */
export function orderShown(result: DataResult, isGiven = false): DataResult {
  const { points, series, grouping, split } = result;
  const isMarked = ({ masked, previousMasked }: DataPoint) => masked || previousMasked;
  const isAllShown = !(
    result.totalMasked ||
    result.previousTotalMasked ||
    result.seriesMasked ||
    points.some(isMarked) ||
    series?.some((one) => one.points.some(isMarked))
  );
  if (isAllShown) return result;
  const isHidden = ({ masked }: DataPoint) => masked === true;
  const isGrouped = grouping.kind === 'dimension';
  const rows = isGrouped ? ranksOf(points, isHidden, isGiven ? () => 0 : byValue) : [...points.keys()];
  const sorted = (some: readonly DataPoint[]) => rows.map((rank) => some[rank] as DataPoint);
  const columns = series?.map((one) => ({ ...one, points: sorted(one.points) }));
  const isSplit = split?.kind === 'dimension';
  return {
    ...result,
    points: sorted(points),
    ...(columns && {
      series: isSplit
        ? ranksOf(columns, (one) => one.points.every(isHidden), byLabel).map(
            (rank) => columns[rank] as (typeof columns)[number],
          )
        : columns,
    }),
  };
}
