import { expect, test } from 'vitest';
import { roundLimits } from './index.ts';
import { randomOf } from './testing.ts';

test.each<[string, number[], number, number, number[]]>([
  ['two digits when they are enough', [9.96, 19.6, 40.4], 1.5, 81, [10, 20, 41]],
  ['a third digit when a second one would go too far', [10.02, 19.97, 40.4], 1.5, 81, [10.1, 20, 40.4]],
  ['a fourth digit when a third one would go too far', [101.13, 106.22], 90, 200, [101.2, 106.3]],
  ['a third digit when a limit would reach the lowest value', [104.1], 100, 200, [104.1]],
  ['a third digit when a limit would reach the highest value', [98.6], 10, 99, [98.6]],
  ['a third digit when a limit would go far into a narrow class', [120, 131], 90, 200, [120, 131]],
  ['the same limits when four digits merge them', [10.00012, 10.00023], 10, 10.0004, [10.00012, 10.00023]],
  ['large and small numbers together', [0.041234, 1_234_567], 0, 9e6, [0.0413, 1_240_000]],
  ['negative numbers go up too, towards zero', [-40.4, -9.96, 19.97], -80, 80, [-40, -9.9, 20]],
  ['a first class that holds the lowest value only', [0, 3.04, 8.41], 0, 20, [0, 3.1, 8.5]],
  ['no limit', [], 0, 1, []],
])('%s', (_, limits, min, max, expected) => {
  expect(roundLimits(limits, min, max)).toEqual(expected);
});

test('random limits stay distinct, in order, inside the values, and close to what they were', () => {
  const random = randomOf(1);
  for (let run = 0; run < 5000; run += 1) {
    const size = 10 ** (random() * 12 - 6);
    const values = Array.from({ length: 8 }, () => (random() - 0.3) * size).sort((a, b) => a - b);
    const [min, max] = [values[0] as number, values[7] as number];
    const limits = values.slice(1, 7);
    const rounded = roundLimits(limits, min, max);
    expect(rounded).toHaveLength(6);
    [min, ...rounded, max].forEach((value, i, all) => {
      if (i > 0) expect(value).toBeGreaterThan(all[i - 1] as number);
    });
    rounded.forEach((value, i) => {
      const before = limits[i] as number;
      const width = Math.min(
        before - ([min, ...limits][i] as number),
        ([...limits, max][i + 1] as number) - before,
      );
      expect(value).toBeGreaterThanOrEqual(before);
      expect(value - before).toBeLessThanOrEqual(width * 0.05);
    });
  }
});

test('rounding up keeps the count of features of each class: values on a limit, and equal ones', () => {
  const field = [12.5, 25, 25, 33.33, 33.33, 33.33, 50, 50, 66.67, 75, 100, 100];
  const rounded = roundLimits([25, 33.333, 50, 75], 12.5, 100);
  expect(countsOf(field, rounded)).toEqual([3, 3, 2, 2, 2]);
});

// How many values each class holds: one on a limit is in the class below.
const countsOf = (field: readonly number[], limits: readonly number[]) =>
  [...limits, Number.POSITIVE_INFINITY].map(
    (end, i, ends) =>
      field.filter((value) => value <= end && (i === 0 || value > (ends[i - 1] as number))).length,
  );
test('limits at the quantiles: rounding never empties a class', () => {
  const random = randomOf(3);
  for (let run = 0; run < 5000; run += 1) {
    const size = 10 ** (random() * 10 - 4);
    const start = random() < 0.5 ? 0 : -random() * size;
    const digits = 1 + Math.floor(random() * 4);
    const field = Array.from({ length: 5 + Math.floor(random() * 60) }, () =>
      Number((start + random() ** 2 * size).toPrecision(digits)),
    ).sort((a, b) => a - b);
    const [min, max] = [field[0] as number, field.at(-1) as number];
    const classes = 2 + Math.floor(random() * 6);
    const limits = [
      ...new Set(
        Array.from(
          { length: classes - 1 },
          (_, i) => field[Math.ceil(((i + 1) / classes) * field.length) - 1] as number,
        ),
      ),
    ].filter((limit) => limit < max);
    const rounded = roundLimits(limits, min, max);
    expect(Math.min(...countsOf(field, rounded)), `${field} | ${limits} | ${rounded}`).toBeGreaterThan(0);
  }
});
