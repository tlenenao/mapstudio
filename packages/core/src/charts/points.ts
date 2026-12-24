import { apportion, type ChartKind, type DataResult } from '../schema/index.ts';
import { clean } from './draw.ts';
import { periodParts } from './numbers.ts';

export type ChartProblem =
  | 'no-data'
  | 'all-masked'
  | 'too-many-slices'
  | 'no-comparison'
  | 'not-additive'
  | 'negative-values'
  | 'not-ordered';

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
};

const byKey = (a: Mark, b: Mark) => (a.key < b.key ? -1 : Number(a.key > b.key));
export function marksOf({ grouping, points, name, total, previousTotal }: DataResult): Mark[] {
  const single = grouping.kind === 'none' && points.length === 0 && total !== null;
  const given = single ? [{ key: '', label: name, value: total, previous: previousTotal }] : points;
  const marks = given.map((point): Mark => {
    const masked = 'masked' in point && point.masked === true;
    const period = grouping.kind === 'time' ? periodParts(point.key)?.long : undefined;
    return {
      key: point.key,
      label: period ?? (clean(point.label) || clean(point.key) || '—'),
      value: masked ? null : point.value,
      previous: masked ? null : (point.previous ?? null),
      masked,
    };
  });
  if (grouping.kind !== 'dimension') return marks;
  // Among values sorted by size, the place of a masked one would tell its size.
  const others = marks.filter(({ key }) => key === OTHERS);
  const rest = marks.filter(({ key }) => key !== OTHERS);
  return [
    ...rest.filter(({ masked }) => !masked),
    ...rest.filter(({ masked }) => masked).sort(byKey),
    ...others,
  ];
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

// "T4 2023" for a period, whose long name could be cut before the year.
function shortPeriod(key: string, label: string): string {
  const period = periodParts(key);
  return period?.year && period.long === label ? `${period.short} ${period.year}` : label;
}

const MAX_PARTS = { donut: 5, 'stacked-bar-100': 8 };
export function chartProblems(kind: ChartKind, result: DataResult): ChartProblem[] {
  const marks = marksOf(result);
  const values = valuesOf(marks);
  // Added up, the groups would give a masked total away: none of them is shown.
  if (result.totalMasked) return ['all-masked'];
  if (values.length === 0) return [marks.some(({ masked }) => masked) ? 'all-masked' : 'no-data'];
  switch (kind) {
    case 'bar':
      return [];
    case 'grouped-bar':
      return result.compare === 'none' || marks.every(({ previous }) => previous === null)
        ? ['no-comparison']
        : [];
    case 'line':
    case 'area':
      return result.grouping.kind === 'time' ? [] : ['not-ordered'];
    case 'histogram':
      return result.grouping.kind === 'time' || classesOf(marks) ? [] : ['not-ordered'];
    case 'donut':
    case 'stacked-bar-100': {
      if (result.additivity !== 'sum') return ['not-additive'];
      if (values.some((value) => value < 0)) return ['negative-values'];
      const parts = partsOf(marks, result.total);
      if (!parts) return ['all-masked'];
      return parts.length > MAX_PARTS[kind] ? ['too-many-slices'] : [];
    }
  }
}

const MESSAGES: Record<Exclude<ChartProblem, 'no-data'>, string> = {
  'all-masked': PROTECTED,
  'too-many-slices': 'Trop de parts pour cette forme de graphique',
  'no-comparison': 'Aucune comparaison disponible',
  'not-additive': 'Ces valeurs ne s’additionnent pas',
  'negative-values': 'Une valeur négative ne peut pas être une part',
  'not-ordered': 'Ces valeurs ne se suivent pas dans un ordre',
};
export const noData = (period: DataResult['period'] | null) =>
  period ? 'Aucune donnée pour cette période' : 'Aucune donnée';
// Far above any real figure, and low enough for a sum or a difference to stay finite.
const LIMIT = 1e300;
// The sentence that takes the place of the drawing, or null.
export function chartMessage(kind: ChartKind, result: DataResult): string | null {
  const problem = chartProblems(kind, result)[0];
  if (problem) return problem === 'no-data' ? noData(result.period) : MESSAGES[problem];
  const marks = marksOf(result);
  if (marks.some(({ value, previous }) => Math.max(Math.abs(value ?? 0), Math.abs(previous ?? 0)) > LIMIT))
    return 'Valeur trop grande pour être dessinée';
  // Nothing to share out, which is not a lack of data.
  const share = kind === 'donut' || kind === 'stacked-bar-100';
  if (share && partsOf(marks, result.total)?.every(({ weight }) => weight === 0)) return 'Total : 0';
  return null;
}
