import french from 'hyphen/fr/index.js';
import type { TextRun } from '../schema/index.ts';
import { typesetUnits } from './typeset.ts';
import { mapRuns, type Units, wordsOf } from './units.ts';

const SOFT_HYPHEN = '\u00ad';
// Six letters or more. Not a name in capitals or with a capital inside, nor a word with its own soft hyphens.
// The longest French words have less than 30 letters, and the library keeps every word it is given.
// The words of a title that are wider than the column: any case, since they are cut anyway.
const WIDE_WORD = /^[A-Za-zÀ-ÖØ-öø-ÿŒœ]{6,40}$/;
const WORD = /^[A-ZÀ-ÖØ-ÞŒ]?[a-zß-öø-ÿœ]{5,39}$/;

// The soft hyphens of the author. Between two figures, the hyphen of a cut would read as a part of the number.
function cleanUnits(text: string): Units {
  const units = Array.from({ length: text.length }, (_, i) => text[i] as string);
  for (const { index } of text.matchAll(/(?<![\p{L}\p{M}])\u00ad|\u00ad(?!\p{L})/gu)) units[index] = '';
  return units;
}
function hyphenateUnits(text: string, cuts?: readonly number[]): Units {
  const units = cleanUnits(text);
  if (cuts?.length === 0) return units;
  for (const { start, end, literal } of wordsOf(text)) {
    const word = text.slice(start, end);
    if (literal || /[\d/]/.test(word)) continue;
    if (cuts) {
      const before = text.slice(0, start).replaceAll(SOFT_HYPHEN, '').length;
      const after = before + word.replaceAll(SOFT_HYPHEN, '').length;
      if (!cuts.some((cut) => cut > before && cut < after)) continue;
    }
    for (const { 0: letters, index } of word.matchAll(/[\p{L}\p{M}\u00ad]+/gu)) {
      const kept = Array.from({ length: letters.length }, (_, i) => start + index + i).filter(
        (at) => units[at] !== '',
      );
      const whole = kept.map((at) => text[at]).join('');
      if (!(cuts ? WIDE_WORD : WORD).test(whole)) continue;
      let next = 0;
      for (const part of french.hyphenateSync(whole, { hyphenChar: SOFT_HYPHEN, minWordLength: 6 })) {
        if (part === SOFT_HYPHEN) units[kept[next - 1] as number] += part;
        else next++;
      }
    }
  }
  return units;
}
// Marks where a word may be cut, with U+00AD.
export const hyphenate = (text: string): string => hyphenateUnits(text).join('');

// The runs of a paragraph as they are measured: typography, then hyphenation. `cuts`: only of the words that hold one
// of these positions, counted without soft hyphens.
export const prepare = (runs: readonly TextRun[], cuts?: readonly number[]): TextRun[] =>
  mapRuns(mapRuns(runs, typesetUnits), (text) => hyphenateUnits(text, cuts));
