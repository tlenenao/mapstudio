import type { Block, BlockOf } from '@mapstudio/core';

/** Those that the page can write from its facts. */
export const canBeAuto = (block: Block): block is BlockOf<'text'> =>
  block.type === 'text' && ['title', 'subtitle', 'takeaways'].includes(block.role);
export const isAutoText = (block: Block): boolean => canBeAuto(block) && block.mode === 'auto';
/** Of the whole document: its pages, or its indicators. Never written by hand: it then becomes a plain text. */
export const isListing = (block: Block): boolean =>
  block.type === 'text' && (block.role === 'summary' || block.role === 'method');

/** The page composes their text: what is typed there would not be shown. */
export const isAutoSources = (block: Block): boolean =>
  block.type === 'text' && block.role === 'sources' && block.mode === 'auto';
