import { expect, test } from 'vitest';
import { roundLimits } from './index.ts';
import { randomOf } from './testing.ts';

test.each<[string, number[], number, number, number[]]>([
  ['two digits when they are enough', [10.02, 19.97, 40.4], 1.5, 81, [10, 20, 40]],
  ['a third digit when two limits would merge', [101.1, 106.2], 90, 200, [101, 106]],
  ['a third digit when a limit would reach the lowest value', [104.1], 100, 200, [104]],
  ['a third digit when a limit would reach the highest value', [98.6], 10, 99, [98.6]],
  ['a third digit when a limit would go far into a narrow class', [120, 131], 90, 200, [120, 131]],
  ['the same limits when four digits merge them', [10.00012, 10.00023], 10, 10.0004, [10.00012, 10.00023]],
  ['large and small numbers together', [0.041234, 1_234_567], 0, 9e6, [0.041, 1_200_000]],
  ['negative numbers', [-40.4, -0.123, 19.97], -80, 80, [-40, -0.12, 20]],
  ['a first class that holds the lowest value only', [0, 3.04, 8.41], 0, 20, [0, 3, 8.4]],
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
      expect(Math.abs(value - before)).toBeLessThanOrEqual(Math.abs(before) * 0.05);
    });
  }
});

test('rounding almost never empties a class, even with few features', () => {
  const random = randomOf(3);
  let emptied = 0;
  for (let run = 0; run < 2000; run += 1) {
    const field = Array.from({ length: 10 }, () => Math.round(random() ** 2 * 1000) / 10).sort(
      (a, b) => a - b,
    );
    const [min, max] = [field[0] as number, field[9] as number];
    const limits = [...new Set([field[2], field[4], field[6]] as number[])].filter((limit) => limit < max);
    const rounded = roundLimits(limits, min, max);
    const used = new Set(field.map((value) => rounded.filter((limit) => value > limit).length));
    if (used.size <= limits.length) emptied += 1;
  }
  expect(emptied / 2000).toBeLessThan(0.03);
});
