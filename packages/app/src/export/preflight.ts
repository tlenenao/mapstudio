import { type ExportOutput, pageOf } from '@mapstudio/core';
import type { BlockProblem, Composition } from '../page/compose.ts';

// The others stop the export: something is missing on the page, or it would tell something false.
const WARNINGS: readonly BlockProblem['kind'][] = ['no-data', 'missing-alt'];
// Each use of a map has its own file: the drawing in what is read, the PDF laid over the page in what is printed.
const WITH_SVG: readonly ExportOutput[] = ['svg', 'pdf-accessible'];

/** What stops the export of a page, and what the person should only know. From `composer.settled()`. */
export function preflight(
  { definition, document, problems }: Composition,
  output: ExportOutput,
): { blocking: BlockProblem[]; warnings: BlockProblem[] } {
  const file = WITH_SVG.includes(output) ? 'svg' : 'pdf';
  const drawn = new Map(document.pages[0]?.blocks.map(({ id, content }) => [id, content]));
  const told = new Set(problems.filter(({ kind }) => !WARNINGS.includes(kind)).map(({ block }) => block));
  const maps = pageOf(definition).blocks.flatMap(({ id, type }): BlockProblem[] => {
    const content = drawn.get(id);
    if (type !== 'map' || !content || told.has(id)) return [];
    return content.kind === 'map' && content.files[file] !== null
      ? []
      : [{ block: id, kind: 'loading', detail: '' }];
  });
  const all = [...problems, ...maps];
  const isWarning = ({ kind }: BlockProblem) =>
    WARNINGS.includes(kind) && !(kind === 'missing-alt' && output === 'pdf-accessible');
  return { blocking: all.filter((problem) => !isWarning(problem)), warnings: all.filter(isWarning) };
}
