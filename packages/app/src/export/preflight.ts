import { type ExportOutput, isPageWarning, remotePictureMap, tooHeavyMap, unheardIn } from '@mapstudio/core';
import { type BlockProblem, type Composition, decorIdOf } from '../page/compose.ts';
import { stopsAtEdge } from '../page/stops.ts';

// Each use of a map has its own file: the drawing in what is read, the PDF laid over the page in what is printed.
const WITH_SVG: readonly ExportOutput[] = ['svg', 'pdf-accessible'];
export const fileOf = (output: ExportOutput) => (WITH_SVG.includes(output) ? 'svg' : 'pdf');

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
  { definition, document, problems: composed }: Composition,
  output: ExportOutput,
  // This one alone.
  only?: string,
  ofMaps?: readonly BlockProblem[],
): { blocking: BlockProblem[]; warnings: BlockProblem[] } {
  const file = fileOf(output);
  // A drawing keeps its place among the blocks: nothing is laid over the page.
  const problems = [...composed, ...(ofMaps ?? [])].filter(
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
