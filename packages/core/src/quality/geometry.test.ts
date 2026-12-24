import { expect, test } from 'vitest';
import {
  apply,
  boxOf,
  cornersOf,
  distanceOf,
  gapOf,
  isFilled,
  type Matrix,
  type Point,
  ringsOf,
  rotation,
  transformed,
} from './geometry.ts';

const near = (points: readonly (readonly number[])[]) =>
  points.map((point) => point.map((value) => expect.closeTo(value, 6)));
const SAME: Matrix = [1, 0, 0, 1, 0, 0];

test('the transforms of a drawing apply from the last to the first', () => {
  const at = (transform: string, point: Point) => apply(transformed(SAME, transform), point);
  expect([at('translate(10 5) scale(2)', [1, 1])]).toEqual(near([[12, 7]]));
  expect([at('translate(10)', [1, 1])]).toEqual(near([[11, 1]]));
  expect([at('scale(2 3)', [1, 1])]).toEqual(near([[2, 3]]));
  expect([at('rotate(90)', [1, 0]), at('rotate(90 1 1)', [2, 1])]).toEqual(
    near([
      [0, 1],
      [1, 2],
    ]),
  );
  expect([at('matrix(1 2 3 4 5 6)', [1, 1])]).toEqual(near([[9, 12]]));
  expect([apply(rotation(90, [5, 5]), [6, 5])]).toEqual(near([[5, 6]]));
});

test.each([
  [
    'lines',
    'M1,1 3 1 L3,3H1V2Z',
    [
      [
        [1, 1],
        [3, 1],
        [3, 3],
        [1, 3],
        [1, 2],
      ],
    ],
  ],
  [
    'relative, with an exponent',
    'm1 1h2e0v2l-2-1z',
    [
      [
        [1, 1],
        [3, 1],
        [3, 3],
        [1, 2],
      ],
    ],
  ],
  [
    'a second outline after a closed one',
    'M1 1h1zh2M5 5h1',
    [
      [
        [1, 1],
        [2, 1],
      ],
      [
        [1, 1],
        [3, 1],
      ],
      [
        [5, 5],
        [6, 5],
      ],
    ],
  ],
])('the outlines of a path: %s', (_, d, expected) => {
  expect(ringsOf(d)).toEqual(expected);
});

test('curves go through their middle and stop at their end', () => {
  const [middle, end] = [3, 7].map((step) => (d: string) => ringsOf(d)[0]?.at(step - 8) as Point) as [
    (d: string) => Point,
    (d: string) => Point,
  ];
  for (const [d, top] of [
    ['M0 0C0 4 4 4 4 0', 3],
    ['M0 0Q2 4 4 0', 2],
    ['M-4 0C-4 -4 0 -4 0 0S4 4 4 0', 3],
    ['M-4 0Q-2 -4 0 0T4 0', 2],
    ['M0 0S4 4 4 0', 1.5],
  ] as const) {
    expect(middle(d)[1]).toBeCloseTo(top, 6);
    expect([end(d)]).toEqual(near([[4, 0]]));
  }
});

test('an arc turns around its centre, whatever its flags and its writing', () => {
  const box = (d: string) => {
    const { x, y, width, height } = boxOf(ringsOf(d).flat());
    return [x, y, x + width, y + height].map((value) => Math.round(value * 10) / 10 + 0);
  };
  expect(box('M0 5A5 5 0 0 1 10 5')).toEqual([0, 0, 10, 5]);
  expect(box('M0 5a5 5 0 0010 0')).toEqual([0, 5, 10, 10]);
  // Three quarters of a circle.
  expect(box('M5 0A5 5 0 1 0 10 5')).toEqual([0, 0, 10, 10]);
  // Radii too small: half a circle all the same. Without a radius: a line.
  expect(box('M0 5A1 1 0 0 1 10 5')).toEqual([0, 0, 10, 5]);
  expect(ringsOf('M0 0A0 5 0 0 1 4 0')).toEqual([
    [
      [0, 0],
      [4, 0],
    ],
  ]);
});

test('a ring is empty in the middle', () => {
  const ring = 'M0 5A5 5 0 1 1 10 5A5 5 0 1 1 0 5ZM3 5A2 2 0 1 0 7 5A2 2 0 1 0 3 5Z';
  const rings = ringsOf(ring);
  expect(
    [
      [1, 5],
      [5, 5],
      [5, 1],
      [20, 5],
    ].map((point) => isFilled(rings, point as unknown as Point)),
  ).toEqual([true, false, true, false]);
});

test('the gap between two outlines, turned or not', () => {
  const square = cornersOf({ x: 0, y: 0, width: 10, height: 10 });
  const beside = cornersOf({ x: 13, y: 14, width: 10, height: 10 });
  expect([gapOf(square, beside), distanceOf(square, beside)]).toEqual([4, 5]);
  // Its box covers the corner of the square, not itself.
  const turned = cornersOf({ x: 9, y: 9, width: 10, height: 10 }).map((p) =>
    apply(rotation(45, [14, 14]), p),
  );
  expect(boxOf(turned).x).toBeLessThan(10);
  expect(gapOf(square, turned)).toBeGreaterThan(0);
  expect(gapOf(square, square)).toBe(-10);
});
