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
  // 7a + 13b = 20, seen as the denominators of 1/7 and 5/13: 7 and 14 are possible, 13 alone.
  const parts = [
    { low: 1, step: 7 },
    { low: 1, step: 13 },
  ];
  expect(found(parts, sum(20, 0, 1))).toEqual([[1, 13]]);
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
