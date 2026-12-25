import { apply, boxOf, cornersOf, type Point, rotation as turn } from '../quality/geometry.ts';
import type { Rect } from '../schema/index.ts';

/** Degrees, clockwise, around the centre. */
export type Turned = { rect: Rect; rotation: number };
export type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
export type Edge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

// To a hundredth of a millimetre, so that the history holds no noise. No negative zero.
const round = (value: number) => Math.round(value * 100) / 100 + 0;
const centreOf = ({ x, y, width, height }: Rect): Point => [x + width / 2, y + height / 2];

/** The smallest upright rectangle around a turned one. Not rounded: `snap` needs it as it is. */
export const boundsOf = ({ rect, rotation }: Turned): Rect =>
  boxOf(cornersOf(rect).map((corner) => apply(turn(rotation, centreOf(rect)), corner)));

/** Around at least one rectangle. */
export const unionOf = (rects: readonly Rect[]): Rect => boxOf(rects.flatMap(cornersOf));

/**
 * `by` in page millimetres. The opposite point stays where it is on the page, whatever the rotation; with
 * `fromCentre`, the centre does. A side already under `min` can stay as it is, but not shrink.
 */
export function resizeTurned(
  { rect, rotation }: Turned,
  handle: Handle,
  by: { dx: number; dy: number },
  options: { keepRatio: boolean; fromCentre: boolean; min: number },
): Rect {
  const across = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const down = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  // As the block sees the move.
  const [dx, dy] = apply(turn(-rotation), [by.dx, by.dy]);
  const both = options.fromCentre ? 2 : 1;
  const scales = (size: number, side: number, move: number) => ({
    wanted: (size + side * move * both) / size,
    least: Math.min(options.min, size) / size,
  });
  const [x, y] = [scales(rect.width, across, dx), scales(rect.height, down, dy)];
  let [scaleX, scaleY] = [Math.max(x.wanted, x.least), Math.max(y.wanted, y.least)];
  if (options.keepRatio) {
    // From a corner, the larger of the two: choosing the one that changes most would jump during a gesture.
    const wanted = across === 0 ? y.wanted : down === 0 ? x.wanted : Math.max(x.wanted, y.wanted);
    scaleX = scaleY = Math.max(wanted, x.least, y.least);
  }
  const [width, height] = [round(rect.width * scaleX), round(rect.height * scaleY)];
  const [cx, cy] = centreOf(rect);
  // How far the centre goes, seen by the block, for the opposite point to stay.
  const [mx, my] = options.fromCentre
    ? [0, 0]
    : apply(turn(rotation), [(across * (width - rect.width)) / 2, (down * (height - rect.height)) / 2]);
  return { x: round(cx + mx - width / 2), y: round(cy + my - height / 2), width, height };
}

/**
 * The rotation that brings the top of the block towards a point, in ]-180, 180]: 0 when it is right above the
 * centre, where the handle stands. `step`: 15 with Shift.
 */
export function angleTo(rect: Rect, point: { x: number; y: number }, step: number | null): number {
  const [cx, cy] = centreOf(rect);
  const angle = (Math.atan2(point.x - cx, cy - point.y) * 180) / Math.PI;
  const rounded = round(step === null ? angle : Math.round(angle / step) * step);
  return rounded <= -180 ? rounded + 360 : rounded;
}

const move = ({ rect }: Turned, axis: 'x' | 'y', by: number): Rect => ({
  ...rect,
  [axis]: round(rect[axis] + by),
});
// Which direction, and which share of the size: the start, the middle or the end.
const EDGES = {
  left: ['x', 'width', 0],
  centre: ['x', 'width', 0.5],
  right: ['x', 'width', 1],
  top: ['y', 'height', 0],
  middle: ['y', 'height', 0.5],
  bottom: ['y', 'height', 1],
} as const satisfies Record<Edge, unknown>;

/** In the order received. By the upright boxes, as the eye sees them, on the edge of the box around them all. */
export function align(items: readonly Turned[], edge: Edge): Rect[] {
  const [axis, size, share] = EDGES[edge];
  const at = (box: Rect) => box[axis] + box[size] * share;
  const line = at(unionOf(items.map(boundsOf)));
  return items.map((item) => move(item, axis, line - at(boundsOf(item))));
}

/** In the order received. Equal spaces between the upright boxes; the first and the last stay. */
export function distribute(items: readonly Turned[], axis: 'x' | 'y'): Rect[] {
  const size = axis === 'x' ? 'width' : 'height';
  const boxes = items.map(boundsOf);
  const order = boxes.map((box, i) => ({ box, i })).toSorted((a, b) => a.box[axis] - b.box[axis]);
  const [first, last] = [order[0]?.box, order.at(-1)?.box];
  if (!first || !last || order.length < 3) return items.map(({ rect }) => rect);
  const taken = boxes.reduce((sum, box) => sum + box[size], 0);
  // Below zero when they overlap.
  const space = (last[axis] + last[size] - first[axis] - taken) / (order.length - 1);
  const shifts = new Map<number, number>();
  let next = first[axis];
  for (const { box, i } of order) {
    shifts.set(i, next - box[axis]);
    next += box[size] + space;
  }
  return items.map((item, i) => move(item, axis, shifts.get(i) as number));
}

/** The rank of every block, written from 0, without gaps. Equal ranks keep the order received, as on the page. */
export function restack(
  all: readonly { id: string; z: number }[],
  ids: readonly string[],
  to: 'front' | 'back' | 'forward' | 'backward',
): Map<string, number> {
  const order = all.toSorted((a, b) => a.z - b.z).map(({ id }) => id);
  const isMoved = (id: string) => ids.includes(id);
  // Back and backward are front and forward, seen from the other end.
  const reversed = to === 'back' || to === 'backward';
  if (reversed) order.reverse();
  if (to === 'front' || to === 'back') order.sort((a, b) => Number(isMoved(a)) - Number(isMoved(b)));
  else
    for (let i = order.length - 2; i >= 0; i--) {
      const [id, above] = order.slice(i, i + 2) as [string, string];
      if (isMoved(id) && !isMoved(above)) order.splice(i, 2, above, id);
    }
  if (reversed) order.reverse();
  return new Map(order.map((id, i) => [id, i]));
}

const touch = (a: Rect, b: Rect) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
/** Every block that the lasso touches, even by an edge. By the block itself, not the box around it. */
export const insideLasso = (lasso: Rect, items: readonly (Turned & { id: string })[]): string[] =>
  items
    .filter(({ rect, rotation }) => {
      // Two rectangles touch unless they are apart along a side of one of them.
      const seen = cornersOf(lasso).map((corner) => apply(turn(-rotation, centreOf(rect)), corner));
      return touch(lasso, boundsOf({ rect, rotation })) && touch(boxOf(seen), rect);
    })
    .map(({ id }) => id);
