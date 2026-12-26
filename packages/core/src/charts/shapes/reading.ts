import type { ChartOptions, DataResult } from '../../schema/index.ts';
import { clean, type LegendItem, type Pen, shorten, wrap } from '../draw.ts';
import { formatExact, formatNumber } from '../numbers.ts';
import type { Mark } from '../points.ts';

// How to write the values of a drawing.
export type Reading = {
  // The smallest difference that a written value shows.
  unit: number;
  format(value: number): string;
  // One that the author wrote.
  exact(value: number): string;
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
    exact: (value) => formatExact(value, { decimals, unit: sign }),
    unitName: sign ? '' : name,
    compared: compare === 'previous-year' ? 'Année précédente' : 'Période précédente',
  };
}
/** The ends of an axis are written as the author did: rounded, they would be false. */
export const withEnds = (
  reading: Reading,
  ends: Pick<ChartOptions['axis'], 'from' | 'to'> | null,
): Reading => {
  const isEnd = (value: number) => value === ends?.from || value === ends?.to;
  return { ...reading, format: (value) => (isEnd(value) ? reading.exact : reading.format)(value) };
};
/** The title of an axis, with the unit that it takes the place of. Once: the author may have written it. */
export const titleWith = (title: string, { unitName }: Reading): string =>
  unitName === '' || title.toLowerCase().includes(`(${unitName.toLowerCase()})`)
    ? title
    : `${title} (${unitName})`;
/** The same on these lines at most: a long title is cut before its unit, never the unit. */
export function titleIn(
  title: string,
  reading: Reading,
  width: number,
  lines: number,
  measure: Pen['measure'],
) {
  const { unitName } = reading;
  const full = titleWith(title, reading);
  const isWhole = (text: string) => wrap(text, width, lines, measure).join(' ') === text;
  if (unitName === '' || isWhole(full)) return full;
  const [unit, at] = [`(${unitName})`, title.toLowerCase().indexOf(`(${unitName.toLowerCase()})`)];
  // The author wrote it, maybe in the middle.
  const name = at < 0 ? title : clean(title.slice(0, at) + title.slice(at + unit.length));
  for (let room = lines * width - measure(unit); room > 0; room -= measure('n')) {
    const text = `${shorten(name, room, measure)} ${unit}`;
    if (!text.startsWith('…') && isWhole(text)) return text;
  }
  return full;
}
export function notesOf(marks: readonly Mark[], reading: Reading, pair: boolean): LegendItem[] {
  const missing = marks.some(({ value, previous }) => value === null || (pair && previous === null));
  const items: LegendItem[] = [];
  if (reading.unitName) items.push({ mark: 'none', label: `Unité : ${reading.unitName}` });
  if (pair)
    items.push({ mark: 'solid', label: 'Période affichée' }, { mark: 'hollow', label: reading.compared });
  if (missing) items.push({ mark: 'cross', label: 'Non disponible' });
  return items;
}
