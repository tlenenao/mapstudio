import { expect, test } from 'vitest';
import { numberIn } from './ChartOptionsFields.tsx';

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
