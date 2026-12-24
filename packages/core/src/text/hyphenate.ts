import french from 'hyphen/fr/index.js';
import type { TextRun } from '../schema/index.ts';
import { typesetUnits } from './typeset.ts';
import { mapRuns, type Units, wordsOf } from './units.ts';

const SOFT_HYPHEN = '\u00ad';
// Six letters or more. Not a name in capitals or with a capital inside, nor a word with its own soft hyphens.
// The longest French words have less than 30 letters, and the library keeps every word it is given.
const WORD = /^[A-ZÀ-ÖØ-ÞŒ]?[a-zß-öø-ÿœ]{5,39}$/;

// The soft hyphens of the author. Between two figures, the hyphen of a cut would read as a part of the number.
function cleanUnits(text: string): Units {
  const units = Array.from({ length: text.length }, (_, i) => text[i] as string);
  for (const { index } of text.matchAll(/(?<![\p{L}\p{M}])\u00ad|\u00ad(?!\p{L})/gu)) units[index] = '';
  return units;
}
function hyphenateUnits(text: string): Units {
  const units = cleanUnits(text);
  for (const { start, end, literal } of wordsOf(text)) {
    const word = text.slice(start, end);
    if (literal || /[\d/]/.test(word)) continue;
    for (const { 0: letters, index } of word.matchAll(/[\p{L}\p{M}\u00ad]+/gu)) {
      const kept = Array.from({ length: letters.length }, (_, i) => start + index + i).filter(
        (at) => units[at] !== '',
      );
      const whole = kept.map((at) => text[at]).join('');
      if (!WORD.test(whole)) continue;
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

// The runs of a paragraph as they are measured: typography, then hyphenation if asked for.
export function prepare(runs: readonly TextRun[], hyphens = true): TextRun[] {
  const typed = mapRuns(runs, typesetUnits);
  return mapRuns(typed, hyphens ? hyphenateUnits : cleanUnits);
}
