import { expect, test } from 'vitest';
import { disclose } from './disclosure.ts';

const hide = (counts: number[], threshold = 10) => {
  const { hidden, total } = disclose(counts, threshold);
  return [counts.map((count, index) => (hidden.has(index) ? null : count)), total];
};
test.each<[number[], (number | null)[], boolean]>([
  [[51, 45, 37], [51, 45, 37], false],
  // Zero is shown, and hiding it would protect nothing.
  [[51, 0, 37], [51, 0, 37], false],
  [[51, 6, 0, 29], [51, null, 0, null], false],
  [[51, 6, 8, 29], [51, null, null, 29], false],
  // 1 + 1: the total minus the others would give both.
  [[51, 1, 1, 29], [51, null, null, null], false],
  [[51, 9, 9, 9], [null, null, null, null], false],
  [[0, 6, 0], [0, null, 0], true],
  [[0, 0], [0, 0], false],
  [[6], [null], true],
])('%j', (counts, shown, total) => {
  expect(hide(counts)).toEqual([shown, total]);
});
test('no hidden count can be recovered by someone who knows the rule', () => {
  const threshold = 3;
  // Every table of four counts from 0 to 7, grouped by what a reader sees.
  const seen = new Map<string, number[][]>();
  for (let n = 0; n < 8 ** 4; n++) {
    const counts = [n & 7, (n >> 3) & 7, (n >> 6) & 7, n >> 9];
    const { hidden, total } = disclose(counts, threshold);
    const shown = counts.map((count, index) => (hidden.has(index) ? null : count));
    const key = JSON.stringify([shown, total ? null : counts.reduce((sum, count) => sum + count, 0)]);
    seen.set(key, [...(seen.get(key) ?? []), counts]);
  }
  for (const [key, tables] of seen) {
    const [shown] = JSON.parse(key) as [(number | null)[], number | null];
    shown.forEach((count, index) => {
      if (count === null) expect(new Set(tables.map((table) => table[index])).size).toBeGreaterThanOrEqual(2);
    });
  }
});

test('no hidden rate can be recovered by someone who knows the rule and the denominators', () => {
  // Judging the two parts apart, smallest first, gives 9 of 13 away in 7/17, 9/13, 5/16.
  for (const [threshold, of] of [
    [5, [17, 13, 16]],
    [5, [9, 10, 11]],
    [3, [6, 7, 8]],
    [3, [6, 6, 7]],
    [4, [2, 8, 8, 9]],
    [3, [2, 6, 7, 8]],
    [3, [1, 2, 5, 6]],
    [5, [6, 6, 6, 6, 6]],
  ] as const) {
    const seen = new Map<string, Set<number>[]>();
    const tables = of.reduce<number[][]>(
      (all, most) => all.flatMap((one) => Array.from({ length: most + 1 }, (_, count) => [...one, count])),
      [[]],
    );
    for (const counts of tables) {
      const { hidden, total } = disclose(counts, threshold, of);
      const shown = counts.map((count, i) => (hidden.has(i) ? null : count));
      const sum = total ? null : counts.reduce((all, count) => all + count, 0);
      const key = JSON.stringify([shown, sum]);
      const possible = seen.get(key) ?? counts.map(() => new Set<number>());
      for (const [i, count] of counts.entries()) possible[i]?.add(count);
      seen.set(key, possible);
    }
    const isSmall = (count: number) => count > 0 && count < threshold;
    const givenAway = [...seen].filter(([, possible]) =>
      possible.some(({ size }, i) => {
        const [count = 0] = possible[i] ?? [];
        const left = (of[i] as number) - count;
        return size === 1 && count > 0 && left > 0 && (isSmall(count) || isSmall(left));
      }),
    );
    expect(givenAway.map(([key]) => key)).toEqual([]);
  }
});
test('rates are hidden by blocks of denominators, 0 and 100 % are shown', () => {
  const hide = (counts: number[], of: number[]) => {
    const { hidden, total } = disclose(counts, 5, of);
    return [[...hidden].sort(), total];
  };
  // Blocks: 20 and 30, then 40 and 50.
  expect(hide([25, 10, 2, 15], [50, 20, 40, 30])).toEqual([[0, 2], false]);
  // Equal denominators, and a last one alone, go with the block.
  expect(hide([2, 10, 10, 10], [20, 30, 30, 40])).toEqual([[0, 1, 2, 3], false]);
  expect(hide([0, 30, 2, 10], [20, 30, 40, 50])).toEqual([[2, 3], false]);
  // Nothing is enough, and what stayed visible would say so: four hidden groups and a 0 would mean 1 each.
  expect(hide([0, 2, 30], [20, 40, 30])).toEqual([[0, 1, 2], true]);
  expect(hide([1, 1, 1, 1, 0], [20, 30, 40, 50, 60])).toEqual([[0, 1, 2, 3, 4], true]);
  // A small denominator is hidden, whatever its rate.
  expect(hide([0, 3], [3, 3])).toEqual([[0, 1], true]);
  // 1 and 1: the next block goes with them.
  expect(hide([1, 1, 20, 20], [20, 30, 40, 50])).toEqual([[0, 1, 2, 3], false]);
});
