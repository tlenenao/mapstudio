import { expect, test } from 'vitest';
import { numberIn } from '../numbers.ts';
import { placeIn } from './ChartOptionsFields.tsx';

test.each([
  ['12,5', 12.5],
  ['12.5', 12.5],
  [' 1 200 ', 1200],
  ['1\u202f200', 1200],
  ['−3', -3],
  ['-3', -3],
  ['', null],
  ['1,2,3', null],
  ['1e5', null],
  ['Infinity', null],
  ['0x10', null],
  ['1234567890123456', null],
])('the number in "%s"', (text, value) => {
  expect(numberIn(text)).toBe(value);
});

test.each([
  [[51, 45, 37, 20], 40],
  [[1204, 1198], 1201],
  [[10, 20, 30], 25],
  [[-5, 5], 1],
  [[-30, -80], -50],
  [[0.12, 0.34], 0.2],
  [[7, 7], 4],
  [[0], 0.1],
  [[], 1],
])('the round place proposed among %j', (values, at) => {
  const { from, at: found, to } = placeIn(values);
  expect(found).toBe(at);
  // Never on the axis, and never a value of the data.
  expect(found).not.toBe(0);
  expect(values).not.toContain(found);
  expect(from).toBeLessThan(found);
  expect(to).toBeGreaterThan(found);
});
