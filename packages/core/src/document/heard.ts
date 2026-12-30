import type {
  ComputedBlock,
  ComputedPage,
  Definition,
  FrozenParagraph,
  Rect,
  SvgNode,
} from '../schema/index.ts';
import { convert, FORMATS } from '../schema/index.ts';
import { covers, shapeOf } from './shapes.ts';

/** `block`: '' for the file itself. `detail`: `text` for words that are off the sheet. */
export type Unheard = {
  block: string;
  kind:
    | 'nothing-to-read'
    | 'no-title'
    | 'missing-alt'
    | 'empty-drawing'
    | 'too-long'
    | 'off-sheet'
    | 'title-order'
    | 'blank-title';
  detail: string;
};

const isWritten = (text: string) => /\S/.test(text);
const wordsOf = ({ lines }: FrozenParagraph) =>
  lines.flatMap(({ runs }) => runs.map(({ text }) => text)).join('');
const textsOf = ({ content }: ComputedBlock) =>
  content.kind === 'text' ? content.paragraphs : content.kind === 'drawing' ? content.caption : [];
const paints = ({ tag, children }: SvgNode): boolean =>
  !['svg', 'g', 'text', 'tspan'].includes(tag) ||
  children.some((child) => (typeof child === 'string' ? isWritten(child) : paints(child)));

// Too little to lose a letter.
const TOLERANCE = 0.1;
/** Whether a rectangle of a block, which turns with it, is wholly on the sheet. */
function isInside(
  { rect, rotation }: ComputedBlock,
  { x, y, width, height }: Rect,
  format: ComputedPage['format'],
) {
  const angle = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const sheet = FORMATS[format];
  return [x, x + width].every((left) =>
    [y, y + height].every((top) => {
      const [dx, dy] = [left - rect.width / 2, top - rect.height / 2];
      const [px, py] = [
        rect.x + rect.width / 2 + dx * cos - dy * sin,
        rect.y + rect.height / 2 + dx * sin + dy * cos,
      ];
      return (
        Math.min(px, py) >= -TOLERANCE && px <= sheet.width + TOLERANCE && py <= sheet.height + TOLERANCE
      );
    }),
  );
}
// The capitals and the tails of the letters: about these shares of the size, in both families.
const linesOf = ({ style, y, lines }: FrozenParagraph): Rect[] => {
  const size = convert(style.size, 'pt', 'mm');
  return lines
    .filter(({ runs }) => runs.some(({ text }) => isWritten(text)))
    .map(({ x, width, baseline }) => ({ x, y: y + baseline - 0.7 * size, width, height: 0.9 * size }));
};

const isRead = (block: ComputedBlock) =>
  [...textsOf(block).map(wordsOf), (block.content.kind !== 'text' && block.alt) || ''].some(isWritten);
const isMainTitle = (text: FrozenParagraph) => text.tag === 'h1' && isWritten(wordsOf(text));
function unheard({ format, blocks }: ComputedPage): Unheard[] {
  const { width, height } = FORMATS[format];
  const sheet = shapeOf({
    ...{ rect: { x: 0, y: 0, width, height }, rotation: 0 },
    content: { kind: 'shape', shape: 'rectangle', fill: '#ffffff' },
  });
  const titles = blocks.flatMap((block) =>
    textsOf(block)
      .filter((text) => /^h\d$/.test(text.tag) && isWritten(wordsOf(text)))
      .map(({ tag }) => ({ block: block.id, tag })),
  );
  const isLate = titles.some(({ tag }) => tag === 'h1') && titles[0]?.tag !== 'h1';
  return blocks.flatMap((block): Unheard[] => {
    const { id, alt, content } = block;
    const texts = textsOf(block);
    // The end of the block hides them.
    const isCut = ({ y, height }: Rect) => y + height > block.rect.height + TOLERANCE;
    const lines = texts.flatMap(linesOf);
    const kinds: [boolean, Unheard['kind'], string?][] = [
      [content.kind !== 'text' && alt !== null && !isWritten(alt), 'missing-alt'],
      [content.kind === 'drawing' && alt !== null && !paints(content.drawing), 'empty-drawing'],
      [lines.some(isCut), 'too-long'],
      [lines.some((line) => !isCut(line) && !isInside(block, line, format)), 'off-sheet', 'text'],
      [
        // A drawing holds words too.
        content.kind === 'drawing'
          ? !isInside(block, content.drawingRect, format)
          : content.kind !== 'text' && alt !== null && !covers(shapeOf(block), sheet),
        'off-sheet',
      ],
      [isLate && titles[0]?.block === id, 'title-order'],
      // An empty one, or a line break, is not in the file.
      [
        texts.some((text) => text.tag.startsWith('h') && /^\s*[^\S\n]\s*$/.test(wordsOf(text))),
        'blank-title',
      ],
    ];
    return kinds.flatMap(([is, kind, detail = '']) => (is ? [{ block: id, kind, detail }] : []));
  });
}

/**
 * What a screen reader would not be told: Chromium leaves out, without a word, what it does not paint. The editor and
 * the long jobs refuse an accessible PDF for it. `own`: without what is only the number of a page.
 */
export function unheardIn(
  { title }: Pick<Definition, 'title'>,
  pages: readonly ComputedPage[],
  own: readonly ComputedBlock[] = pages.flatMap(({ blocks }) => blocks),
): Unheard[] {
  const ofFile = !own.some(isRead)
    ? 'nothing-to-read'
    : // Otherwise, the file is called by its main title.
      title.mode === 'auto' && !own.flatMap(textsOf).some(isMainTitle)
      ? 'no-title'
      : null;
  return [...(ofFile ? [{ block: '', kind: ofFile, detail: '' } as const] : []), ...pages.flatMap(unheard)];
}
