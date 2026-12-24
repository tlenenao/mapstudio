import type { DataResult } from '../../schema/index.ts';
import { clean, type LegendItem } from '../draw.ts';
import { formatNumber } from '../numbers.ts';
import { type Mark, PROTECTED } from '../points.ts';

// How to write the values of a drawing.
export type Reading = {
  // The smallest difference that a written value shows.
  unit: number;
  format(value: number): string;
  // Written once above the drawing, except a percent sign, which stays beside each value.
  unitName: string;
  compared: string;
};
export function readingOf({ decimals, unit, compare }: DataResult): Reading {
  const name = clean(unit, 60);
  const sign = name === '%' ? name : '';
  return {
    unit: 10 ** -decimals,
    format: (value) => formatNumber(value, { decimals, unit: sign }),
    unitName: sign ? '' : name,
    compared: compare === 'previous-year' ? 'Année précédente' : 'Période précédente',
  };
}
export function notesOf(marks: readonly Mark[], reading: Reading, pair: boolean): LegendItem[] {
  const missing = marks.some(
    ({ value, previous, masked }) => !masked && (value === null || (pair && previous === null)),
  );
  const items: LegendItem[] = [];
  if (reading.unitName) items.push({ mark: 'none', label: `Unité : ${reading.unitName}` });
  if (pair)
    items.push({ mark: 'solid', label: 'Période affichée' }, { mark: 'hollow', label: reading.compared });
  if (marks.some(({ masked }) => masked)) items.push({ mark: 'hatch', label: PROTECTED });
  if (missing) items.push({ mark: 'cross', label: 'Non disponible' });
  return items;
}
