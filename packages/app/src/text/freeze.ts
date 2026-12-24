import {
  BULLET,
  canReuse,
  convert,
  type FrozenLayout,
  type FrozenLine,
  type FrozenParagraph,
  frozenLayoutSchema,
  type MeasureText,
  type PageTheme,
  type Paragraph,
  prepare,
  type RichText,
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
const BULLET_INDENT = 1.2;
const GAP = 0.6;
const LIST_GAP = 0.2;
// In characters of text: about a hundred versions of a full page.
const CACHE_LIMIT = 2_000_000;

// A ten-thousandth of a millimetre. `+ 0`: no negative zero.
const round = (value: number) => Math.round(value * 10_000) / 10_000 + 0;
const em = ({ size }: TextStyle) => convert(size, 'pt', 'mm');

const cutsWord = (line: readonly TextRun[], next: readonly TextRun[] | undefined) =>
  /\p{L}$/u.test(line.at(-1)?.text ?? '') && /^\p{L}/u.test(next?.[0]?.text ?? '');

type Broken = Pick<FrozenParagraph, 'height' | 'lines'>;
function breakParagraph(
  ruler: Ruler,
  { kind, align, runs }: Paragraph,
  style: TextStyle,
  width: number,
): Broken {
  const indent = kind === 'bullet' ? BULLET_INDENT * em(style) : 0;
  const column = Math.max(0, width - indent);
  const row = em(style) * style.lineHeight;
  const baseline = (index: number) => round((index + 0.5) * row + ruler.baselineOf(style.family) * em(style));
  const isTitle = style.weight === 700;
  // A title is hyphenated only if one of its words is wider than the column.
  let measured = ruler.lines(prepare(runs, !isTitle), style, column);
  if (isTitle && measured.some(({ runs: line }, l) => cutsWord(line, measured[l + 1]?.runs)))
    measured = ruler.lines(prepare(runs), style, column);
  const lines = measured.map(({ runs: line, width: natural }, i): FrozenLine => {
    const text = trimEnd(line)
      .map((run) => run.text)
      .join('');
    const ends = i === measured.length - 1 || line.at(-1)?.text.endsWith('\n');
    // Those that `word-spacing` widens. The narrow space keeps its width.
    const spaces = text.match(/[ \u00a0]/g)?.length ?? 0;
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

// Waits for the fonts. `saved`: the lines saved with the page, used as they are while they give its text back, even
// after an update of the browser or of the fonts (ADR-32, ADR-68).
export async function createMeasurer(host: HTMLElement, saved: FrozenLayout | null): Promise<Measurer> {
  await loadFonts();
  const ruler = createRuler(host);
  // Saved lines come from outside.
  const layout = frozenLayoutSchema.safeParse(saved);
  const reusable = new Map(layout.success ? layout.data.paragraphs.map((entry) => [entry.key, entry]) : []);
  const cache = createCache<FrozenParagraph>(CACHE_LIMIT);

  async function freeze({ text, role, width, theme, body }: TextInput): Promise<readonly FrozenParagraph[]> {
    const paragraphs: FrozenParagraph[] = [];
    for (const paragraph of text) {
      const { tag, style } = styleOf(role, paragraph.kind, theme, body);
      const before = paragraphs.at(-1);
      const gap = (tag === 'li' && before?.tag === 'li' ? LIST_GAP : GAP) * em(style);
      const y = before ? round(before.y + before.height + gap) : 0;
      // The whole text rather than its fingerprint, which two texts may share.
      const identity = `${tag} ${textIdentity(paragraph, style, width)}`;
      const place = `${y} ${identity}`;
      const known = () => cache.get(place) ?? cache.get(identity);
      const key = textKey(paragraph, style, width);
      const entry = reusable.get(key);
      let found: Broken | undefined =
        known() ?? (entry && canReuse(entry, paragraph, style, width) ? entry : undefined);
      if (!found) {
        await scheduler.yield();
        // Another call may have measured it in the meantime.
        found = known() ?? breakParagraph(ruler, paragraph, style, width);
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
  return { freeze, measureText: createMeasureText() };
}

// Height of a block of text, in millimetres.
export function heightOf(paragraphs: readonly FrozenParagraph[]): number {
  const last = paragraphs.at(-1);
  return last ? last.y + last.height : 0;
}
