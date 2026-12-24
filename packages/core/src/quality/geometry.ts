import type { Rect } from '../schema/index.ts';

export type Point = readonly [x: number, y: number];
// As in SVG: x' = a·x + c·y + e, y' = b·x + d·y + f.
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const apply = ([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point => [
  a * x + c * y + e,
  b * x + d * y + f,
];
const multiply = (m: Matrix, [a, b, c, d, e, f]: Matrix): Matrix => {
  const [[x, y], [u, v]] = [apply(m, [e, f]), [m[0] * a + m[2] * b, m[1] * a + m[3] * b]];
  return [u, v, m[0] * c + m[2] * d, m[1] * c + m[3] * d, x, y];
};
/** Around a point. Degrees, clockwise on the page. */
export function rotation(degrees: number, [x, y]: Point = [0, 0]): Matrix {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y];
}
const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;
const NUMBERS = new RegExp(NUMBER, 'g');
export const numbersOf = (text: string): number[] => (text.match(NUMBERS) ?? []).map(Number);

/** `start`, then the list of an attribute `transform`. */
export function transformed(start: Matrix, transform = ''): Matrix {
  let matrix = start;
  for (const [, name, inside = ''] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = numbersOf(inside);
    if (name === 'translate') matrix = multiply(matrix, [1, 0, 0, 1, a, b ?? 0]);
    else if (name === 'scale') matrix = multiply(matrix, [a, 0, 0, b ?? a, 0, 0]);
    else if (name === 'rotate') matrix = multiply(matrix, rotation(a, [b ?? 0, c]));
    else matrix = multiply(matrix, [a, b ?? 0, c, d, e, f]);
  }
  return matrix;
}

export const cornersOf = ({ x, y, width, height }: Rect): Point[] => [
  [x, y],
  [x + width, y],
  [x + width, y + height],
  [x, y + height],
];
export function boxOf(points: readonly Point[]): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
export const within = ({ x, y, width, height }: Rect, [px, py]: Point): boolean =>
  px >= x && px <= x + width && py >= y && py <= y + height;

/** Whether the point is painted, as SVG fills by default: the outlines turn around it. */
export function isFilled(rings: readonly (readonly Point[])[], [x, y]: Point): boolean {
  let turns = 0;
  for (const ring of rings)
    ring.forEach(([x1, y1], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length] as Point;
      if (y1 <= y === y2 <= y) return;
      if (x1 + ((y - y1) / (y2 - y1)) * (x2 - x1) > x) turns += y2 > y1 ? 1 : -1;
    });
  return turns !== 0;
}

/** Whether two boxes are closer than `gap`: what decides quickly for most pairs of blocks. */
export const isNear = (a: Rect, b: Rect, gap: number): boolean =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

// Two convex outlines are apart when they are apart along a side of one of them. Positive: the gap along the best
// side. Negative: how deep they cover each other.
export function gapOf(a: readonly Point[], b: readonly Point[]): number {
  let gap = -Infinity;
  for (const outline of [a, b])
    for (let i = 0; i < outline.length; i++) {
      const [x1, y1] = outline[i] as Point;
      const [x2, y2] = outline[(i + 1) % outline.length] as Point;
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (length === 0) continue;
      const [first, last] = [a, b].map((points) => {
        let [low, high] = [Infinity, -Infinity];
        for (const [x, y] of points) {
          const along = (x * (y1 - y2) + y * (x2 - x1)) / length;
          low = Math.min(low, along);
          high = Math.max(high, along);
        }
        return { low, high };
      }) as [{ low: number; high: number }, { low: number; high: number }];
      gap = Math.max(gap, first.low - last.high, last.low - first.high);
    }
  return gap;
}
/** In a straight line, between two convex outlines that do not cover each other. */
export function distanceOf(a: readonly Point[], b: readonly Point[]): number {
  let nearest = Infinity;
  for (const [points, outline] of [
    [a, b],
    [b, a],
  ] as const)
    for (const [x, y] of points)
      outline.forEach(([x1, y1], i) => {
        const [x2, y2] = outline[(i + 1) % outline.length] as Point;
        const [dx, dy] = [x2 - x1, y2 - y1];
        const share = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1);
        const at = Math.min(1, Math.max(0, share));
        nearest = Math.min(nearest, Math.hypot(x - x1 - at * dx, y - y1 - at * dy));
      });
  return nearest;
}

const STEPS = 8;
// Of a curve given by its control points, both ends included. Without its start.
function curve(controls: readonly Point[]): Point[] {
  return Array.from({ length: STEPS }, (_, step) => {
    const t = (step + 1) / STEPS;
    let points = controls;
    while (points.length > 1)
      points = points
        .slice(1)
        .map(
          ([x, y], i): Point => [
            (points[i] as Point)[0] * (1 - t) + x * t,
            (points[i] as Point)[1] * (1 - t) + y * t,
          ],
        );
    return points[0] as Point;
  });
}
// From the ends of an arc to its centre, as the standard of SVG says. Without its start.
function arc([x1, y1]: Point, values: readonly number[], [x2, y2]: Point): Point[] {
  const [rx = 0, ry = 0, turn = 0, large, sweep] = values.map((value, i) =>
    i < 2 ? Math.abs(value) : value,
  );
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2, y2]];
  const [x, y] = apply(rotation(-turn), [(x1 - x2) / 2, (y1 - y2) / 2]);
  // Radii too small for the distance grow.
  const grow = Math.max(1, Math.hypot(x / rx, y / ry));
  const [a, b] = [rx * grow, ry * grow];
  const [u, v] = [x / a, y / b];
  const square = u * u + v * v;
  const side = Math.sqrt(Math.max(0, 1 / square - 1)) * (large === sweep ? -1 : 1);
  const [cu, cv] = [side * v, -side * u];
  const from = Math.atan2(v - cv, u - cu);
  let span = Math.atan2(-v - cv, -u - cu) - from;
  if (sweep && span < 0) span += 2 * Math.PI;
  if (!sweep && span > 0) span -= 2 * Math.PI;
  const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
  const count = Math.max(2, Math.ceil(Math.abs(span) * 6));
  return Array.from({ length: count }, (_, i): Point => {
    if (i === count - 1) return [x2, y2];
    const angle = from + (span * (i + 1)) / count;
    const [px, py] = apply(rotation(turn), [a * (cu + Math.cos(angle)), b * (cv + Math.sin(angle))]);
    return [mx + px, my + py];
  });
}

const LENGTHS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
// The two flags of an arc may touch what follows them.
const ARC = new RegExp(
  `(${NUMBER})[\\s,]*(${NUMBER})[\\s,]*(${NUMBER})[\\s,]*([01])[\\s,]*([01])[\\s,]*(${NUMBER})[\\s,]*(${NUMBER})`,
  'g',
);
/** The outlines of a path, curves cut into short lines. */
export function ringsOf(d: string): Point[][] {
  const rings: Point[][] = [];
  let at: Point = [0, 0];
  let start = at;
  let control = at;
  let before = '';
  // An exponent is not a command.
  for (const [, letter = '', rest = ''] of d.matchAll(/([a-zA-Z])([^a-df-zA-DF-Z]*)/g)) {
    const command = letter.toUpperCase();
    if (command === 'Z') {
      at = start;
      before = command;
      continue;
    }
    const length = LENGTHS[command] ?? 1;
    const values =
      command === 'A'
        ? [...rest.matchAll(ARC)].flatMap((found) => found.slice(1).map(Number))
        : numbersOf(rest);
    for (let i = 0; i + length <= values.length; i += length) {
      const own = values.slice(i, i + length);
      const from = at;
      const [dx, dy] = letter === command ? [0, 0] : from;
      const point = (rank: number): Point => [dx + (own[rank] as number), dy + (own[rank + 1] as number)];
      if (command === 'H') at = [dx + (own[0] as number), from[1]];
      else if (command === 'V') at = [from[0], dy + (own[0] as number)];
      else at = point(length - 2);
      if (command === 'M' && i === 0) {
        rings.push([at]);
        start = at;
        before = command;
        continue;
      }
      // After a closed outline, the next one starts where it did.
      if (before === 'Z') rings.push([start]);
      const mirrored = (command === 'S' ? 'CS' : 'QT').includes(before);
      const mirror: Point = mirrored ? [2 * from[0] - control[0], 2 * from[1] - control[1]] : from;
      const controls: Point[] = [];
      if (command === 'S' || command === 'T') controls.push(mirror);
      if (command === 'C' || command === 'Q' || command === 'S') controls.push(point(0));
      if (command === 'C') controls.push(point(2));
      control = controls.at(-1) ?? at;
      const added =
        command === 'A' ? arc(from, own, at) : controls.length > 0 ? curve([from, ...controls, at]) : [at];
      rings.at(-1)?.push(...added);
      before = command;
    }
  }
  return rings;
}
