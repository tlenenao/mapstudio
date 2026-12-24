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
