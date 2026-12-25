import type { Indicator, RichText } from '../schema/index.ts';
import { lineOf } from './summary.ts';

/** The definitions of the catalogue, one for each indicator: of two versions, the first one met. */
export function methodText(indicators: readonly Pick<Indicator, 'id' | 'name' | 'definition'>[]): RichText {
  const seen = new Set<string>();
  const notes = indicators.flatMap(({ id, name, definition }) => {
    if (seen.has(id)) return [];
    seen.add(id);
    return [lineOf({ text: name, bold: true }, { text: `\u00a0: ${definition}` })];
  });
  return notes.length === 0 ? [lineOf()] : notes;
}
