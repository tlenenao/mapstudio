import { expect, test } from 'vitest';
import type { Rect } from '../schema/index.ts';
import {
  align,
  angleTo,
  boundsOf,
  distribute,
  type Handle,
  insideLasso,
  resizeTurned,
  restack,
  type Turned,
  unionOf,
} from './index.ts';

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const turned = (at: Rect, rotation = 0): Turned => ({ rect: at, rotation });
const free = { keepRatio: false, fromCentre: false, min: 5 };
const centreOf = ({ x, y, width, height }: Rect) => [x + width / 2, y + height / 2] as const;
// Written apart from the code: a point of the block, from -1 to 1 on each side, where it is on the page.
function pointOf({ rect: at, rotation }: Turned, u: number, v: number): [number, number] {
  const [cx, cy] = centreOf(at);
  const angle = (rotation * Math.PI) / 180;
  const [dx, dy] = [(u * at.width) / 2, (v * at.height) / 2];
  return [cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)];
}
const HANDLES: Record<Handle, [number, number]> = {
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
  nw: [-1, -1],
};
// Always the same draws.
function draws(seed: number) {
  let state = seed;
  return (from: number, to: number) => {
    state = (state * 48271) % 2147483647;
    return from + ((to - from) * state) / 2147483647;
  };
}

test('bounds of a turned block', () => {
  const quarter = boundsOf(turned(rect(10, 10, 40, 20), 90));
  expect(quarter.width).toBeCloseTo(20, 9);
  expect(quarter.height).toBeCloseTo(40, 9);
  expect(centreOf(quarter)[0]).toBeCloseTo(30, 9);
  expect(centreOf(quarter)[1]).toBeCloseTo(20, 9);
  const third = boundsOf(turned(rect(0, 0, 40, 20), 30));
  expect(third.width).toBeCloseTo(44.64, 2);
  expect(third.height).toBeCloseTo(37.32, 2);
  expect(boundsOf(turned(rect(3, 4, 40, 20)))).toEqual(rect(3, 4, 40, 20));
});
test('bounds hold the four corners, and no more', () => {
  const draw = draws(7);
  for (let i = 0; i < 1000; i++) {
    const block = turned(rect(draw(-300, 300), draw(-300, 300), draw(1, 400), draw(1, 400)), draw(-180, 180));
    const { x, y, width, height } = boundsOf(block);
    const corners = [
      pointOf(block, -1, -1),
      pointOf(block, 1, -1),
      pointOf(block, 1, 1),
      pointOf(block, -1, 1),
    ];
    const [xs, ys] = [corners.map(([px]) => px), corners.map(([, py]) => py)];
    expect(Math.abs(Math.min(...xs) - x)).toBeLessThan(1e-9);
    expect(Math.abs(Math.max(...xs) - x - width)).toBeLessThan(1e-9);
    expect(Math.abs(Math.min(...ys) - y)).toBeLessThan(1e-9);
    expect(Math.abs(Math.max(...ys) - y - height)).toBeLessThan(1e-9);
  }
});
test('union of several rectangles', () => {
  expect(unionOf([rect(10, 0, 10, 10), rect(-5, 20, 5, 5), rect(12, 2, 1, 1)])).toEqual(rect(-5, 0, 25, 25));
});

test('resizes from a corner or a side, the opposite one stays', () => {
  const block = turned(rect(10, 10, 40, 20));
  expect(resizeTurned(block, 'se', { dx: 10, dy: 5 }, free)).toEqual(rect(10, 10, 50, 25));
  expect(resizeTurned(block, 'nw', { dx: 10, dy: 5 }, free)).toEqual(rect(20, 15, 30, 15));
  // A side only follows its own direction.
  expect(resizeTurned(block, 'n', { dx: 99, dy: -5 }, free)).toEqual(rect(10, 5, 40, 25));
});
test('a quarter turn: the right side is at the bottom of the page', () => {
  const block = turned(rect(0, 0, 40, 20), 90);
  const after = resizeTurned(block, 'e', { dx: 0, dy: 10 }, free);
  expect(after).toMatchObject({ width: 50, height: 20 });
  const [before, now] = [pointOf(block, -1, 0), pointOf(turned(after, 90), -1, 0)];
  expect(now[0]).toBeCloseTo(before[0], 9);
  expect(now[1]).toBeCloseTo(before[1], 9);
});
test('keeps the proportions, around the point that stays', () => {
  const block = turned(rect(0, 0, 40, 20));
  const kept = { ...free, keepRatio: true };
  expect(resizeTurned(block, 'se', { dx: 20, dy: 0 }, kept)).toEqual(rect(0, 0, 60, 30));
  expect(resizeTurned(block, 'se', { dx: 0, dy: 10 }, kept)).toEqual(rect(0, 0, 60, 30));
  // From a side, the other direction grows on both sides alike.
  expect(resizeTurned(block, 'e', { dx: 20, dy: 0 }, kept)).toEqual(rect(0, -5, 60, 30));
  expect(resizeTurned(block, 's', { dx: 0, dy: 10 }, kept)).toEqual(rect(-10, 0, 60, 30));
  // Neither side below the minimum.
  expect(resizeTurned(block, 'se', { dx: -99, dy: -99 }, kept)).toEqual(rect(0, 0, 10, 5));
});
test('from the centre', () => {
  const block = turned(rect(0, 0, 40, 20));
  expect(resizeTurned(block, 'e', { dx: 5, dy: 0 }, { ...free, fromCentre: true })).toEqual(
    rect(-5, 0, 50, 20),
  );
});
test('stops at the minimum, and never turns over', () => {
  const block = turned(rect(0, 0, 40, 20));
  expect(resizeTurned(block, 'se', { dx: -500, dy: -500 }, free)).toEqual(rect(0, 0, 5, 5));
  expect(resizeTurned(block, 'nw', { dx: 500, dy: 500 }, free)).toEqual(rect(35, 15, 5, 5));
  // A block that is already thinner, such as a line, does not jump when it is touched.
  const line = turned(rect(0, 0, 40, 2));
  expect(resizeTurned(line, 'se', { dx: 10, dy: 0 }, free)).toEqual(rect(0, 0, 50, 2));
  expect(resizeTurned(line, 's', { dx: 0, dy: -9 }, free)).toEqual(rect(0, 0, 40, 2));
});
test('whatever the rotation, the opposite point stays and the size follows the pointer', () => {
  const draw = draws(11);
  for (let i = 0; i < 300; i++)
    for (const [handle, [u, v]] of Object.entries(HANDLES) as [Handle, [number, number]][]) {
      const block = turned(rect(draw(0, 200), draw(0, 200), draw(20, 100), draw(20, 100)), draw(-180, 180));
      const by = { dx: draw(-60, 60), dy: draw(-60, 60) };
      for (const keepRatio of [false, true]) {
        const after = resizeTurned(block, handle, by, { ...free, keepRatio });
        const [before, now] = [pointOf(block, -u, -v), pointOf(turned(after, block.rotation), -u, -v)];
        // The rounding to a hundredth of a millimetre, and nothing else.
        expect(Math.hypot(now[0] - before[0], now[1] - before[1])).toBeLessThan(0.008);
        for (const value of Object.values(after)) expect(Math.round(value * 100) / 100).toBe(value);
        expect(Math.min(after.width, after.height)).toBeGreaterThanOrEqual(5);
      }
    }
});

test('the angle of a point: 0 above the block, clockwise', () => {
  const block = rect(0, 0, 40, 20);
  const at = (degrees: number) => {
    const angle = (degrees * Math.PI) / 180;
    return { x: 20 + 30 * Math.sin(angle), y: 10 - 30 * Math.cos(angle) };
  };
  expect(angleTo(block, { x: 20, y: -50 }, null)).toBe(0);
  expect(angleTo(block, { x: 90, y: 10 }, null)).toBe(90);
  expect(angleTo(block, { x: -90, y: 10 }, null)).toBe(-90);
  expect(angleTo(block, at(52), null)).toBe(52);
  expect(angleTo(block, at(52), 15)).toBe(45);
  expect(angleTo(block, at(-180), null)).toBe(180);
  expect(angleTo(block, at(-179), 15)).toBe(180);
  // The exact centre has no angle: no jump to 180.
  expect(angleTo(block, { x: 20, y: 10 }, null)).toBe(0);
});

test('aligns the upright boxes', () => {
  const items = [
    turned(rect(10, 0, 40, 20)),
    turned(rect(30, 40, 40, 20), 90),
    turned(rect(70, 90, 10, 10), 45),
  ];
  const boxes = (rects: Rect[]) =>
    rects.map((at, i) => boundsOf({ ...turned(at), rotation: items[i]?.rotation ?? 0 }));
  const all = unionOf(items.map(boundsOf));
  const places = {
    left: [(box: Rect) => box.x, all.x],
    centre: [(box: Rect) => box.x + box.width / 2, all.x + all.width / 2],
    right: [(box: Rect) => box.x + box.width, all.x + all.width],
    top: [(box: Rect) => box.y, all.y],
    middle: [(box: Rect) => box.y + box.height / 2, all.y + all.height / 2],
    bottom: [(box: Rect) => box.y + box.height, all.y + all.height],
  } as const;
  for (const edge of ['left', 'centre', 'right', 'top', 'middle', 'bottom'] as const) {
    const after = align(items, edge);
    const [read, expected] = places[edge];
    for (const box of boxes(after)) expect(Math.abs(read(box) - expected)).toBeLessThan(0.006);
    // Only one direction moves, and no size changes.
    const still = ['left', 'centre', 'right'].includes(edge) ? 'y' : 'x';
    after.forEach((at, i) => {
      const from = items[i]?.rect;
      expect(at).toMatchObject({ width: from?.width, height: from?.height, [still]: from?.[still] });
    });
  }
  expect(align([], 'left')).toEqual([]);
});
test('distributes: equal spaces, the first and the last do not move', () => {
  const xs = (rects: Rect[]) => rects.map(({ x }) => x);
  const row = (...places: [number, number][]) => places.map(([x, width]) => turned(rect(x, 0, width, 10)));
  expect(xs(distribute(row([0, 10], [10, 10], [100, 10]), 'x'))).toEqual([0, 50, 100]);
  // In the order received, whatever the places.
  expect(xs(distribute(row([100, 10], [0, 10], [10, 10]), 'x'))).toEqual([100, 0, 50]);
  // Uneven widths: 10, then 40, then 10.
  expect(xs(distribute(row([0, 10], [12, 40], [100, 10]), 'x'))).toEqual([0, 35, 100]);
  // Too tight: they overlap by the same amount.
  expect(xs(distribute(row([0, 40], [5, 40], [40, 40]), 'x'))).toEqual([0, 20, 40]);
  // Two blocks have nothing between them.
  expect(xs(distribute(row([0, 10], [70, 10]), 'x'))).toEqual([0, 70]);
  const column = [turned(rect(3, 0, 10, 10)), turned(rect(4, 15, 40, 20), 90), turned(rect(5, 90, 10, 10))];
  const after = distribute(column, 'y');
  const middle = boundsOf(turned(after[1] ?? rect(0, 0, 1, 1), 90));
  expect(middle.y - 10).toBeCloseTo(90 - middle.y - middle.height, 9);
  expect(xs(after)).toEqual([3, 4, 5]);
  expect(distribute([], 'x')).toEqual([]);
});

test('puts blocks in front of or behind the others', () => {
  const all = [
    { id: 'a', z: 7 },
    { id: 'b', z: 2 },
    { id: 'c', z: 9 },
    // Same rank as b, later on the page: above it.
    { id: 'd', z: 2 },
    { id: 'e', z: 30 },
  ];
  const order = (ids: string[], to: Parameters<typeof restack>[2]) => {
    const ranks = restack(all, ids, to);
    expect([...ranks.values()].toSorted((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    return [...ranks]
      .toSorted(([, a], [, b]) => a - b)
      .map(([id]) => id)
      .join('');
  };
  expect(order([], 'front')).toBe('bdace');
  expect(order(['a', 'b'], 'front')).toBe('dceba');
  expect(order(['e', 'a'], 'back')).toBe('aebdc');
  expect(order(['d'], 'forward')).toBe('badce');
  expect(order(['a'], 'backward')).toBe('badce');
  // Neighbours go together.
  expect(order(['b', 'd'], 'forward')).toBe('abdce');
  expect(order(['a', 'c'], 'backward')).toBe('bacde');
  // Already at the end, and an unknown block.
  expect(order(['c', 'e'], 'forward')).toBe('bdace');
  expect(order(['b', 'x'], 'backward')).toBe('bdace');
});

test('the lasso takes what it touches', () => {
  const items = [
    { id: 'inside', ...turned(rect(10, 10, 5, 5)) },
    { id: 'crossed', ...turned(rect(40, 20, 40, 5)) },
    { id: 'edge', ...turned(rect(50, 40, 10, 10)) },
    { id: 'away', ...turned(rect(51, 0, 10, 10)) },
    { id: 'around', ...turned(rect(-100, -100, 400, 400), 20) },
    // The box of this one reaches the lasso, not the block.
    { id: 'near', ...turned(rect(44, 46, 40, 40), 45) },
  ];
  expect(insideLasso(rect(0, 0, 50, 50), items)).toEqual(['inside', 'crossed', 'edge', 'around']);
  expect(boundsOf(items[5] as Turned).x).toBeLessThan(50);
});
