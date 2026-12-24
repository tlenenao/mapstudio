import { type Units, wordsOf } from './units.ts';

const SPACE = '\u00a0';
const THIN = '\u202f';
// Not before a letter or an apostrophe: "en 2019 l'atelier".
const BEFORE_UNIT =
  /(?<=\d) (?=(?:[mcdk]?m[²³23]?|km\/h|ha|h|min|mn|s|[km]?g|t|[mch]?l|°C|(?:k|M|Md)?€|[kMGT]?Wh?)(?![\p{L}\p{N}'’]))/gu;
const AFTER_REFERENCE = /(?<=(?<![\p{L}\p{N}])(?:[nN]°|pp?\.)) (?=\d)/gu;
const AFTER_TITLE = /(?<=(?<![\p{L}\p{N}])(?:MM?\.|Mme)) (?=\p{Lu})/gu;

// "1 234 567", also after a year. "2024 125", a telephone number or an account number is not one number.
function thousandsIn(text: string): number[] {
  const spaces: number[] = [];
  for (const { 0: digits, index } of text.matchAll(/\d+(?:[ \u00a0\u202f]\d+)*/gu)) {
    if (/[\p{L}.,+]/u.test(text[index - 1] ?? '') || /\p{L}/u.test(text[index + digits.length] ?? ''))
      continue;
    const groups = digits.split(/[ \u00a0\u202f]/u);
    let at = index;
    if (/^(?:19|20)\d\d$/.test(groups[0] as string)) at += (groups.shift() as string).length + 1;
    if (!/^[1-9]\d{0,2}$/.test(groups[0] ?? '') || groups.slice(1).some((group) => group.length !== 3))
      continue;
    for (const group of groups.slice(0, -1)) {
      at += group.length;
      spaces.push(at++);
    }
  }
  return spaces;
}

// Straight quotes by pairs. One without its other half stays: it may be a mark of inches.
function quotePairs(text: string, isLiteral: (index: number) => boolean): [number, number][] {
  const pairs: [number, number][] = [];
  const open: number[] = [];
  // Several in a row play the same part: seen one by one, each would change with its neighbour.
  for (const { 0: quotes, index } of text.matchAll(/"+/gu)) {
    const [before, after] = [text[index - 1] ?? ' ', text[index + quotes.length] ?? ' '];
    const opens = /[\s([{«“‘'’\-–—/]/u.test(before) && /\S/u.test(after);
    if (!opens && !(/\S/u.test(before) && /[\s\p{P}]/u.test(after))) continue;
    for (let i = index; i < index + quotes.length; i++) {
      if (isLiteral(i)) continue;
      const start = opens ? undefined : open.pop();
      if (opens) open.push(i);
      else if (start !== undefined) pairs.push([start, i]);
    }
  }
  return pairs;
}

export function typesetUnits(raw: string): Units {
  // Same length. A tab would not have the same width on each side of a cut.
  const text = raw.replaceAll('\t', ' ').replace(/\r(?!\n)|[\u2028\u2029]/gu, '\n');
  const units = Array.from({ length: text.length }, (_, i) => text[i] as string);
  const literal = new Uint8Array(text.length);
  for (const word of wordsOf(text)) if (word.literal) literal.fill(1, word.start, word.end);
  const change = (pattern: RegExp, to: string) => {
    for (const { index } of text.matchAll(pattern)) if (!literal[index]) units[index] = to;
  };
  change(/\r/gu, '');
  change(/(?<=\p{L})'(?=[\p{L}\p{N}«“"])/gu, '’');
  change(/ (?=»|:(?:[\s\p{P}]|$))|(?<=«) /gu, SPACE);
  change(/ (?=[;!?](?:[\s\p{P}]|$))/gu, THIN);
  for (const pattern of [BEFORE_UNIT, AFTER_REFERENCE, AFTER_TITLE]) change(pattern, SPACE);
  change(/(?<=\d) (?=%(?![\p{L}\p{N}]))/gu, THIN);
  for (const at of thousandsIn(text)) if (units[at] === ' ') units[at] = THIN;
  for (const [start, end] of quotePairs(text, (i) => literal[i] === 1)) {
    units[start] = `«${SPACE}`;
    units[end] = `${SPACE}»`;
  }
  return units;
}
// French typography: spaces that do not break, apostrophes and quotation marks.
export const typeset = (text: string): string => typesetUnits(text).join('');
