import { expect, test } from 'vitest';
import { protect, type Shown } from './protect.ts';
import { attack, crossedPage, randomPage } from './testing/index.ts';

const SEEDS = Array.from({ length: 100 }, (_, i) => i * 7919 + 13);
const strictest = (shown: ReadonlyMap<string, Shown>) =>
  Math.max(...[...shown.values()].map(({ indicator }) => indicator.disclosureThreshold ?? 0));

test.each([
  ['random blocks', randomPage, 20],
  ['two groupings of a rate, beside the count by both', crossedPage, 5],
])(
  'a reader who solves all the equations of a page finds nothing that it hides: %s',
  {
    timeout: 120_000,
  },
  (_, pageOf, teeth) => {
    let before = 0;
    for (const seed of SEEDS) {
      const { shown } = pageOf(seed);
      const { results } = protect(shown);
      if (attack(shown, strictest(shown)).length > 0) before++;
      const page = new Map(
        [...shown].map(([id, one]) => [id, { ...one, result: results.get(id) ?? one.result }]),
      );
      expect(attack(page, strictest(shown)), `page ${seed}`).toEqual([]);
      const again = protect(page);
      expect(again.added, `page ${seed}`).toEqual([]);
      for (const [id, { result }] of page) expect(again.results.get(id)).toBe(result);
      const reversed = protect(new Map([...shown].reverse()));
      expect(new Map([...reversed.results].reverse()), `page ${seed}`).toEqual(results);
    }
    // The reader is able to find something.
    expect(before).toBeGreaterThan(teeth);
  },
);
