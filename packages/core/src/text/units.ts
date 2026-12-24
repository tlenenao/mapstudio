import type { TextRun } from '../schema/index.ts';

// What each UTF-16 unit of a text becomes: nothing is moved, and a paragraph is read whole whatever its runs.
export type Units = string[];

export function mapRuns(runs: readonly TextRun[], change: (text: string) => Units): TextRun[] {
  const units = change(runs.map((run) => run.text).join(''));
  let end = 0;
  return runs
    .map((run) => {
      const start = end;
      end += run.text.length;
      return { ...run, text: units.slice(start, end).join('') };
    })
    .filter((run) => run.text !== '');
}

export const sameMarks = (a: TextRun, b: TextRun): boolean =>
  !a.bold === !b.bold && !a.italic === !b.italic && a.position === b.position;

// Longest text of a run in the schema.
const MAX_RUN = 5000;
// Neighbours with the same marks become one run.
export function mergeRuns(runs: readonly TextRun[], longest = MAX_RUN): TextRun[] {
  const merged: TextRun[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (last && sameMarks(last, run) && last.text.length + run.text.length <= longest)
      merged[merged.length - 1] = { ...last, text: last.text + run.text };
    else merged.push(run);
  }
  return merged;
}

// Punctuation around a word, which does not belong to an address or a code.
const AROUND = new Set('("\'«»“”‘’[]),;:.!?…');
const ELISION = /^(?:[cdjlmnst]|(?:jus|lors|puis)?qu)['’]/i;
// An address, a file name or a piece of code: typography leaves it as it is.
const LITERAL = /:\/\/|^www\.|[@_=\\{}<>|`]|[\p{L}\p{N}]\.[\p{L}\p{N}]/u;

export type Word = { start: number; end: number; literal: boolean };
export function wordsOf(text: string): Word[] {
  return Array.from(text.matchAll(/\S+/gu), ({ 0: word, index }) => {
    let [start, end] = [index, index + word.length];
    // Loops: a regular expression would take a quadratic time.
    while (start < end && AROUND.has(text[start] as string)) start++;
    while (start < end && AROUND.has(text[end - 1] as string)) end--;
    start += ELISION.exec(text.slice(start, Math.min(end, start + 8)))?.[0].length ?? 0;
    return { start, end, literal: LITERAL.test(text.slice(start, end)) };
  });
}
