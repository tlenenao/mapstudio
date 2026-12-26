import {
  bounded,
  type ComputedDocument,
  convert,
  type Definition,
  type FrozenLayout,
  type FrozenLine,
  type FrozenParagraph,
  frozenParagraphSchema,
  type Paragraph,
  type RichText,
  type TextRun,
  type TextStyle,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { typesetUnits } from './typeset.ts';
import { mapRuns, mergeRuns, sameMarks } from './units.ts';

// The first line of a list item is its bullet, on the baseline of the line that follows.
export const BULLET = '•';

// A word cut at the end of a line ends with a run of its own, "-", with the marks of the run before it. Within a
// line, neighbours with the same marks are one run: a hyphen that belongs to the text can never look the same.
const HYPHEN = '-';
export function isCut(runs: readonly TextRun[], next: FrozenLine | undefined): boolean {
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
/**
 * The runs of a line as they are drawn: the spaces at its end go with the run before them, whatever their marks. Alone,
 * they can be wholly outside the frame of the text: Chromium then leaves them out of a PDF, and their tag with them.
 */
export function drawnRuns(runs: readonly TextRun[]): TextRun[] {
  const drawn = [...runs];
  while (drawn.length > 1 && drawn.at(-1)?.text.trim() === '') {
    const { text } = drawn.pop() as TextRun;
    const before = drawn.pop() as TextRun;
    drawn.push({ ...before, text: before.text + text });
  }
  return drawn;
}
// Lines put end to end, words whole again.
const joinLines = (lines: readonly FrozenLine[]): TextRun[] =>
  lines.flatMap(({ runs }, i) => (isCut(runs, lines[i + 1]) ? runs.slice(0, -1) : runs));

const textOf = (runs: readonly TextRun[]) => runs.map((run) => run.text).join('');
export const plainText = (text: RichText): string => text.map(({ runs }) => textOf(runs)).join('\n');
// For a screen reader, which would read cut words in pieces.
export const readableText = ({ tag, lines }: Pick<FrozenParagraph, 'tag' | 'lines'>): string =>
  textOf(joinLines(tag === 'li' ? lines.slice(1) : lines));

/** The runs of the author as their lines give them back. */
const shownRuns = (runs: readonly TextRun[]): TextRun[] =>
  mapRuns(runs, typesetUnits).map((run) => ({ ...run, text: run.text.replaceAll('\u00ad', '') }));

const spelling = (runs: readonly TextRun[]) =>
  JSON.stringify(
    mergeRuns(runs, Number.POSITIVE_INFINITY).map((run) => [
      run.text,
      !!run.bold,
      !!run.italic,
      run.position ?? '',
    ]),
  );

// Share of the font size.
const BULLET_INDENT = 1.2;
export const indentOf = (kind: Paragraph['kind'], { size }: TextStyle): number =>
  kind === 'bullet' ? BULLET_INDENT * convert(size, 'pt', 'mm') : 0;
// Those that `word-spacing` widens, not at the end of the line. The narrow space keeps its width.
export const spacesIn = (runs: readonly TextRun[]): number =>
  textOf(runs)
    .trimEnd()
    .match(/[ \u00a0]/g)?.length ?? 0;

const TOLERANCE_MM = 0.1;
const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE_MM;
// Saved lines come from outside. They must give the paragraph back, each in its own row and inside the frame.
// The widths are not measured: a false one moves a centred or right-aligned line.
export function canReuse(
  { height, lines }: Pick<FrozenParagraph, 'height' | 'lines'>,
  { kind, align, runs }: Paragraph,
  style: TextStyle,
  width: number,
): boolean {
  const bullet = kind === 'bullet' ? lines[0] : undefined;
  const rows = kind === 'bullet' ? lines.slice(1) : lines;
  const text = shownRuns(runs);
  if (spelling(joinLines(rows)) !== spelling(text.filter((run) => run.text !== ''))) return false;
  const em = convert(style.size, 'pt', 'mm');
  const row = em * style.lineHeight;
  if (!near(height, Math.max(1, rows.length) * row)) return false;
  const baseline = (rows[0] ?? bullet)?.baseline ?? 0;
  if (lines.length > 0 && Math.abs(baseline - row / 2) > row / 2) return false;
  if (kind === 'bullet') {
    if (bullet?.runs.length !== 1 || bullet.runs[0]?.text !== BULLET) return false;
    if (!near(bullet.x, 0) || !near(bullet.baseline, baseline) || bullet.wordSpacing !== 0) return false;
  }
  const indent = indentOf(kind, style);
  const column = Math.max(0, width - indent);
  return rows.every((line, index) => {
    const free = column - line.width - line.wordSpacing * spacesIn(line.runs);
    const shift = align === 'center' ? free / 2 : align === 'right' ? free : 0;
    return (
      !textOf(line.runs).slice(0, -1).includes('\n') &&
      (align === 'justify' ? line.wordSpacing >= 0 : line.wordSpacing === 0) &&
      near(line.x, indent + Math.max(0, shift)) &&
      near(line.baseline, baseline + index * row) &&
      // The browser itself lets a character wider than its column, or a cut that loses its kerning, go a little over.
      // ponytail: Arabic letters, which widen when cut, may go further. They are then measured again.
      free >= (line.wordSpacing === 0 ? -3 * em : -TOLERANCE_MM)
    );
  });
}

const layoutSchema = bounded(z.object({ version: z.literal(1), paragraphs: z.array(z.unknown()) }));
const entrySchema = frozenParagraphSchema.pick({ key: true, height: true, lines: true });
// The saved lines by key. An entry that cannot be read is left out: its paragraph is measured again.
export function savedLines(saved: unknown): Map<string, FrozenLayout['paragraphs'][number]> {
  const layout = layoutSchema.safeParse(saved);
  const entries = (layout.data?.paragraphs ?? []).flatMap((entry) => entrySchema.safeParse(entry).data ?? []);
  return new Map(entries.map((entry) => [entry.key, entry]));
}

// Largest number of paragraphs in the schema. Beyond it, the others are measured again.
const MAX_PARAGRAPHS = 2000;
/**
 * Of saved lines, those of the texts that the definition itself holds. The page writes the others from the data, with
 * the rights of one person: other people who read the infographic must not find them here.
 */
export function authoredLayout({ pages }: Definition, layout: FrozenLayout): FrozenLayout {
  const authored = new Set(
    pages
      .flatMap(({ blocks }) => blocks)
      .flatMap((block) => {
        if (block.type === 'text') return block.text.map(({ runs }) => textOf(shownRuns(runs)));
        return 'title' in block && block.title ? textOf(shownRuns([{ text: block.title }])) : [];
      }),
  );
  const paragraphs = layout.paragraphs.filter(({ lines }) => {
    const isItem = lines[0]?.runs.length === 1 && lines[0].runs[0]?.text === BULLET;
    return (
      authored.has(textOf(joinLines(lines))) || (isItem && authored.has(textOf(joinLines(lines.slice(1)))))
    );
  });
  return { ...layout, paragraphs };
}
// One entry for each key, to save next to the definition that was composed.
export function frozenLayoutOf(document: ComputedDocument, definition: Definition): FrozenLayout {
  const paragraphs = document.pages
    .flatMap((page) => page.blocks)
    .flatMap(({ content }) => {
      if (content.kind === 'text') return content.paragraphs;
      if (content.kind !== 'drawing') return [];
      // Its title alone. Always aligned to the left: only its panel moves it, and may change.
      return content.caption.flatMap(({ lines, ...caption }) =>
        caption.tag === 'p' ? [] : [{ ...caption, lines: lines.map((line) => ({ ...line, x: 0 })) }],
      );
    });
  const byKey = new Map(paragraphs.map(({ key, height, lines }) => [key, { key, height, lines }]));
  const { paragraphs: authored } = authoredLayout(definition, {
    version: 1,
    paragraphs: [...byKey.values()],
  });
  return { version: 1, paragraphs: authored.slice(0, MAX_PARAGRAPHS) };
}
