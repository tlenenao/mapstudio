import { apportion, type DataResult } from '../schema/index.ts';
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
  // Several groups that share one value, `key` being the first of them.
  members?: readonly string[];
};

type Named = { key: string; label: string; members?: readonly string[] | undefined };
/** Of a point, by time or not. Several periods that share one value have the label of their group. */
export const labelIn = ({ grouping }: Pick<DataResult, 'grouping'>, { key, label, members }: Named): string =>
  (grouping.kind === 'time' && !members && periodParts(key)?.long) || clean(label) || clean(key) || '—';

export function marksOf(result: DataResult): Mark[] {
  const { grouping, points, name, total, previousTotal } = result;
  const single = grouping.kind === 'none' && points.length === 0 && total !== null;
  const given = single ? [{ key: '', label: name, value: total, previous: previousTotal }] : points;
  return given.map((point): Mark => {
    const members = 'members' in point ? point.members : undefined;
    return {
      key: point.key,
      label: labelIn(result, { ...point, members }),
      value: point.value,
      previous: point.previous ?? null,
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

// `tenths`: whole number of tenths of a percent.
export type Part = { label: string; weight: number; tenths: number; kind: 'shown' | 'empty' };
export function partsOf(marks: readonly Mark[]): Part[] {
  const parts = marks.map(
    ({ key, label, value }): Omit<Part, 'tenths'> => ({
      label: shortPeriod(key, label),
      weight: value ?? 0,
      kind: value === null ? 'empty' : 'shown',
    }),
  );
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
    return marks.length > max ? ['too-many-slices'] : [];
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
