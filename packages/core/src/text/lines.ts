import {
  type ComputedDocument,
  convert,
  type FrozenLayout,
  type FrozenLine,
  type FrozenParagraph,
  type Paragraph,
  type RichText,
  type TextRun,
  type TextStyle,
} from '../schema/index.ts';
import { typesetUnits } from './typeset.ts';
import { mapRuns, mergeRuns, sameMarks } from './units.ts';

// The first line of a list item is its bullet, on the baseline of the line that follows.
export const BULLET = '•';

// A word cut at the end of a line ends with a run of its own, "-", with the marks of the run before it. Within a
// line, neighbours with the same marks are one run: a hyphen that belongs to the text can never look the same.
const HYPHEN = '-';
function isCut(runs: readonly TextRun[], next: FrozenLine | undefined): boolean {
  const [before, last] = runs.slice(-2);
  return (
    next !== undefined &&
    before !== undefined &&
    last?.text === HYPHEN &&
    sameMarks(before, last) &&
    /[\p{L}\p{M}]$/u.test(before.text) &&
    /^\p{L}/u.test(next.runs[0]?.text ?? '')
  );
}
// Lines put end to end, words whole again.
const joinLines = (lines: readonly FrozenLine[]): TextRun[] =>
  lines.flatMap(({ runs }, i) => (isCut(runs, lines[i + 1]) ? runs.slice(0, -1) : runs));

const textOf = (runs: readonly TextRun[]) => runs.map((run) => run.text).join('');
export const plainText = (text: RichText): string => text.map(({ runs }) => textOf(runs)).join('\n');
// For a screen reader, which would read cut words in pieces.
export const readableText = ({ tag, lines }: Pick<FrozenParagraph, 'tag' | 'lines'>): string =>
  textOf(joinLines(tag === 'li' ? lines.slice(1) : lines));

const spelling = (runs: readonly TextRun[]) =>
  JSON.stringify(
    mergeRuns(runs, Number.POSITIVE_INFINITY).map((run) => [
      run.text,
      !!run.bold,
      !!run.italic,
      run.position ?? '',
    ]),
  );

const TOLERANCE_MM = 0.1;
// Saved lines come from outside. They must give the paragraph back, each in its own row and inside the frame.
export function canReuse(
  { height, lines }: Pick<FrozenParagraph, 'height' | 'lines'>,
  { kind, runs }: Paragraph,
  style: TextStyle,
  width: number,
): boolean {
  const isList = kind === 'bullet';
  const rows = isList ? lines.slice(1) : lines;
  const bullet = lines[0];
  if (isList && (bullet?.runs.length !== 1 || bullet.runs[0]?.text !== BULLET)) return false;
  const text = mapRuns(runs, typesetUnits).map((run) => ({
    ...run,
    text: run.text.replaceAll('\u00ad', ''),
  }));
  if (spelling(joinLines(rows)) !== spelling(text.filter((run) => run.text !== ''))) return false;
  const row = convert(style.size * style.lineHeight, 'pt', 'mm');
  const limit = width + TOLERANCE_MM;
  const fits = (line: FrozenLine, index: number) =>
    line.x >= 0 &&
    line.x <= limit &&
    line.wordSpacing >= 0 &&
    line.wordSpacing <= limit &&
    Math.abs(line.baseline - (index + 0.5) * row) <= row / 2;
  return (
    Math.abs(height - Math.max(1, rows.length) * row) <= TOLERANCE_MM &&
    rows.every(fits) &&
    (!isList || fits(bullet as FrozenLine, 0))
  );
}

// Largest number of paragraphs in the schema. Beyond it, the others are measured again.
const MAX_PARAGRAPHS = 2000;
// One entry for each key, to save next to the definition.
export function frozenLayoutOf(document: ComputedDocument): FrozenLayout {
  const paragraphs = document.pages
    .flatMap((page) => page.blocks)
    .flatMap(({ content }) => {
      if (content.kind === 'text') return content.paragraphs;
      return content.kind === 'drawing' ? content.caption : [];
    });
  const byKey = new Map(paragraphs.map(({ key, height, lines }) => [key, { key, height, lines }]));
  return { version: 1, paragraphs: [...byKey.values()].slice(0, MAX_PARAGRAPHS) };
}
