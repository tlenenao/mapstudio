import {
  type ExportOutput,
  isPageWarning,
  remotePictureMap,
  type SvgNode,
  tooHeavyMap,
  unheardIn,
} from '@mapstudio/core';
import { dataBlocksOf } from '../data/bindings.ts';
import {
  type BlockProblem,
  type Composition,
  citedIn,
  decorIdOf,
  isCited,
  letters,
  textOf,
} from '../page/compose.ts';
import { stopsAtEdge } from '../page/stops.ts';
import { exportTexts } from '../texts/export.ts';

// Each use of a map has its own file: the drawing in what is read, the PDF laid over the page in what is printed.
const WITH_SVG: readonly ExportOutput[] = ['svg', 'pdf-accessible'];
export const fileOf = (output: ExportOutput) => (WITH_SVG.includes(output) ? 'svg' : 'pdf');

const wordsIn = ({ children }: SvgNode): string =>
  children.map((child) => (typeof child === 'string' ? child : wordsIn(child))).join('');
/** What the figures are, when the author wrote the words that would say it: a reader would take them for others. */
function unsaid({ definition, document, results }: Composition, only?: string): BlockProblem[] {
  const drawn = document.pages.flatMap(({ blocks }) => blocks);
  // A block alone in its file leaves the sources behind.
  const cited = only ? [] : definition.pages.flatMap((page) => citedIn(page, drawn));
  // By the block itself, whatever the others say.
  const isSaid = (words: string, id: string) =>
    isCited(
      words,
      drawn.flatMap((block) => {
        const { content } = block;
        if (block.id !== id) return [];
        if (content.kind === 'text') return letters(textOf(content.paragraphs));
        return content.kind === 'drawing' ? letters(textOf(content.caption) + wordsIn(content.drawing)) : [];
      }),
    );
  const say = exportTexts.problems;
  return dataBlocksOf(definition).flatMap((block) => {
    const data = results?.get(block.id);
    if (data?.status !== 'ready') return [];
    const { name, filter } = data.loaded.result;
    // What the reader sees above the figures. The sources speak of them only under this name.
    const title = (block.type === 'kpi' ? block.label : block.title) || name;
    const ofBlock = cited.filter((text) => isCited(title, [text]));
    return [
      ...(filter && !isSaid(filter, block.id) && !isCited(filter, ofBlock)
        ? [say.unsaidFilter(filter, isCited(filter, cited))]
        : []),
      ...(block.data.from === 'own' && !isCited(name, cited) ? [say.unsaidOwn(name)] : []),
      ...(data.guard ? [say.ownCause(data.guard)] : []),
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
  const problems = [...composed, ...unsaid(composition, only), ...(ofMaps ?? [])].filter(
    ({ kind }) => file === 'pdf' || kind !== 'map-overlap',
  );
  const { pages } = document;
  const drawn = new Map(pages.flatMap(({ blocks }) => blocks).map(({ id, content }) => [id, content]));
  const pageOfBlock = new Map(
    definition.pages.flatMap(({ blocks }, i) =>
      blocks.flatMap(({ id }) => [id, decorIdOf(id)].map((one) => [one, i + 1] as const)),
    ),
  );
  const reported = new Set(problems.filter(({ kind }) => !isPageWarning(kind)).map(({ block }) => block));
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
  const heard: BlockProblem[] = isAccessible ? unheardIn(definition, pages, own) : [];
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
  const isWarning = ({ kind }: BlockProblem) => isPageWarning(kind, output);
  const told = only === undefined ? all : all.filter(({ block }) => block === only);
  return { blocking: told.filter((problem) => !isWarning(problem)), warnings: told.filter(isWarning) };
}
