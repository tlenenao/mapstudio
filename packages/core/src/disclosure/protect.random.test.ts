import { expect, test } from 'vitest';
import { protect, type Shown } from './protect.ts';
import { attack, crossedPage, randomPage } from './testing/index.ts';

// Pages that give something away before they are protected, then a few at random.
const BLOCKS = [
  7932, 79203, 197988, 308854, 316773, 388044, 395963, 498910, 657290, 704804, 712723, 776075, 783994,
];
const CROSSED = [39608, 110879, 118798, 340530, 380125, 522667, 601857, 609776, 665209, 752318];
const RANDOM = Array.from({ length: 10 }, (_, i) => i + 1_000_000);
const strictest = (shown: ReadonlyMap<string, Shown>) =>
  Math.max(...[...shown.values()].map(({ indicator }) => indicator.disclosureThreshold ?? 0));

test.each([
  ['random blocks', randomPage, BLOCKS],
  ['two groupings of a rate, beside the count by both', crossedPage, CROSSED],
])(
  'a reader who solves all the equations of a page finds nothing that it hides: %s',
  {
    timeout: 120_000,
  },
  (_, pageOf, telling) => {
    for (const seed of [...telling, ...RANDOM]) {
      const { shown } = pageOf(seed);
      const { results } = protect(shown);
      if (telling.includes(seed)) expect(attack(shown, strictest(shown)), `page ${seed}`).not.toEqual([]);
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
  },
);
