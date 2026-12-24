import { expect, test } from 'vitest';
import { groundFactor, viewScale } from './index.ts';

// 45° north: y = 5 621 521 m.
const at45 = { x: 0, y: 5_621_521, wkid: 3857, scale: 25_000 };

test('the ground is shorter than the map in Web Mercator', () => {
  expect(groundFactor(at45)).toBeCloseTo(Math.SQRT1_2, 3);
  expect(groundFactor({ ...at45, y: -at45.y, wkid: 102100 })).toBeCloseTo(Math.SQRT1_2, 3);
  // Its older numbers.
  for (const wkid of [102113, 3785, 900913])
    expect(groundFactor({ ...at45, wkid })).toBeCloseTo(Math.SQRT1_2, 3);
  expect(groundFactor({ ...at45, y: 0 })).toBe(1);
});
test('a local projection in metres is the ground', () => {
  expect(groundFactor({ ...at45, wkid: 32631 })).toBe(1);
});
test('the view shows what the frame shows', () => {
  // 96 pixels for an inch, 25.4 mm: the same scale.
  expect(viewScale(at45, 25.4, 96)).toBeCloseTo(25_000, 6);
  // Twice the pixels: twice as close.
  expect(viewScale(at45, 25.4, 192)).toBeCloseTo(12_500, 6);
  // 180 mm at 1:25,000 are 4,500 m, on 600 pixels: 7.5 m for a pixel.
  expect((viewScale(at45, 180, 600) * 0.0254) / 96).toBeCloseTo(7.5, 9);
});
