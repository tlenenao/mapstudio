import { type Block, blocksOfSlot, type Definition } from '@mapstudio/core';
import { texts } from '../texts.ts';
import { nameOf } from './names.ts';
import { clampFree, groupOf, pageWith } from './placement.ts';

const { announce } = texts.editor;
const millimetres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export { nameOf };

export const blockOf = (definition: Definition, id: string): Block | undefined =>
  definition.pages.flatMap(({ blocks }) => blocks).find((block) => block.id === id);

// « Bloc Réparations, emplacement principal, 2 sur 3 ».
export function placeOf(definition: Definition, id: string): string {
  const block = blockOf(definition, id);
  if (!block) return '';
  if (block.placement.mode === 'free') {
    const { x, y } = clampFree(definition, block.placement.rect);
    return announce.free(nameOf(block), millimetres.format(x), millimetres.format(y));
  }
  const { slot } = block.placement;
  const ids = blocksOfSlot(pageWith(definition, id), slot).map((other) => other.id);
  return announce.slot(nameOf(block), slot, ids.indexOf(id) + 1, ids.length);
}
/** Once it moved. Out of the advanced mode, the detached blocks of its group stay behind. */
export function movedText(
  { history: { definition }, isAdvanced }: { history: { definition: Definition }; isAdvanced: boolean },
  id: string,
): string {
  const isFree = (one: string) => blockOf(definition, one)?.placement.mode === 'free';
  const isLeaving = !isAdvanced && isFree(id) && groupOf(definition, id).filter(isFree).length > 1;
  return [placeOf(definition, id), ...(isLeaving ? [announce.movedAlone] : [])].join('. ');
}
