import type { ComputedBlock, Rect } from '../schema/index.ts';
import { convert } from '../schema/index.ts';

// Millimetres, too little to be seen. Hides the noise of the computations too: snapped blocks share an edge without covering each other.
const TOLERANCE = 0.01;

// The rectangle of a line, in its block: in the middle, along the longer side, never cut. PageView paints this one.
const LINE = convert(1, 'pt', 'mm');
export const lineSize = ({ width, height }: Pick<Rect, 'width' | 'height'>): [number, number] =>
  width >= height ? [width, LINE] : [LINE, height];

type Point = readonly [x: number, y: number];
/** A rectangle, turned or not, on its page. */
export type PlacedBox = { center: Point; axes: readonly [Point, Point]; half: Point };
export function shapeOf({
  rect: { x, y, width, height },
  rotation,
  content,
}: Pick<ComputedBlock, 'rect' | 'rotation' | 'content'>): PlacedBox {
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
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const reach = ({ axes, half }: PlacedBox, axis: Point) =>
  half[0] * Math.abs(dot(axes[0], axis)) + half[1] * Math.abs(dot(axes[1], axis));
// Two rectangles are apart when they are apart along a side of one of them.
export function covers(a: PlacedBox, b: PlacedBox): boolean {
  const between: Point = [b.center[0] - a.center[0], b.center[1] - a.center[1]];
  return [...a.axes, ...b.axes].every(
    (axis) => Math.abs(dot(between, axis)) < reach(a, axis) + reach(b, axis) - TOLERANCE,
  );
}
