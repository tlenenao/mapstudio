import * as d3 from 'd3-array';
import { expect, test } from 'vitest';
import { quantile, tickStep, ticks } from './steps.ts';

// d3-array is the reference.
const ENDS = [
  -1e300, -98765.4321, -7, -1, -0.3, 0, 1e-12, 0.07, 0.1, 1, 2.5, 3, 10, 99.99, 1234567, 1e15, 1e300,
];

test('the steps and the ticks are those of d3', () => {
  for (const low of ENDS)
    for (const high of ENDS.filter((end) => end >= low))
      for (const count of [1, 2, 3, 4, 5, 20]) {
        expect(tickStep(low, high, count), `${low} ${high} ${count}`).toBe(d3.tickStep(low, high, count));
        if (low < high) expect(ticks(low, high, count)).toEqual(d3.ticks(low, high, count));
      }
});
test('the quantiles are those of d3, in any order', () => {
  for (let i = 1; i < 60; i++) {
    const values = Array.from({ length: i }, (_, j) => Math.sin(i * j) * 10 ** (j % 7));
    for (const share of [0, 0.2, 1 / 3, 0.5, 0.6, 0.8, 1])
      expect(quantile(values, share)).toBe(d3.quantile(values, share));
  }
  expect(quantile([], 0.5)).toBe(0);
});
test('what is not a number is left out of the quantiles, as in d3', () => {
  const values = [5, Number.NaN, 1, 3, Number.NaN, 2];
  for (const share of [0, 0.4, 0.5, 1]) expect(quantile(values, share)).toBe(d3.quantile(values, share));
  expect(quantile([Number.NaN], 0.5)).toBe(0);
});
