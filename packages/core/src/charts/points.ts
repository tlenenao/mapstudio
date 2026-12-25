import { apportion, type DataResult, orderShown } from '../schema/index.ts';
import { clean } from './draw.ts';
import { periodParts } from './numbers.ts';
import type { ChartInput, ChartProblem } from './shape.ts';

// Keys given by `packages/data` to the groups that are not a value of the dimension.
export const NONE = '__none__';
export const OTHERS = '__others__';
export const PROTECTED = 'Donnée protégée';

export type Mark = {
  key: string;
  label: string;
  value: number | null;
  previous: number | null;
  masked: boolean;
  // Several groups that share one value, `key` being the first of them.
  members?: readonly string[];
};

type Named = { key: string; label: string; members?: readonly string[] | undefined };
/** Of a point, by time or not. Several periods that share one value have the label of their group. */
export const labelIn = ({ grouping }: Pick<DataResult, 'grouping'>, { key, label, members }: Named): string =>
  (grouping.kind === 'time' && !members && periodParts(key)?.long) || clean(label) || clean(key) || '—';

/** In the order of `orderShown`, whoever made the result: among values sorted by size, a masked one would tell its size. */
export function marksOf(result: DataResult): Mark[] {
  const { grouping, points, name, total, previousTotal } = orderShown(result, true);
  const single = grouping.kind === 'none' && points.length === 0 && total !== null;
  const given = single ? [{ key: '', label: name, value: total, previous: previousTotal }] : points;
  return given.map((point): Mark => {
    const masked = 'masked' in point && point.masked === true;
    const members = 'members' in point ? point.members : undefined;
    return {
      key: point.key,
      label: labelIn(result, { ...point, members }),
      value: masked ? null : point.value,
      previous: masked ? null : (point.previous ?? null),
      masked,
      ...(members && { members }),
    };
  });
}
export const valuesOf = (marks: readonly Mark[]): number[] => marks.flatMap(({ value }) => value ?? []);

// Classes of a histogram, in the order of their keys: the groups arrive sorted by value. Null: a key is not a number.
export function classesOf(marks: readonly Mark[]): Mark[] | null {
  if (!marks.every(({ key }) => key.trim() !== '' && Number.isFinite(Number(key)))) return null;
  return marks.toSorted((a, b) => Number(a.key) - Number(b.key));
}

// All the masked points are one part, without a figure. `tenths`: whole number of tenths of a percent.
export type Part = { label: string; weight: number; tenths: number; kind: 'shown' | 'masked' | 'empty' };
// Null: a part of the whole would give a masked value away, as the total minus the others.
export function partsOf(marks: readonly Mark[], total: number | null): Part[] | null {
  const hidden = marks.filter(({ masked }) => masked).length;
  const shown = marks.filter(({ masked }) => !masked);
  const sum = valuesOf(shown).reduce((a, b) => a + b, 0);
  const rest = (total ?? 0) - sum;
  // A tiny rest comes from the rounding of the sum.
  if (hidden === 1 || (hidden > 1 && rest <= 1e-9 * sum)) return null;
  const parts = shown.map(
    ({ key, label, value }): Omit<Part, 'tenths'> => ({
      label: shortPeriod(key, label),
      weight: value ?? 0,
      kind: value === null ? 'empty' : 'shown',
    }),
  );
  if (hidden > 0) parts.push({ label: PROTECTED, weight: rest, kind: 'masked' });
  const tenths = apportion(
    parts.map(({ weight }) => weight),
    1000,
  );
  return parts.map((part, i) => ({ ...part, tenths: tenths[i] as number }));
}

/** Why these data do not make a whole of `max` parts at most. Here, not with the drawings: the facts need it at once. */
export const share =
  (max: number) =>
  ({ result }: Pick<ChartInput, 'result'>): ChartProblem[] => {
    const marks = marksOf(result);
    if (result.additivity !== 'sum') return ['not-additive'];
    if (valuesOf(marks).some((value) => value < 0)) return ['negative-values'];
    const parts = partsOf(marks, result.total);
    if (!parts) return ['all-masked'];
    return parts.length > max ? ['too-many-slices'] : [];
  };
/** The most parts of a stacked bar. */
export const MAX_PARTS = 8;

// "T4 2023" for a period, whose long name could be cut before the year.
function shortPeriod(key: string, label: string): string {
  const period = periodParts(key);
  return period?.year && period.long === label ? `${period.short} ${period.year}` : label;
}

export const noData = (period: DataResult['period'] | null) =>
  period ? 'Aucune donnée pour cette période' : 'Aucune donnée';
