import { type BlockType, type ExportOutput, pageOf } from '@mapstudio/core';
import type { BlockProblem, Composition } from '../page/compose.ts';

// The others stop the export: something is missing on the page, or it would tell something false.
const WARNINGS: readonly BlockProblem['kind'][] = ['no-data', 'missing-alt'];
// The page only shows a frame with their name: `contentOf`. The task that draws one removes it from here.
const NOT_DRAWN: readonly BlockType[] = ['table', 'pictogram', 'image'];
// Each use of a map has its own file: the drawing in what is read, the PDF laid over the page in what is printed.
const WITH_SVG: readonly ExportOutput[] = ['svg', 'pdf-accessible'];

/** What stops the export of a page, and what the person should only know. From `composer.settled()`. */
export function preflight(
  { definition, document, problems: found }: Composition,
  output: ExportOutput,
): { blocking: BlockProblem[]; warnings: BlockProblem[] } {
  const file = WITH_SVG.includes(output) ? 'svg' : 'pdf';
  // A drawing keeps its place among the blocks: nothing is laid over the page.
  const problems = found.filter(({ kind }) => file === 'pdf' || kind !== 'map-overlap');
  const drawn = new Map(document.pages[0]?.blocks.map(({ id, content }) => [id, content]));
  const told = new Set(problems.filter(({ kind }) => !WARNINGS.includes(kind)).map(({ block }) => block));
  const undrawn = pageOf(definition).blocks.flatMap(({ id, type }): BlockProblem[] => {
    const content = drawn.get(id);
    if (!content || told.has(id)) return [];
    if (NOT_DRAWN.includes(type)) return [{ block: id, kind: 'not-drawn', detail: '' }];
    if (type !== 'map') return [];
    return content.kind === 'map' && content.files[file] !== null
      ? []
      : [{ block: id, kind: 'missing-map', detail: '' }];
  });
  const all = [...problems, ...undrawn];
  const isWarning = ({ kind }: BlockProblem) =>
    WARNINGS.includes(kind) && !(kind === 'missing-alt' && output === 'pdf-accessible');
  return { blocking: all.filter((problem) => !isWarning(problem)), warnings: all.filter(isWarning) };
}
