import {
  type BlockType,
  type ComputedBlock,
  type ComputedPage,
  convert,
  type ExportOutput,
  FORMATS,
  type FrozenParagraph,
  pageOf,
  type Rect,
  remotePictureMap,
  type SvgNode,
  tooHeavyMap,
} from '@mapstudio/core';
import { type BlockProblem, type Composition, decorIdOf } from '../page/compose.ts';
import { stopsAtEdge } from '../page/edges.ts';
import { covers, shapeOf } from '../page/layers.ts';

// The others stop the export: something is missing on the page, or it would tell something false.
const WARNINGS: readonly BlockProblem['kind'][] = [
  'no-data',
  'annotation',
  'map-legend',
  'map-image',
  'missing-alt',
  'no-bleed',
];
// The page only shows a frame with their name: `contentOf`. The task that draws one changes its line.
const NOT_DRAWN: Record<BlockType, boolean> = {
  text: false,
  kpi: false,
  chart: false,
  map: false,
  table: false,
  pictogram: true,
  image: true,
  shape: false,
  qr: true,
};
// Each use of a map has its own file: the drawing in what is read, the PDF laid over the page in what is printed.
const WITH_SVG: readonly ExportOutput[] = ['svg', 'pdf-accessible'];
export const fileOf = (output: ExportOutput) => (WITH_SVG.includes(output) ? 'svg' : 'pdf');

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

/** What a screen reader would not be told: Chromium leaves out, without a word, what it does not paint. */
function unheard({ format, blocks }: ComputedPage, needsTitle: boolean): BlockProblem[] {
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
  const problems = blocks.flatMap((block): BlockProblem[] => {
    const { id, alt, content } = block;
    const texts = textsOf(block);
    // The end of the block hides them.
    const isCut = ({ y, height }: Rect) => y + height > block.rect.height + TOLERANCE;
    const lines = texts.flatMap(linesOf);
    const kinds: [boolean, BlockProblem['kind'], string?][] = [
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
  const isRead = blocks.some((block) =>
    [...textsOf(block).map(wordsOf), (block.content.kind !== 'text' && block.alt) || ''].some(isWritten),
  );
  const ofPage = !isRead
    ? 'nothing-to-read'
    : needsTitle && !titles.some(({ tag }) => tag === 'h1')
      ? 'no-title'
      : null;
  return ofPage ? [{ block: '', kind: ofPage, detail: '' }, ...problems] : problems;
}

/**
 * What stops the export of a page, and what the person should only know. From `composer.settled()`. `ofMaps`: what the
 * maps say of their print, whose files come later. Without it, a map without its file stops the export.
 */
export function preflight(
  { definition, document, problems: found }: Composition,
  output: ExportOutput,
  ofMaps?: readonly BlockProblem[],
): { blocking: BlockProblem[]; warnings: BlockProblem[] } {
  const file = fileOf(output);
  // A drawing keeps its place among the blocks: nothing is laid over the page.
  const problems = [...found, ...(ofMaps ?? [])].filter(
    ({ kind }) => file === 'pdf' || kind !== 'map-overlap',
  );
  const drawn = new Map(document.pages[0]?.blocks.map(({ id, content }) => [id, content]));
  const told = new Set(problems.filter(({ kind }) => !WARNINGS.includes(kind)).map(({ block }) => block));
  const undrawn = pageOf(definition).blocks.flatMap((block): BlockProblem[] => {
    const { id, type } = block;
    const content = drawn.get(id);
    if (!content || told.has(id)) return [];
    const isTyped = block.type === 'table' && block.data.from === 'table';
    if (NOT_DRAWN[type] || isTyped || (type === 'shape' && content.kind === 'drawing'))
      return [{ block: id, kind: 'not-drawn', detail: '' }];
    if (type !== 'map' || ofMaps) return [];
    return content.kind === 'map' && content.files[file] !== null
      ? []
      : [{ block: id, kind: 'missing-map', detail: '' }];
  });
  const [page] = document.pages;
  const isAccessible = output === 'pdf-accessible';
  const heavy = isAccessible ? tooHeavyMap(document) : null;
  const remote = isAccessible && !heavy ? remotePictureMap(document) : null;
  const atEdge =
    page && output === 'pdf-printer'
      ? page.blocks.filter((block) => stopsAtEdge(block, page.format, document.bleed))
      : [];
  // Otherwise, the file is called by its main title.
  const needsTitle = definition.title.mode === 'auto';
  const isTold = ({ block, kind }: BlockProblem) =>
    // A block that is not drawn yet is to be removed: nothing else to say.
    [...problems, ...undrawn].some(
      (other) => other.block === block && [kind, 'not-drawn'].includes(other.kind),
    );
  // What is around a map belongs to it, and is told once with it.
  const owners = new Map(pageOf(definition).blocks.map(({ id }) => [decorIdOf(id), id]));
  const ofSheet = [
    ...atEdge.map(({ id }): BlockProblem => ({ block: id, kind: 'no-bleed', detail: '' })),
    ...(isAccessible && page ? unheard(page, needsTitle) : []),
  ].map((problem) => ({ ...problem, block: owners.get(problem.block) ?? problem.block }));
  const isFirst = ({ block, kind, detail }: BlockProblem, i: number) =>
    i === ofSheet.findIndex((o) => o.block === block && o.kind === kind && o.detail === detail);
  const all = [
    ...problems,
    ...undrawn,
    ...(heavy ? [{ block: heavy, kind: 'heavy-map', detail: '' } as const] : []),
    ...(remote ? [{ block: remote, kind: 'remote-picture', detail: '' } as const] : []),
    ...ofSheet.filter((problem, i) => isFirst(problem, i) && !isTold(problem)),
  ];
  const isWarning = ({ kind }: BlockProblem) =>
    WARNINGS.includes(kind) && !(kind === 'missing-alt' && isAccessible);
  return { blocking: all.filter((problem) => !isWarning(problem)), warnings: all.filter(isWarning) };
}
