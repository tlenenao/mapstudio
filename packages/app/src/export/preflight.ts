import {
  type ComputedBlock,
  type ComputedPage,
  convert,
  type ExportOutput,
  FORMATS,
  type FrozenParagraph,
  PAGE_WARNINGS,
  type Rect,
  remotePictureMap,
  type SvgNode,
  tooHeavyMap,
} from '@mapstudio/core';
import { type DataBlock, dataBlocksOf } from '../data/bindings.ts';
import { nameOf } from '../editor/announce.ts';
import { type BlockProblem, type Composition, decorIdOf, letters } from '../page/compose.ts';
import { covers, shapeOf } from '../page/layers.ts';
import { stopsAtEdge } from '../page/stops.ts';
import { exportTexts } from '../texts/export.ts';

const WARNINGS: readonly BlockProblem['kind'][] = PAGE_WARNINGS;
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

const isRead = (block: ComputedBlock) =>
  [...textsOf(block).map(wordsOf), (block.content.kind !== 'text' && block.alt) || ''].some(isWritten);
const isMainTitle = (text: FrozenParagraph) => text.tag === 'h1' && isWritten(wordsOf(text));
/** What a screen reader would not be told: Chromium leaves out, without a word, what it does not paint. */
function unheard({ format, blocks }: ComputedPage): BlockProblem[] {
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
  return blocks.flatMap((block): BlockProblem[] => {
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
}

const wordsIn = ({ children }: SvgNode): string =>
  children.map((child) => (typeof child === 'string' ? child : wordsIn(child))).join('');
/** What the figures are, when the author wrote the words that would say it: a reader would take them for others. */
function unsaid({ definition, document, results }: Composition): BlockProblem[] {
  const all = dataBlocksOf(definition);
  const drawn = document.pages.flatMap(({ blocks }) => blocks);
  const sources = new Set(
    definition.pages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.type === 'text' && block.role === 'sources' ? [block.id] : [])),
    ),
  );
  const said = (blocks: readonly ComputedBlock[]) =>
    letters(
      blocks
        .flatMap((block) => [
          ...textsOf(block).map(wordsOf),
          block.content.kind === 'drawing' ? wordsIn(block.content.drawing) : '',
        ])
        .join(''),
    );
  const [onPage, cited] = [said(drawn), said(drawn.filter(({ id }) => sources.has(id)))];
  const resultOf = ({ id }: DataBlock) => {
    const data = results?.get(id);
    return data?.status === 'ready' ? data.loaded.result : undefined;
  };
  const say = exportTexts.problems;
  return all.flatMap((block) => {
    const result = resultOf(block);
    if (!result) return [];
    const { name, filter, source, points, totalMasked } = result;
    const isOwn = block.data.from === 'own';
    // Only one that gives its threshold to this layer: the catalogue has none there.
    const owner =
      !isOwn &&
      (totalMasked || points.some(({ value, members }) => value === null || members)) &&
      all.find((one) => one.data.from === 'own' && resultOf(one)?.source.label === source.label);
    return [
      ...(filter && !onPage.includes(letters(filter)) ? [say.unsaidFilter(filter)] : []),
      ...(isOwn && !cited.includes(letters(name)) ? [say.unsaidOwn(name)] : []),
      ...(owner ? [say.ownCause(nameOf(owner))] : []),
    ].map((detail): BlockProblem => ({ block: block.id, kind: 'annotation', detail }));
  });
}

/** The page alone, for a picture. `page`: from 0. */
export function onlyPage(composition: Composition, page: number): Composition {
  const { definition, document, problems } = composition;
  // It may have been removed since.
  const at = Math.min(page, document.pages.length - 1);
  const alone = <T>(pages: readonly T[]) => pages.slice(at, at + 1);
  if (document.pages.length === 1) return composition;
  const pages = alone(document.pages);
  const used = new Set(
    pages
      .flatMap(({ blocks }) => blocks)
      .flatMap(({ content }) =>
        content.kind === 'map'
          ? [content.files.pdf, content.files.svg]
          : content.kind === 'image'
            ? [content.file]
            : [],
      ),
  );
  return {
    ...composition,
    definition: { ...definition, pages: alone(definition.pages) },
    pages: alone(composition.pages),
    document: { ...document, pages, files: document.files.filter(({ id }) => used.has(id)) },
    problems: problems.filter((problem) => problem.page === undefined || problem.page === at + 1),
  };
}

/**
 * What stops the export of the pages, and what the person should only know. From `composer.settled()`. `ofMaps`: what the
 * maps say of their print, whose files come later. Without it, a map without its file stops the export.
 */
export function preflight(
  composition: Composition,
  output: ExportOutput,
  // This one alone.
  only?: string,
  ofMaps?: readonly BlockProblem[],
): { blocking: BlockProblem[]; warnings: BlockProblem[] } {
  const { definition, document, problems: composed } = composition;
  const file = fileOf(output);
  // A drawing keeps its place among the blocks: nothing is laid over the page.
  const problems = [...composed, ...unsaid(composition), ...(ofMaps ?? [])].filter(
    ({ kind }) => file === 'pdf' || kind !== 'map-overlap',
  );
  const { pages } = document;
  const drawn = new Map(pages.flatMap(({ blocks }) => blocks).map(({ id, content }) => [id, content]));
  const pageOfBlock = new Map(
    definition.pages.flatMap(({ blocks }, i) =>
      blocks.flatMap(({ id }) => [id, decorIdOf(id)].map((one) => [one, i + 1] as const)),
    ),
  );
  const reported = new Set(problems.filter(({ kind }) => !WARNINGS.includes(kind)).map(({ block }) => block));
  const written = definition.pages.flatMap(({ blocks }) => blocks);
  const undrawn = written.flatMap((block): BlockProblem[] => {
    const { id, type } = block;
    const content = drawn.get(id);
    if (!content || reported.has(id)) return [];
    if (type !== 'map' || ofMaps) return [];
    return content.kind === 'map' && content.files[file] !== null
      ? []
      : [{ block: id, kind: 'missing-map', detail: '' }];
  });
  const isAccessible = output === 'pdf-accessible';
  const heavy = isAccessible ? tooHeavyMap(document) : null;
  const remote = isAccessible && !heavy ? remotePictureMap(document) : null;
  const atEdge =
    output === 'pdf-printer'
      ? pages.flatMap(({ blocks, format }) =>
          blocks.filter((block) => stopsAtEdge(block, format, document.bleed)),
        )
      : [];
  // Not the number of a page.
  const own = pages
    .flatMap(({ blocks }) => blocks)
    .filter(({ id }) => pages.length === 1 || pageOfBlock.has(id));
  const ofDocument = !own.some(isRead)
    ? 'nothing-to-read'
    : // Otherwise, the file is called by its main title.
      definition.title.mode === 'auto' && !own.flatMap(textsOf).some(isMainTitle)
      ? 'no-title'
      : null;
  const heard: BlockProblem[] = isAccessible
    ? [
        ...(ofDocument ? [{ block: '', kind: ofDocument, detail: '' } as const] : []),
        ...pages.flatMap(unheard),
      ]
    : [];
  const isTold = ({ block, kind }: BlockProblem) =>
    [...problems, ...undrawn].some((other) => other.block === block && other.kind === kind);
  // What is around a map belongs to it, and is told once with it.
  const owners = new Map(written.map(({ id }) => [decorIdOf(id), id]));
  const ofSheet = [
    ...atEdge.map(({ id }): BlockProblem => ({ block: id, kind: 'no-bleed', detail: '' })),
    ...heard,
  ].map((problem) => ({ ...problem, block: owners.get(problem.block) ?? problem.block }));
  const isFirst = ({ block, kind, detail }: BlockProblem, i: number) =>
    i === ofSheet.findIndex((o) => o.block === block && o.kind === kind && o.detail === detail);
  const found: BlockProblem[] = [
    ...problems,
    ...undrawn,
    ...(heavy ? [{ block: heavy, kind: 'heavy-map', detail: '' } as const] : []),
    ...(remote ? [{ block: remote, kind: 'remote-picture', detail: '' } as const] : []),
    ...ofSheet.filter((problem, i) => isFirst(problem, i) && !isTold(problem)),
  ];
  const all = found.map((problem): BlockProblem => {
    const page = problem.page ?? pageOfBlock.get(problem.block);
    return pages.length > 1 && page ? { ...problem, page } : problem;
  });
  const isWarning = ({ kind }: BlockProblem) =>
    WARNINGS.includes(kind) && !(kind === 'missing-alt' && isAccessible);
  const told = only === undefined ? all : all.filter(({ block }) => block === only);
  return { blocking: told.filter((problem) => !isWarning(problem)), warnings: told.filter(isWarning) };
}
