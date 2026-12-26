import { type Definition, type EditionResults, formatRange } from '@mapstudio/core';
import { type BlockData, isData } from '../data/bindings.ts';

/** What an edition keeps of the data: the main figures of each block, already masked. */
export function figuresOf(definition: Definition, results: ReadonlyMap<string, BlockData>): EditionResults {
  return definition.pages
    .flatMap(({ blocks }) => blocks)
    .flatMap((block) => {
      const data = isData(block) ? results.get(block.id) : undefined;
      return data?.status === 'ready' ? [{ block: block.id, result: data.loaded.result }] : [];
    });
}

const DAY = { day: 'numeric', month: 'long', year: 'numeric' } as const;
const MAX_NAME = 120;
/** The period of the figures and the day: « Année 2025, au 15 janvier 2026 ». */
export function nameFor(figures: EditionResults, now: Date, timeZone: string): string {
  const day = now.toLocaleDateString('fr-FR', { ...DAY, timeZone }).replace(/^1 /, '1er ');
  const period = figures.find(({ result }) => result.period)?.result.period;
  if (!period) return `Au ${day}`;
  const range = formatRange(period);
  return `${range.charAt(0).toUpperCase()}${range.slice(1)}, au ${day}`.slice(0, MAX_NAME);
}
