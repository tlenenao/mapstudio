import { type Block, blocksOfSlot, type Definition } from '@mapstudio/core';
import type { WrittenRole } from '../blocks/data-blocks.ts';
import { texts } from '../texts.ts';
import { clampFree, groupOf, pageWith } from './placement.ts';

const { announce, types } = texts.editor;
const MAX_NAME = 40;
const millimetres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

// Those that the application writes have no words of their own.
const kindOf = (block: Block) =>
  block.type === 'text' && block.role === 'sources'
    ? texts.blocks.sources
    : block.type === 'text' && block.mode === 'auto' && block.role in texts.blocks
      ? (texts.blocks[block.role as WrittenRole] as string)
      : types[block.type];
const wordsOf = (block: Block): string => {
  if (block.type === 'text') return block.text.flatMap(({ runs }) => runs.map(({ text }) => text)).join(' ');
  if (block.type === 'kpi') return block.label ?? '';
  if (block.type === 'chart' || block.type === 'table') return block.title ?? '';
  return block.alt ?? '';
};

// How a block is called in the interface: by what it says, or else by its type.
export function nameOf(block: Block): string {
  const words = wordsOf(block).replace(/\s+/g, ' ').trim();
  const letters = [...words];
  if (letters.length <= MAX_NAME) return words || kindOf(block);
  return `${letters
    .slice(0, MAX_NAME)
    .join('')
    .replace(/ [^ ]*$/, '')}…`;
}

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
