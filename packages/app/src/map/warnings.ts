import type { Block } from '@mapstudio/core';
import { nameOf } from '../editor/announce.ts';
import { type MapProblem, mapTexts } from '../texts/map.ts';
import { texts } from '../texts.ts';
import type { Shown } from './live.ts';

// Of the browser or of MapStudio, for every map: opening one again changes nothing.
const LASTING: readonly (MapProblem | null)[] = ['no-webgl', 'absent', 'sdk-missing'];

/** Something failed, and may come if the map is opened again. */
export const mayReopen = ({ problem, lacks, lacksBackground }: Shown): boolean =>
  !LASTING.includes(problem) && (problem !== null || lacks.length > 0 || lacksBackground);

/** What the maps of the page lack, each in a sentence. */
export function warningsOf(blocks: readonly Block[], all: ReadonlyMap<string, Shown>): string[] {
  const warnings = blocks.flatMap((block) => {
    const shown = all.get(block.id);
    if (!shown) return [];
    const { problem, lacks, lacksBackground } = shown;
    if (problem && LASTING.includes(problem)) return [mapTexts.problems[problem]];
    const sentences = problem
      ? [mapTexts.problems[problem]]
      : [
          ...lacks.map(({ title, problem }) => mapTexts.layer(title, problem)),
          ...(lacksBackground ? [mapTexts.background] : []),
        ];
    return sentences.map((sentence) => texts.editor.problem(nameOf(block), sentence));
  });
  return [...new Set(warnings)];
}
