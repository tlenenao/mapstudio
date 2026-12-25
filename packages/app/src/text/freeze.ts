import {
  BULLET,
  canReuse,
  convert,
  type FrozenLayout,
  type FrozenLine,
  type FrozenParagraph,
  indentOf,
  isHeading,
  type MeasureText,
  type PageTheme,
  type Paragraph,
  prepare,
  type RichText,
  savedLines,
  spacesIn,
  styleOf,
  type TextRole,
  type TextRun,
  type TextStyle,
  textIdentity,
  textKey,
} from '@mapstudio/core';
import { createCache } from './cache.ts';
import { createMeasureText, createRuler, loadFonts, type Ruler, trimEnd } from './measure.ts';

export type TextInput = { text: RichText; role: TextRole; width: number; theme: PageTheme; body: number };
export type Measurer = {
  // Gives the page a chance to answer between two paragraphs. A text already seen is never measured again.
  freeze(input: TextInput): Promise<readonly FrozenParagraph[]>;
  // The size is used as it is, already rounded by the charts.
  measureText: MeasureText;
};

// Share of the font size.
const GAP = 0.6;
const LIST_GAP = 0.2;
// In characters of text: about a hundred versions of a full page.
const CACHE_LIMIT = 2_000_000;

// A ten-thousandth of a millimetre. `+ 0`: no negative zero.
const round = (value: number) => Math.round(value * 10_000) / 10_000 + 0;
const em = ({ size }: TextStyle) => convert(size, 'pt', 'mm');

// Where a word goes on in the next line without a hyphen: it is wider than the column.
function cutsOf(lines: readonly { runs: readonly TextRun[] }[]): number[] {
  const texts = lines.map(({ runs }) => runs.map((run) => run.text).join(''));
  let end = 0;
  return texts.flatMap((text, i) => {
    // The hyphen of a cut is not in the text.
    end += text.length - (lines[i]?.runs.at(-1)?.text === '-' ? 1 : 0);
    return /[\p{L}\p{M}]$/u.test(text) && /^\p{L}/u.test(texts[i + 1] ?? '') ? [end] : [];
  });
}

type Broken = Pick<FrozenParagraph, 'height' | 'lines'>;
function breakParagraph(
  ruler: Ruler,
  { kind, align, runs }: Paragraph,
  style: TextStyle,
  width: number,
  isTitle: boolean,
): Broken {
  const indent = indentOf(kind, style);
  const column = Math.max(0, width - indent);
  const row = em(style) * style.lineHeight;
  const baseline = (index: number) => round((index + 0.5) * row + ruler.baselineOf(style.family) * em(style));
  // In a title, only the words wider than the column are hyphenated.
  let measured = ruler.lines(prepare(runs, isTitle ? [] : undefined), style, column);
  const cuts = isTitle ? cutsOf(measured) : [];
  if (cuts.length > 0) measured = ruler.lines(prepare(runs, cuts), style, column);
  const lines = measured.map(({ runs: line, width: natural }, i): FrozenLine => {
    const ends = i === measured.length - 1 || line.at(-1)?.text.endsWith('\n');
    const spaces = spacesIn(line);
    const free = Math.max(0, column - natural);
    const shift = align === 'center' ? free / 2 : align === 'right' ? free : 0;
    return {
      runs: line,
      x: round(indent + shift),
      width: round(natural),
      baseline: baseline(i),
      wordSpacing: align === 'justify' && !ends && spaces > 0 ? round(free / spaces) : 0,
    };
  });
  if (kind === 'bullet') {
    const [bullet] = ruler.lines([{ text: BULLET }], style, indent);
    lines.unshift({
      runs: [{ text: BULLET }],
      x: 0,
      width: round(bullet?.width ?? 0),
      baseline: baseline(0),
      wordSpacing: 0,
    });
  }
  return { height: round(Math.max(1, measured.length) * row), lines };
}

// Size of superscripts and subscripts, as in frozen-text.module.css.
const RAISED = 0.65;
// Whether a saved line may be as narrow as it says: a false width would draw it over the next block. Adding up the runs
// ignores kerning between them, and the font may have changed since: a tenth and one letter are left.
function isWideEnough({ runs, width }: FrozenLine, style: TextStyle, measureText: MeasureText): boolean {
  const { family, size, weight } = style;
  const natural = trimEnd(runs).reduce(
    (sum, { text, bold, position }) =>
      sum + measureText(text, { family, size: position ? size * RAISED : size, weight: bold ? 700 : weight }),
    0,
  );
  return natural * 0.9 - em(style) <= width;
}

// Waits for the fonts. `saved`: the lines saved with the page, used as they are while they give its text back, even
// after an update of the browser or of the fonts (ADR-32, ADR-68).
export async function createMeasurer(host: HTMLElement, saved: FrozenLayout | null): Promise<Measurer> {
  await loadFonts();
  const ruler = createRuler(host);
  const measureText = createMeasureText();
  const reusable = savedLines(saved);
  const cache = createCache<FrozenParagraph>(CACHE_LIMIT);

  async function freeze({ text, role, width, theme, body }: TextInput): Promise<readonly FrozenParagraph[]> {
    const paragraphs: FrozenParagraph[] = [];
    for (const paragraph of text) {
      const { tag, style } = styleOf(role, paragraph.kind, theme, body);
      const isTitle = isHeading(role, paragraph.kind) || style.weight === 700;
      const before = paragraphs.at(-1);
      const gap = (tag === 'li' && before?.tag === 'li' ? LIST_GAP : GAP) * em(style);
      const y = before ? round(before.y + before.height + gap) : 0;
      // The whole text rather than its fingerprint, which two texts may share.
      const identity = `${tag} ${textIdentity(paragraph, style, width)}`;
      const place = `${y} ${identity}`;
      const known = () => cache.get(place) ?? cache.get(identity);
      const key = textKey(paragraph, style, width);
      let found: Broken | undefined = known();
      if (!found) {
        await scheduler.yield();
        const entry = reusable.get(key);
        const isSafe =
          entry &&
          canReuse(entry, paragraph, style, width) &&
          entry.lines.every((line) => isWideEnough(line, style, measureText));
        // Another call may have measured it in the meantime.
        found = known() ?? (isSafe ? entry : breakParagraph(ruler, paragraph, style, width, isTitle));
      }
      let frozen = cache.get(place);
      if (!frozen) {
        frozen = { tag, style, y, height: found.height, lines: found.lines, key };
        cache.set(identity, frozen, identity.length);
        cache.set(place, frozen, place.length);
      }
      paragraphs.push(frozen);
    }
    return paragraphs;
  }
  return { freeze, measureText };
}

// Height of a block of text, in millimetres.
export function heightOf(paragraphs: readonly FrozenParagraph[]): number {
  const last = paragraphs.at(-1);
  return last ? last.y + last.height : 0;
}
