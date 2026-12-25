import { expect, test } from 'vitest';
import { groups, masked, resultOf } from '../charts/testing/index.ts';
import { orderShown } from './masked-order.ts';
import type { DataPoint, DataResult } from './result.ts';

const OTHERS: DataPoint = { key: '__others__', label: 'Autres', value: 90 };
const hidden = (key: string, label: string): DataPoint => ({ ...masked(key), label });
const keysOf = (result: DataResult) => result.points.map(({ key }) => key);
const [a, b, c] = groups(10, 30, 20) as [DataPoint, DataPoint, DataPoint];

test('without anything hidden, the order may say more than the values: it stays', () => {
  const result = resultOf({ points: [a, b, c, OTHERS] });
  expect(orderShown(result)).toBe(result);
});

test('with a hidden group: what is shown by value, the others, then what is hidden by label', () => {
  const points = [hidden('1', 'Zinc'), a, OTHERS, b, hidden('2', 'Étain'), c, hidden('3', 'Fer')];
  const result = resultOf({ points });
  expect(keysOf(orderShown(result))).toEqual([b.key, c.key, a.key, '__others__', '2', '3', '1']);
  // Another indicator gave the order of what is shown.
  expect(keysOf(orderShown(result, true))).toEqual([a.key, b.key, c.key, '__others__', '2', '3', '1']);
  // Once more, nothing moves.
  expect(orderShown(orderShown(result))).toEqual(orderShown(result));
});

test('« Autres » hidden are the last ones', () => {
  const points = [a, { ...OTHERS, value: null, masked: true as const }, hidden('1', 'Zinc')];
  expect(keysOf(orderShown(resultOf({ points })))).toEqual([a.key, '1', '__others__']);
});

test('periods keep their order', () => {
  const grouping = { kind: 'time', unit: 'month' } as const;
  const points = [hidden('2024-01', 'z'), { key: '2024-02', label: 'a', value: 4 }];
  expect(keysOf(orderShown(resultOf({ grouping, points })))).toEqual(['2024-01', '2024-02']);
});

test('no number is shown for a whole column: by label, those that are hidden whole at the end', () => {
  const split = { kind: 'dimension', dimension: 'kind', name: 'Type' } as const;
  const column = (key: string, x: number | null, y: number | null) => ({
    ...{ key, label: key },
    points: [x, y].map(
      (value, i): DataPoint =>
        value === null ? masked(`${i}`) : { key: `${i}`, label: `${i}`, value: value },
    ),
  });
  const points = [0, 1].map((i) => ({ key: `${i}`, label: `${i}`, value: 100 + 100 * i }));
  const series = [
    column('v', null, null),
    column('z', 50, 90),
    column('a', 40, null),
    column('d', null, null),
  ];
  const after = orderShown(resultOf({ points, split, series }));
  expect(after.series?.map(({ key }) => key)).toEqual(['a', 'z', 'd', 'v']);
  // The points follow in each column.
  expect(keysOf(after)).toEqual(['1', '0']);
  for (const one of after.series ?? []) expect(one.points.map(({ key }) => key)).toEqual(['1', '0']);
});
