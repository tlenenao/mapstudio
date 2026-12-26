import { expect, test } from 'vitest';
import { fittingScale } from './fitting.ts';

test('an extent fits whole in its frame', () => {
  // 1 800 m on 180 mm: 1:10 000.
  expect(fittingScale({ width: 1800, height: 10 }, { width: 180, height: 120 })).toBeCloseTo(10_000);
  expect(fittingScale({ width: 10, height: 1800 }, { width: 180, height: 120 })).toBeCloseTo(15_000);
});
test('a turned extent is whole too, at any angle, and one that is not turned keeps its scale', () => {
  const [extent, frame] = [
    { width: 1800, height: 700 },
    { width: 180, height: 43 },
  ];
  expect(fittingScale(extent, frame, 0)).toBe(fittingScale(extent, frame));
  expect(fittingScale(extent, frame, 90)).toBeCloseTo((1800 / 43) * 1000);
  for (const degrees of [-180, -135, -90, -30, 0, 12.5, 45, 90, 180]) {
    const angle = (degrees * Math.PI) / 180;
    const perMetre = 1000 / fittingScale(extent, frame, degrees);
    const corners = [-1, 1].map((side) => [
      Math.abs(900 * Math.cos(angle) - side * 350 * Math.sin(angle)) * perMetre,
      Math.abs(900 * Math.sin(angle) + side * 350 * Math.cos(angle)) * perMetre,
    ]);
    const [x, y] = [0, 1].map((axis) => Math.max(...corners.map((corner) => corner[axis] ?? 0))) as [
      number,
      number,
    ];
    expect(x, `${degrees}`).toBeLessThanOrEqual(90 + 1e-9);
    expect(y, `${degrees}`).toBeLessThanOrEqual(21.5 + 1e-9);
    // No farther than it takes.
    expect(Math.max(x / 90, y / 21.5), `${degrees}`).toBeCloseTo(1);
  }
});
