import { type Block, blocksOfSlot, type Page, slotIdSchema } from '@mapstudio/core';

// The slots one after the other, then the free blocks from the lowest to the highest.
export function readingOrder(page: Page): Block[] {
  const z = ({ placement }: Block) => (placement.mode === 'free' ? placement.z : -1);
  return [
    ...slotIdSchema.options.flatMap((slot) => blocksOfSlot(page, slot)),
    ...page.blocks.filter(({ placement }) => placement.mode === 'free').toSorted((a, b) => z(a) - z(b)),
  ];
}
