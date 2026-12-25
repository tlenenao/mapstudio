// An invented territory: twelve zones that share their borders, one with a hole and one with an island.
import type { ZoneShapes } from '../shape.ts';

type Point = readonly [number, number];
export const NAMES = [
  ...['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate'],
  ...['Corail', 'Garance', 'Ivoire', 'Lilas', 'Safran', 'Turquoise'],
];
export const codeOf = (index: number): string => `Z${String(index + 1).padStart(2, '0')}`;

const [COLUMNS, ROWS] = [4, 3];
// The same in every run, between -1 and 1.
const wobble = (a: number, b: number) => {
  const wave = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return 2 * (wave - Math.floor(wave)) - 1;
};
const corner = (column: number, row: number): Point => [
  1000 * column + 280 * wobble(column, row),
  1000 * row + 280 * wobble(row + 9, column),
];
// The same line in both directions, without its last point.
function border(from: Point, to: Point): Point[] {
  const forward = from[0] < to[0] || (from[0] === to[0] && from[1] < to[1]);
  const [a, b] = forward ? [from, to] : [to, from];
  let line: Point[] = [a, b];
  for (let size = 130; size > 12; size /= 2) {
    line = line.flatMap((point, i) => {
      const next = line[i + 1];
      if (!next) return [point];
      const [x, y] = [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
      return [point, [x + size * wobble(x, y), y + size * wobble(y, x)] as const];
    });
  }
  return (forward ? line : line.toReversed()).slice(0, -1);
}
const closed = (corners: readonly Point[]): Point[] => {
  const line = corners.flatMap((point, i) => border(point, corners[(i + 1) % corners.length] as Point));
  return [...line, line[0] as Point];
};
const around = (x: number, y: number, r: number): Point[] =>
  closed([
    [x - r, y],
    [x, y + r],
    [x + r, y],
    [x, y - r],
  ]);

// In an invented projection, far from its origin. y goes up.
const far = (ring: readonly Point[]): Point[] => ring.map(([x, y]) => [600_000 + 10 * x, 6_800_000 + 10 * y]);
export const TERRITORY: ZoneShapes = {
  zoning: 'areas',
  zones: Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const [column, row] = [i % COLUMNS, Math.floor(i / COLUMNS)];
    const outline = closed([
      corner(column, row),
      corner(column + 1, row),
      corner(column + 1, row + 1),
      corner(column, row + 1),
    ]);
    // A lake in the sixth, an island for the last.
    const more = i === 5 ? [around(1560, 1500, 190)] : i === 11 ? [around(4750, 2500, 200)] : [];
    return { code: codeOf(i), name: NAMES[i] as string, rings: [outline, ...more].map(far) };
  }),
};

export const square = (x: number, y: number, width: number, height = width): [number, number][] => [
  [x, y],
  [x, y + height],
  [x + width, y + height],
  [x + width, y],
  [x, y],
];
export const shapesOf = (...zones: [string, ...(readonly Point[])[]][]): ZoneShapes => ({
  zoning: 'areas',
  zones: zones.map(([code, ...rings]) => ({ code, name: `Zone ${code}`, rings: rings.map((r) => [...r]) })),
});
