import { arc, area, line } from 'd3-shape';
import { expect, test } from 'vitest';
import { areaPath, linePath, ringPath } from './paths.ts';

// d3-shape is the reference.
type Point = { x: number; y: number } | null;
const x = (point: Point) => point?.x ?? 0;
const y = (point: Point) => point?.y ?? 0;
const there = (point: Point) => point !== null;

test('lines and areas are those of d3, gaps and single points included', () => {
  const lists: Point[][] = [[], [null], [{ x: 1.23456, y: 2 }]];
  for (let i = 0; i < 200; i++)
    lists.push(
      Array.from({ length: (i % 12) + 1 }, (_, j) =>
        (i * 7 + j * j) % 5 === 0 ? null : { x: j * 3.3333 + i / 7, y: Math.sin(i + j) * 40 },
      ),
    );
  for (const points of lists) {
    expect(linePath(points)).toBe(line<Point>(x, y).defined(there).digits(3)(points) ?? '');
    const surface = area<Point>().defined(there).x(x).y0(12.3456).y1(y).digits(3);
    expect(areaPath(points, 12.3456)).toBe(surface(points) ?? '');
  }
});
test('a part of a ring is that of d3, from nothing to the whole', () => {
  const ring = arc<[number, number]>().innerRadius(12.5).outerRadius(20.1234).digits(3);
  ring.startAngle(([from]) => from).endAngle(([, to]) => to);
  for (let i = 0; i < 2000; i++) {
    const start = -1.6 + (i % 97) / 13;
    for (const size of [0, 1e-9, 1e-3, (i / 2000) * 1.9 * Math.PI, 2 * Math.PI])
      expect(ringPath(start, start + size, 12.5, 20.1234)).toBe(ring([start, start + size]) ?? '');
  }
});
test('a part that is almost the whole keeps its ring and its hole', () => {
  for (const total of [30, 1000, 200_001, 300_001, 1_000_001]) {
    const path = ringPath(0, 2 * Math.PI * (1 - 1 / total), 12.5, 20.1234);
    // Each arc goes from where the pen is to the point it ends with.
    let pen = '';
    const lengths: number[] = [];
    for (const [, command, values = ''] of path.matchAll(/([MLA])([^MLAZ]*)/g)) {
      const numbers = values.split(',').map(Number);
      const [endX = 0, endY = 0] = numbers.slice(-2);
      const [startX = 0, startY = 0] = pen.split(',').map(Number);
      if (command === 'A') lengths.push(Math.hypot(endX - startX, endY - startY) / (numbers[0] ?? 1));
      pen = `${endX},${endY}`;
    }
    expect(lengths).toHaveLength(4);
    // Close to a half turn, whose ends are two radiuses apart.
    for (const length of lengths) expect(length).toBeGreaterThan(1.98);
  }
});
