import type { FontFamily, RichText } from '../schema/index.ts';
import { COVERAGE } from './coverage.ts';
import { plainText } from './lines.ts';

const segmenter = new Intl.Segmenter('fr', { granularity: 'grapheme' });
// Drawn without a glyph of their own. The fonts have no U+202F: the browser draws half their space instead.
const DRAWN = /^[\p{Zs}\p{Cc}\p{Default_Ignorable_Code_Point}]$/u;

function covers(family: FontFamily, character: string): boolean {
  if (DRAWN.test(character)) return true;
  const code = character.codePointAt(0) as number;
  const ranges = COVERAGE[family];
  for (let i = 0; i < ranges.length; i += 2)
    if (code >= (ranges[i] as number) && code <= (ranges[i + 1] as number)) return true;
  return false;
}

// Characters that the font does not have, each once. Another font of the machine would draw them.
export function missingGlyphs(text: RichText, family: FontFamily): string[] {
  const characters = new Set(Array.from(segmenter.segment(plainText(text)), ({ segment }) => segment));
  // An accent typed after its letter is drawn as the accented letter.
  return [...characters].filter(
    (character) => ![...character.normalize('NFC')].every((c) => covers(family, c)),
  );
}
