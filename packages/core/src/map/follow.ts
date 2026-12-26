import type { Block, BlockOf } from '../schema/index.ts';

/** A map that takes the extent of another one, with it. */
export function followed(block: BlockOf<'map'>, blocks: readonly Block[]): BlockOf<'map'> {
  const { link } = block;
  const source = link?.as === 'same' ? blocks.find(({ id }) => id === link.block) : undefined;
  return source?.type === 'map' ? { ...block, extent: source.extent } : block;
}
