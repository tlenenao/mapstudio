import type { Block } from '@mapstudio/core';
import type { WrittenRole } from '../blocks/data-blocks.ts';
import { texts } from '../texts.ts';

// Apart from `announce.ts`, whose moves the screens that only read do not load.
const { types } = texts.editor;
const MAX_NAME = 40;

// Those that the application writes have no words of their own.
const kindOf = (block: Block) =>
  block.type === 'text' && block.role === 'sources'
    ? texts.blocks.sources
    : block.type === 'text' && block.mode === 'auto' && block.role in texts.blocks
      ? (texts.blocks[block.role as WrittenRole] as string)
      : types[block.type];
const wordsOf = (block: Block): string => {
  if (block.type === 'text') return block.text.flatMap(({ runs }) => runs.map(({ text }) => text)).join(' ');
  if (block.type === 'kpi' || block.type === 'chart' || block.type === 'table')
    // The statistic of its author has a name of its own, which the page writes.
    return (
      (block.type === 'kpi' ? block.label : block.title) ||
      (block.data.from === 'own' ? block.data.indicator.name : '')
    );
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
