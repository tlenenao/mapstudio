import { expect, test } from 'vitest';
import { NONE } from '../runtime/compute.ts';
import { cut, sharedGroups } from './groups.ts';

const sizes = (groups: readonly (readonly string[])[] | null) => groups?.map((group) => group.join(''));
const cutOf = (counts: readonly (readonly number[])[], threshold: number) =>
  cut([...'ABCDEFGH'].slice(0, counts.length), counts, threshold);

test('a line of members is cut where enough rows are left on both sides', () => {
  expect(sizes(cutOf([[10], [2], [9], [0], [6]], 5))).toEqual(['A', 'BC', 'D', 'E']);
  // The end of the line: 2 rows alone.
  expect(sizes(cutOf([[10], [9], [2]], 5))).toEqual(['A', 'BC']);
  expect(sizes(cutOf([[0], [0], [0]], 5))).toEqual(['A', 'B', 'C']);
  // Two cases: enough rows in one of them only.
  expect(
    sizes(
      cutOf(
        [
          [10, 1],
          [10, 8],
        ],
        5,
      ),
    ),
  ).toEqual(['AB']);
});

test('nothing at all when the whole is too small in a single case', () => {
  expect(cutOf([[2], [2]], 5)).toBeNull();
  expect(
    cutOf(
      [
        [10, 4],
        [10, 0],
      ],
      5,
    ),
  ).toBeNull();
  expect(sizes(cutOf([[2], [3]], 5))).toEqual(['AB']);
});

const members = ['A', 'B', 'C', 'D', 'E', NONE].map((key) => ({ key, name: `Zone ${key}` }));
const table = (counts: Record<string, number>, previous: Record<string, number> = {}) => ({
  current: new Map(Object.entries(counts)),
  previous: new Map(Object.entries(previous)),
});

test('groups have the names of the public list, and rows that are not in it are at the end', () => {
  const groups = sharedGroups([''], [{ of: [], counts: table({ A: 9, C: 2, [NONE]: 2, D: 7 }) }], members, 5);
  expect(groups).toEqual([
    { key: 'A', label: 'Zone A', members: ['A'], counts: { 'current ': 9, 'previous ': 0 } },
    { key: 'B', label: 'Zone B', members: ['B'], counts: { 'current ': 0, 'previous ': 0 } },
    {
      ...{ key: 'C', label: 'Zone C, Zone D, Zone E et hors liste ensemble', members: ['C', 'D', 'E', NONE] },
      counts: { 'current ': 11, 'previous ': 0 },
    },
  ]);
});

test('two conditions make four cases, the rows with neither only when the page counts them', () => {
  const all = { of: [], counts: table({ A: 12, B: 12 }) };
  const [a, b, both] = [
    { of: ['a'], counts: table({ A: 6, B: 6 }) },
    { of: ['b'], counts: table({ A: 6, B: 6 }) },
    { of: ['a', 'b'], counts: table({ A: 5, B: 5 }) },
  ];
  // Neither: 5 in each. One without the other: 1.
  expect(sharedGroups(['', 'a', 'b'], [all, a, b, both], members, 3)).toBeNull();
  const twin = { of: ['b'], counts: table({ A: 6, B: 6 }) };
  const same = { of: ['a', 'b'], counts: table({ A: 6, B: 6 }) };
  expect(sharedGroups(['a', 'b'], [a, twin, same], members, 3)?.map(({ key }) => key)).toContain('B');
  // Counts that do not go together: the layer changed between them.
  expect(() => sharedGroups(['a', 'b'], [a, b, { ...both, counts: table({ A: 7 }) }], members, 3)).toThrow(
    'changed',
  );
});
