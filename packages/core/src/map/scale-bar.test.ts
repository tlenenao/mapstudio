import { expect, test } from 'vitest';
import { scaleBar, writeDistance } from './scale-bar.ts';

const at45 = { x: 0, y: 5_621_521, wkid: 3857, scale: 100_000 };
test('the bar is measured on the ground, not on the map', () => {
  const { millimetres, metres } = scaleBar(at45, 120);
  // 100 mm of paper hold 10 km of map, and 7.07 km of ground.
  expect(metres / millimetres).toBeCloseTo(70.71, 1);
});
test('a round length, a fair part of the frame, at every scale', () => {
  for (let scale = 100; scale < 1e8; scale *= 1.07) {
    const { millimetres, metres } = scaleBar({ ...at45, wkid: 32631, scale }, 120);
    expect(['1', '2', '5']).toContain(metres.toExponential().split('e')[0]);
    // From 2 to 5 is more than from 15 to 35: a hair under in between.
    expect(millimetres / 120).toBeGreaterThanOrEqual(0.139);
    expect(millimetres / 120).toBeLessThanOrEqual(0.35);
  }
});
test('metres, then kilometres', () => {
  expect([0.5, 200, 1000, 50_000].map(writeDistance)).toEqual([
    ...['0,5\u00a0m', '200\u00a0m', '1\u00a0km', '50\u00a0km'],
  ]);
});
