import { type ComputedPage, covers, type PlacedBox, type Rect, shapeOf } from '@mapstudio/core';

// The three passes of a page with maps (ADR-11): the page without its maps, the maps, then what covers them.
export type Layer = 'below' | 'above';

/** A part of a block, which turns with it. `box`: in the block. */
export function partOf(block: Parameters<typeof shapeOf>[0], box: Rect): PlacedBox {
  const { center, axes } = shapeOf(block);
  const [along, down] = axes;
  const dx = box.x + (box.width - block.rect.width) / 2;
  const dy = box.y + (box.height - block.rect.height) / 2;
  return {
    center: [center[0] + dx * along[0] + dy * down[0], center[1] + dx * along[1] + dy * down[1]],
    axes,
    half: [box.width / 2, box.height / 2],
  };
}
// `conflicts`: blocks over a map and under a later one. No choice of layers can show them.
export function layersOf(page: ComputedPage): {
  layer: ReadonlyMap<string, Layer>;
  conflicts: readonly string[];
} {
  const layer = new Map<string, Layer>();
  const conflicts = new Set<string>();
  // The maps and the blocks above, so far.
  const raised: { id: string; map: boolean; shape: PlacedBox }[] = [];
  for (const block of page.blocks) {
    const { id, content } = block;
    // Without a file, a map is only its frame.
    const map = content.kind === 'map' && content.files.pdf !== null;
    const shape = shapeOf(block);
    const covered = raised.filter((other) => covers(other.shape, shape));
    if (map) for (const other of covered) if (!other.map) conflicts.add(other.id);
    layer.set(id, !map && covered.length > 0 ? 'above' : 'below');
    if (map || covered.length > 0) raised.push({ id, map, shape });
  }
  return { layer, conflicts: [...conflicts] };
}
