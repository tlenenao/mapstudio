import type { ComputedBlock, ComputedPage } from '@mapstudio/core';

// The three passes of a page with maps (ADR-11): the page without its maps, the maps, then what covers them.
export type Layer = 'below' | 'above';

// Millimetres. Hides the noise of the computations: snapped blocks share an edge without covering each other.
const TOLERANCE = 1e-6;

type Point = readonly [x: number, y: number];
type Shape = { center: Point; axes: readonly [Point, Point]; half: Point };
// ponytail: the whole rectangle of a line, which is thinner. Use its thickness if false conflicts bother someone.
function shapeOf({ rect: { x, y, width, height }, rotation }: ComputedBlock): Shape {
  const angle = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return {
    center: [x + width / 2, y + height / 2],
    axes: [
      [cos, sin],
      [-sin, cos],
    ],
    half: [width / 2, height / 2],
  };
}
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const reach = ({ axes, half }: Shape, axis: Point) =>
  half[0] * Math.abs(dot(axes[0], axis)) + half[1] * Math.abs(dot(axes[1], axis));
// Two rectangles are apart when they are apart along a side of one of them.
function covers(a: Shape, b: Shape): boolean {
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
