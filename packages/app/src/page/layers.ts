import { type ComputedBlock, type ComputedPage, convert, type Rect } from '@mapstudio/core';

// The three passes of a page with maps (ADR-11): the page without its maps, the maps, then what covers them.
export type Layer = 'below' | 'above';

// Millimetres, too little to be seen. Hides the noise of the computations too: snapped blocks share an edge without covering each other.
const TOLERANCE = 0.01;

// The rectangle of a line, in its block: in the middle, along the longer side, never cut. PageView paints this one.
const LINE = convert(1, 'pt', 'mm');
export const lineSize = ({ width, height }: Pick<Rect, 'width' | 'height'>): [number, number] =>
  width >= height ? [width, LINE] : [LINE, height];

type Point = readonly [x: number, y: number];
type Shape = { center: Point; axes: readonly [Point, Point]; half: Point };
export function shapeOf({
  rect: { x, y, width, height },
  rotation,
  content,
}: Pick<ComputedBlock, 'rect' | 'rotation' | 'content'>): Shape {
  const line = content.kind === 'shape' && content.shape === 'line';
  const [w, h] = line ? lineSize({ width, height }) : [width, height];
  const angle = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return {
    center: [x + width / 2, y + height / 2],
    axes: [
      [cos, sin],
      [-sin, cos],
    ],
    half: [w / 2, h / 2],
  };
}
/** A part of a block, which turns with it. `box`: in the block. */
export function partOf(block: Parameters<typeof shapeOf>[0], box: Rect): Shape {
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
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const reach = ({ axes, half }: Shape, axis: Point) =>
  half[0] * Math.abs(dot(axes[0], axis)) + half[1] * Math.abs(dot(axes[1], axis));
// Two rectangles are apart when they are apart along a side of one of them.
export function covers(a: Shape, b: Shape): boolean {
  const between: Point = [b.center[0] - a.center[0], b.center[1] - a.center[1]];
  return [...a.axes, ...b.axes].every(
    (axis) => Math.abs(dot(between, axis)) < reach(a, axis) + reach(b, axis) - TOLERANCE,
  );
}

// `conflicts`: blocks over a map and under a later one. No choice of layers can show them.
export function layersOf(page: ComputedPage): {
  layer: ReadonlyMap<string, Layer>;
  conflicts: readonly string[];
} {
  const layer = new Map<string, Layer>();
  const conflicts = new Set<string>();
  // The maps and the blocks above, so far.
  const raised: { id: string; map: boolean; shape: Shape }[] = [];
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
