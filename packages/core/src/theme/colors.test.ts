import { expect, test } from 'vitest';
import { contrastRatio, luminance } from '../schema/index.ts';
import { ramp, readable, withLuminance } from './colors.ts';

const hueOf = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ];
  return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;
};
const saturationOf = (hex: string) => {
  const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  const [top, bottom] = [Math.max(...channels), Math.min(...channels)];
  return (top - bottom) / (1 - Math.abs(top + bottom - 1));
};

test('a colour that is readable already stays as it is', () => {
  expect(readable('#1f5a96', '#ffffff', 4.5)).toBe('#1f5a96');
});
test.each(['#ffff00', '#ff9d5c', '#7fd0ff'])('%s darkens just enough on white, with its hue', (color) => {
  const result = readable(color, '#ffffff', 4.5);
  expect(contrastRatio(result, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(result, '#ffffff')).toBeLessThanOrEqual(4.8);
  expect(Math.abs(hueOf(result) - hueOf(color))).toBeLessThanOrEqual(2);
});
test('goes towards black or white, whichever is readable first', () => {
  expect(luminance(readable('#1f5a96', '#101820', 4.5))).toBeGreaterThan(luminance('#1f5a96'));
  // White never reaches 4.5:1 on this grey.
  expect(luminance(readable('#8f8f8f', '#7f7f7f', 4.5))).toBeLessThan(luminance('#7f7f7f'));
});
test.each([
  ['#1f5a96', '#101820'],
  ['#8a2f4d', '#000000'],
  ['#c98a5e', '#ffffff'],
])('%s keeps its hue and its saturation on %s', (color, background) => {
  const result = readable(color, background, 4.5);
  expect(result).not.toBe(color);
  expect(Math.abs(hueOf(result) - hueOf(color))).toBeLessThanOrEqual(2);
  expect(Math.abs(saturationOf(result) - saturationOf(color))).toBeLessThanOrEqual(0.02);
});
test('gives the best there is when no colour reaches the ratio', () => {
  expect(readable('#1f5a96', '#7f7f7f', 7)).toBe('#000000');
  expect(readable('#1f5a96', '#5f5f5f', 7)).toBe('#ffffff');
});
test.each([
  ['#ffffff', '#1f5a96'],
  // In plain RGB, the last steps would be lighter than the ones before.
  ['#ffff00', '#0000ff'],
  ['#f3f5f7', '#000000'],
])('a ramp from %s to %s only darkens, and keeps its ends', (from, to) => {
  const steps = ramp(from, to, 5);
  expect(steps).toHaveLength(5);
  expect([steps[0], steps[4]]).toEqual([from, to]);
  const levels = steps.map(luminance);
  for (const [i, level] of levels.slice(1).entries()) expect(level).toBeLessThan(levels[i] as number);
});
test.each(['#000000', '#ffffff', '#e30613', '#1f5a96'])('%s takes the luminance asked for', (color) => {
  for (const wanted of [0.05, 0.3, 0.8])
    expect(Math.abs(luminance(withLuminance(color, wanted)) / wanted - 1)).toBeLessThan(0.02);
});
