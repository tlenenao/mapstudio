import { folioBlock } from '../document/index.ts';
import {
  type Block,
  type ComputedBlock,
  convert,
  FORMATS,
  type Format,
  type FrozenParagraph,
  type PageTheme,
  pageOf,
  type Rect,
  type SvgAttributes,
  type SvgNode,
} from '../schema/index.ts';
import type { CheckInput } from './check.ts';
import {
  apply,
  boxOf,
  cornersOf,
  isFilled,
  type Matrix,
  numbersOf,
  type Point,
  ringsOf,
  rotation,
  transformed,
  within,
} from './geometry.ts';

type Area = { kind: 'area'; color: string; rings: Point[][]; box: Rect };
export type Words = {
  kind: 'words';
  color: string;
  // Points.
  size: number;
  bold: boolean;
  // Around the ink. Of a label of a drawing, only the part that it covers for sure: nothing measures it here.
  corners: Point[];
};
// What a block paints, in its order, from its own top left corner.
type Drawn = {
  marks: (Area | Words)[];
  colors: Set<string>;
  // Around the frozen lines, as high as they were laid out.
  text: Rect | null;
  // Around everything that a drawing paints.
  drawing: Rect | null;
};
export type Item = {
  block: Block;
  shown: ComputedBlock;
  isFree: boolean;
  drawn: Drawn;
  toPage: Matrix;
  // Back from the page.
  toBlock: Matrix;
  // Its corners on the page, and the box around them.
  frame: Point[];
  frameBox: Rect;
  // On the page: around each line and each label, then convex outlines of what is seen.
  words: Point[][];
  wordBoxes: Rect[];
  outlines: Point[][];
  // Around them.
  box: Rect;
};
export type Scene = {
  input: CheckInput;
  theme: PageTheme;
  format: Format;
  items: readonly Item[];
  ranks: ReadonlyMap<string, number>;
};

// Shares of the size of a text: what its letters reach above and below the baseline, and their least width.
const ABOVE = 0.72;
const BELOW = 0.2;
const NARROWEST = 0.3;
const inkOf = (x: number, baseline: number, width: number, em: number): Point[] =>
  cornersOf({ x, y: baseline - ABOVE * em, width, height: (ABOVE + BELOW) * em });

function addText(drawn: Drawn, paragraphs: readonly FrozenParagraph[]): void {
  const boxes: Rect[] = [];
  for (const { style, y, height, lines } of paragraphs) {
    const em = convert(style.size, 'pt', 'mm');
    drawn.colors.add(style.color);
    // An empty paragraph has a height, but nothing to lose.
    if (lines.length > 0) boxes.push({ x: 0, y, width: 0, height });
    for (const { runs, x, baseline, width, wordSpacing } of lines) {
      const text = runs.map((run) => run.text).join('');
      if (text.trim() === '') continue;
      const spaces = wordSpacing === 0 ? 0 : (text.trimEnd().match(/[ \u00a0]/g)?.length ?? 0);
      const full = width + wordSpacing * spaces;
      boxes.push({ x, y, width: full, height });
      const bold = style.weight === 700 || runs.every((run) => run.bold);
      const corners = inkOf(x, y + baseline, full, em);
      drawn.marks.push({ kind: 'words', color: style.color, size: style.size, bold, corners });
    }
  }
  if (boxes.length > 0) drawn.text = boxOf(boxes.flatMap(cornersOf));
}

const SIDES = 16;
/** The outlines of a shape, without those of its children. */
export function ringsIn({ tag, attributes: a }: SvgNode): Point[][] {
  const { x = 0, y = 0, width = 0, height = 0, cx = 0, cy = 0, r = 0 } = a;
  if (tag === 'rect') return [cornersOf({ x, y, width, height })];
  if (tag === 'path') return ringsOf(a.d ?? '');
  if (tag === 'line')
    return [
      [
        [a.x1 ?? 0, a.y1 ?? 0],
        [a.x2 ?? 0, a.y2 ?? 0],
      ],
    ];
  if (tag !== 'circle') return [];
  return [
    Array.from({ length: SIDES }, (_, i): Point => {
      const angle = (i * 2 * Math.PI) / SIDES;
      return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
    }),
  ];
}

const isColor = (paint: string | undefined): paint is string => paint !== undefined && paint !== 'none';
function addDrawing(drawn: Drawn, root: SvgNode, frame: Rect, hasWords: boolean): void {
  const points: Point[] = [];
  const visit = ({ tag, attributes, children }: SvgNode, inherited: SvgAttributes, outer: Matrix) => {
    const own = { ...inherited, ...attributes };
    const matrix = attributes.transform ? transformed(outer, attributes.transform) : outer;
    const rings = ringsIn({ tag, attributes, children }).map((ring) =>
      ring.map((point) => apply(matrix, point)),
    );
    const { fill = '#000000', stroke, 'font-size': em = 0 } = own;
    if (rings.length > 0) {
      for (const ring of rings) for (const point of ring) points.push(point);
      if (isColor(stroke)) drawn.colors.add(stroke);
      if (isColor(fill) && tag !== 'line') {
        drawn.colors.add(fill);
        drawn.marks.push({ kind: 'area', color: fill, rings, box: boxOf(rings.flat()) });
      }
    }
    if (hasWords && (tag === 'text' || tag === 'tspan')) {
      const text = children
        .filter((child) => typeof child === 'string')
        .join('')
        .trim();
      if (text !== '' && isColor(fill)) {
        const width = text.length * NARROWEST * em;
        const before = { start: 0, middle: width / 2, end: width }[own['text-anchor'] ?? 'start'];
        const corners = inkOf((own.x ?? 0) - before, own.y ?? 0, width, em).map((point) =>
          apply(matrix, point),
        );
        const [a, b, c, d] = matrix;
        const size = convert(em * Math.sqrt(Math.abs(a * d - b * c)), 'mm', 'pt');
        drawn.colors.add(fill);
        points.push(...corners);
        drawn.marks.push({ kind: 'words', color: fill, size, bold: own['font-weight'] === 700, corners });
      }
    }
    for (const child of children) if (typeof child !== 'string') visit(child, own, matrix);
  };
  const [x = 0, y = 0, width = frame.width, height = frame.height] = numbersOf(root.attributes.viewBox ?? '');
  // As a browser does: whole, in the middle of its frame.
  const scale = Math.min(frame.width / width, frame.height / height);
  const [left, top] = [(frame.width - scale * width) / 2, (frame.height - scale * height) / 2];
  visit(root, {}, [scale, 0, 0, scale, frame.x + left - scale * x, frame.y + top - scale * y]);
  if (points.length > 0) drawn.drawing = boxOf(points);
}

// As PageView paints it: in the middle of its block, along the longer side.
const LINE = convert(1, 'pt', 'mm');
function frameOf({ rect: { width, height }, content }: ComputedBlock): Rect {
  if (content.kind !== 'shape' || content.shape !== 'line') return { x: 0, y: 0, width, height };
  return width >= height
    ? { x: 0, y: (height - LINE) / 2, width, height: LINE }
    : { x: (width - LINE) / 2, y: 0, width: LINE, height };
}

// Until they are drawn, the application writes the name of their type: nobody can correct it.
const WORDLESS: readonly Block['type'][] = ['image', 'pictogram', 'shape', 'qr'];

function drawnBy(shown: ComputedBlock, { type }: Block, isJudged: boolean): Drawn {
  const drawn: Drawn = { marks: [], colors: new Set(), text: null, drawing: null };
  const { content } = shown;
  if (content.kind === 'text') addText(drawn, content.paragraphs);
  if (content.kind === 'drawing' && isJudged) {
    // The band of a panel is behind its title.
    addDrawing(drawn, content.drawing, content.drawingRect, !WORDLESS.includes(type));
    addText(drawn, content.caption);
  }
  if (content.kind === 'shape' || content.kind === 'map') {
    const color = content.kind === 'map' ? content.background : content.fill;
    const box = frameOf(shown);
    drawn.marks.push({ kind: 'area', color, rings: [cornersOf(box)], box });
  }
  return drawn;
}

const needsData = (block: Block) =>
  block.type === 'kpi' ||
  block.type === 'chart' ||
  (block.type === 'table' && block.data.from === 'catalogue');

export function sceneOf(input: CheckInput): Scene {
  const { definition, document, results, page = 0 } = input;
  const blocks = new Map(pageOf(definition, page).blocks.map((block) => [block.id, block]));
  // Drawn last, and judged first: a free block that meets it is told, as over any other text.
  const folio = folioBlock(page + 1, document.pages.length);
  if (!blocks.has(folio.id)) blocks.set(folio.id, folio);
  const drawnBlocks = (document.pages[page]?.blocks ?? []).toSorted(
    (a, b) => Number(b.id === folio.id) - Number(a.id === folio.id),
  );
  const items = drawnBlocks.flatMap((shown): Item[] => {
    const block = blocks.get(shown.id);
    if (!block) return [];
    const { x, y, width, height } = shown.rect;
    const isJudged = !needsData(block) || results.has(block.id);
    const drawn = drawnBy(shown, block, isJudged);
    const middle: Point = [x + width / 2, y + height / 2];
    const toPage = transformed(rotation(shown.rotation, middle), `translate(${x} ${y})`);
    const toBlock = transformed([1, 0, 0, 1, -x, -y], `rotate(${-shown.rotation} ${middle})`);
    const onPage = (corners: readonly Point[]) => corners.map((point) => apply(toPage, point));
    const words = drawn.marks.flatMap((mark) => (mark.kind === 'words' ? [onPage(mark.corners)] : []));
    // The frame of a text is often much larger than its lines.
    const outlines = shown.content.kind === 'text' ? words : [onPage(cornersOf(frameOf(shown)))];
    const isFree = block.placement.mode === 'free';
    const frame = onPage(cornersOf({ x: 0, y: 0, width, height }));
    return [
      {
        ...{ block, shown, isFree, drawn, toPage, toBlock, frame, frameBox: boxOf(frame) },
        ...{ words, wordBoxes: words.map(boxOf), outlines, box: boxOf(outlines.flat()) },
      },
    ];
  });
  return {
    input,
    theme: document.theme,
    format: FORMATS[definition.parameters.format],
    items,
    ranks: new Map(items.map(({ block }, i) => [block.id, i])),
  };
}

export type Behind = { color: string; block: string | null } | { unknown: Block['type']; block: string };
// What nobody can know without the picture: the text on it is to be looked at.
const isUnknown = (block: Block) =>
  (block.type === 'image' && block.asset !== null) ||
  (block.type === 'map' && block.webmap !== null) ||
  (block.type === 'shape' && block.shape === 'rectangle' && block.paint.kind === 'pattern');

/** What is painted at this point of the page before the mark of rank `before` of the block of rank `rank`. */
export function behind({ items, theme }: Scene, rank: number, before: number, point: Point): Behind {
  for (let i = rank; i >= 0; i--) {
    const { block, shown, drawn, toBlock, frameBox } = items[i] as Item;
    // Nothing is painted out of its frame.
    if (i < rank && !within(frameBox, point)) continue;
    const local = apply(toBlock, point);
    const { width, height } = shown.rect;
    if (i < rank && !within({ x: 0, y: 0, width, height }, local)) continue;
    if (i < rank && isUnknown(block)) return { unknown: block.type, block: block.id };
    for (let m = i === rank ? before - 1 : drawn.marks.length - 1; m >= 0; m--) {
      const mark = drawn.marks[m];
      if (mark?.kind === 'area' && within(mark.box, local) && isFilled(mark.rings, local))
        return { color: mark.color, block: block.id };
    }
  }
  return { color: theme.colors.background, block: null };
}
