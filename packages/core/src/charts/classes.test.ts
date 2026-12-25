import { expect, test } from 'vitest';
import { classesFor } from './classes.ts';

const sizes = (values: readonly number[], count = 5) => {
  const { limits, classOf } = classesFor(values, count);
  return limits
    .map((_, i) => i)
    .concat(limits.length)
    .map((i) => values.filter((v) => classOf(v) === i).length);
};

test('as many values in each class, with limits of two significant digits', () => {
  const values = Array.from({ length: 100 }, (_, i) => 1013 + 37 * i);
  const { limits, classOf } = classesFor(values, 5);
  expect(limits).toEqual([1700, 2500, 3200, 3900]);
  for (const size of sizes(values)) expect(Math.abs(size - 20)).toBeLessThan(3);
  // A value on a limit opens the class above.
  expect([1699, 1700, 2499, 2500, 9999].map(classOf)).toEqual([0, 1, 1, 2, 4]);
});
test('the order of the values changes nothing, and they are left as they are', () => {
  const values = [5, 1, 4, 2, 3];
  expect(classesFor(values, 3).limits).toEqual(classesFor([1, 2, 3, 4, 5], 3).limits);
  expect(values).toEqual([5, 1, 4, 2, 3]);
});
test('fewer classes when limits meet, and never an empty one', () => {
  expect(classesFor([7, 7, 7], 5).limits).toEqual([]);
  expect(classesFor([], 5).limits).toEqual([]);
  expect(classesFor([1, 2, 3], 1).limits).toEqual([]);
  for (const values of [
    [1, 1, 1, 1, 100],
    [1, 2],
    [1, 1, 2, 2, 3],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 5],
    [-9, -1, 4],
  ])
    for (const count of [2, 3, 5]) {
      expect(sizes(values, count).length).toBeGreaterThan(1);
      expect(sizes(values, count), `${values}`).not.toContain(0);
    }
});
test('a value that comes back often does not take all the classes', () => {
  const others = Array.from({ length: 15 }, (_, i) => 3 * (i + 1));
  const values = [...Array(85).fill(0), ...others];
  expect(classesFor(values, 5).limits).toHaveLength(4);
  // The zeros, and those just above, then as many different values in each.
  expect(sizes([...new Set(values)])).toEqual(expect.arrayContaining([3, 3, 3]));
  expect(classesFor([1, 1, 1, 2, 3, 4], 2).limits).toEqual(classesFor([1, 2, 3, 4], 2).limits);
});
test('close values take more digits rather than one class', () => {
  const { limits, classOf } = classesFor([1012, 1014, 1016, 1018], 2);
  expect(limits).toHaveLength(1);
  expect([1012, 1018].map(classOf)).toEqual([0, 1]);
  expect(classesFor([1e300, -1e300], 5).limits).toHaveLength(1);
});
