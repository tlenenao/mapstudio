import { expect, test } from 'vitest';
import { pinned, type Row, type Unknown } from './bounds.ts';

const count = (low = 0): Unknown => ({ low, step: 1 });
const any: Unknown = { low: 0, step: 0 };
const sum = (value: number, ...unknowns: number[]): Row => ({
  terms: unknowns.map((unknown) => [unknown, 1]),
  value,
});
const found = (unknowns: Unknown[], ...rows: Row[]) =>
  [...pinned(unknowns, rows, { left: 1e6, answers: new Map() }).found]
    .map(([unknown, value]) => [unknown, value || 0])
    .sort();

test('unknowns that can take several values stay unknown', () => {
  expect(found([count(), count()])).toEqual([]);
  expect(found([count(), count()], sum(5, 0, 1))).toEqual([]);
  expect(found([any, any], sum(1, 0, 1))).toEqual([]);
});

test('a sum without any limit is not known', () => {
  // The mean of `any` is 1.4, and its number is a multiple of 5.
  const mean: Row = {
    terms: [
      [0, 5],
      [1, -7],
    ],
    value: 0,
  };
  expect(found([any, { low: 5, step: 5 }], mean)).toEqual([]);
});

test('nothing left is nothing for each', () => {
  expect(found([count(), any], sum(0, 0, 1))).toEqual([
    [0, 0],
    [1, 0],
  ]);
});

test('at least one of each', () => {
  expect(found([count(1), count(1)], sum(2, 0, 1))).toEqual([
    [0, 1],
    [1, 1],
  ]);
  expect(found([count(1), count(1)], sum(3, 0, 1))).toEqual([]);
});

test('several equations together, and apart', () => {
  // a + b = 7, b + c = 9, a + c = 6; d + e = 4 says nothing.
  const all = [count(), count(), count(), count(), count()];
  expect(found(all, sum(7, 0, 1), sum(9, 1, 2), sum(6, 0, 2), sum(4, 3, 4))).toEqual([
    [0, 2],
    [1, 5],
    [2, 4],
  ]);
});

test('the only multiple between the bounds', () => {
  // 7a + 13b = 20, seen as the denominators of 1/7 and 5/13: 7 and 14 are possible, 13 alone; then only 7 is.
  const parts = [
    { low: 1, step: 7 },
    { low: 1, step: 13 },
  ];
  expect(found(parts, sum(20, 0, 1))).toEqual([
    [0, 7],
    [1, 13],
  ]);
  expect(found(parts, sum(33, 0, 1))).toEqual([]);
});

test('lows that the equations contradict are forgotten', () => {
  expect(found([count(1), count(1)], sum(1, 0, 1))).toEqual([]);
  expect(found([count(1), count(1)], sum(0, 0, 1))).toEqual([
    [0, 0],
    [1, 0],
  ]);
});

test('equations without any possible answer still say what is determined', () => {
  expect(found([count(), count()], sum(-3, 0, 1))).toEqual([]);
  const rows = [
    sum(-3, 0, 1),
    {
      terms: [
        [0, 1],
        [1, -1],
      ],
      value: 1,
    } satisfies Row,
  ];
  expect(found([count(), count()], ...rows).map(([unknown]) => unknown)).toEqual([0, 1]);
  expect(found([count(), count()], sum(Number.NaN, 0, 1), sum(4, 0)).map(([unknown]) => unknown)).toEqual([
    0, 1,
  ]);
});

test('a value that nobody computed does not free the others of their bounds', () => {
  expect(found([count(1), count(1), count()], sum(2, 0, 1), sum(Number.NaN, 1, 2))).toEqual(
    expect.arrayContaining([
      [0, 1],
      [1, 1],
    ]),
  );
});

test('what is too large or too long to check is told', () => {
  const answers = () => new Map();
  const rows = [sum(9, 0, 1), sum(8, 1, 2)];
  const some = [count(), count(), count(), count(), count()];
  const all = [...rows, sum(0, 3, 4)];
  expect(pinned(some, all, { left: 30, answers: answers() })).toEqual({
    found: new Map([
      [3, 0],
      [4, 0],
    ]),
    unchecked: [[0, 1, 2]],
  });
  const large = [sum(60_000_000, 0, 1)];
  expect(pinned([count(), count()], large, { left: 1e6, answers: answers() }).unchecked).toEqual([[0, 1]]);
  expect(pinned([any, any], large, { left: 1e6, answers: answers() }).unchecked).toEqual([]);
});

test('large sums are read in larger units', () => {
  // Three sums of about 60 000 each time, with their means: 2 and 3 are the only counts left.
  const mean = (of: number, count: number, value: number): Row => ({
    terms: [
      [of, 1],
      [count, -value],
    ],
    value: 0,
  });
  const some = [any, any, count(1), count(1)];
  const near = (unknowns: Unknown[], ...rows: Row[]) =>
    found(unknowns, ...rows).map(([unknown, value]) => [unknown, Number((value as number).toPrecision(10))]);
  const means = [mean(0, 2, 60_000), mean(1, 3, 61_000.5)];
  expect(near(some, ...means, sum(303_001.5, 0, 1), sum(5, 2, 3))).toEqual([
    [0, 120_000],
    [1, 183_001.5],
    [2, 2],
    [3, 3],
  ]);
  // Two thousand million, where a unit of the sum is lost in the bounds of the counts.
  const many = [mean(0, 2, 60_000), mean(1, 3, 60_001)];
  const total = 20_000 * 60_000 + 15_000 * 60_001;
  expect(near(some, ...many, sum(total, 0, 1), sum(35_000, 2, 3))).toEqual([
    [0, 1_200_000_000],
    [1, 900_015_000],
    [2, 20_000],
    [3, 15_000],
  ]);
  expect(near(some, ...many, sum(total, 0, 1))).toEqual([]);
  // Another field, a thousand million times smaller, keeps its own unit.
  const hours = [any, any, any, any, count(1), count(1)];
  const both = [mean(0, 4, 6e8), mean(1, 5, 5e8), mean(2, 4, 0.5), mean(3, 5, 0.25)];
  expect(near(hours, ...both, sum(2.7e9, 0, 1), sum(1.75, 2, 3))).toEqual([
    [0, 1.2e9],
    [1, 1.5e9],
    [2, 1],
    [3, 0.75],
    [4, 2],
    [5, 3],
  ]);
  // The means of one field are too far apart: told, not guessed.
  const apart = [mean(0, 2, 1), mean(1, 3, 1e9), sum(9e9, 0, 1), sum(50, 2, 3)];
  expect(pinned(some, apart, { left: 1e6, answers: new Map() }).unchecked).toEqual([[0, 2, 1, 3]]);
});

test('a step that no value between the bounds respects is forgotten', () => {
  // A mean of 12.34 is 617 for 50, but one value of 12.34 has the same.
  expect(found([{ low: 1, step: 50 }, count(1)], sum(4, 0, 1), sum(2, 1))).toEqual([
    [0, 2],
    [1, 2],
  ]);
  expect(found([{ low: 1, step: 50 }, count(1)], sum(4, 0, 1))).toEqual([]);
});

test('a group whose table alone is too much is told', () => {
  // Each unknown with the next one: 1100 × 1099.
  const size = 1100;
  const chain = Array.from({ length: size - 1 }, (_, i) => sum(9, i, i + 1));
  const all = Array.from({ length: size }, () => count());
  const { found, unchecked } = pinned(all, chain, { left: 0, answers: new Map() });
  expect(found.size).toBe(0);
  expect(unchecked.map((members) => members.length)).toEqual([size]);
});
