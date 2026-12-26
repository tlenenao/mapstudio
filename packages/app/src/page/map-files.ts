import { withMapFiles } from '@mapstudio/core';
import { printTexts } from '../texts/print.ts';
import { type BlockProblem, type Composition, decorIdOf } from './compose.ts';
import { covers, layersOf, partOf, shapeOf } from './layers.ts';

export const mapsIn = ({ definition }: Pick<Composition, 'definition'>) =>
  definition.pages.flatMap(({ blocks }) => blocks.filter(({ type }) => type === 'map'));
/** What lies over a map and under a later one: the file could not show it. */
export function overlaps(composition: Composition): BlockProblem[] {
  const maps = mapsIn(composition);
  // As they will be.
  const type = 'application/pdf' as const;
  const files = new Map(maps.map(({ id }) => [id, { id, type, base64: '' }]));
  const isMap = new Set(maps.map(({ id }) => id));
  const mapOf = new Map(maps.map(({ id }) => [decorIdOf(id), id]));
  return withMapFiles(composition.document, files).pages.flatMap((page) => {
    const found: BlockProblem[] = [];
    for (const id of layersOf(page).conflicts)
      if (!mapOf.has(id)) found.push({ block: id, kind: 'map-overlap', detail: '' });
    // What is around a map is over all of them in the file. It draws in a few places of its block only.
    for (const [i, block] of page.blocks.entries()) {
      const map = mapOf.get(block.id);
      if (map === undefined) continue;
      const boxes = composition.decors?.get(map) ?? [{ ...block.rect, x: 0, y: 0 }];
      const later = page.blocks.slice(i + 1).filter(({ id }) => isMap.has(id));
      if (boxes.some((box) => later.some((other) => covers(partOf(block, box), shapeOf(other)))))
        found.push({ block: map, kind: 'map-overlap', detail: printTexts.around });
    }
    return found;
  });
}
