import { expect, test } from 'vitest';
import { hunt, randomSeeds } from './testing/hunt.ts';
import { FAMILIES } from './testing/small.ts';

// Each block is masked by a simple rule: more is given away than by the real one, which `packages/data` tries.
type Family = keyof typeof FAMILIES;
const TELLING: Record<Family, number[]> = {
  zones: [6, 64, 81, 122],
  regions: [0, 4, 8, 15],
  crossed: [2, 5, 6, 8],
  rates: [2, 31, 40, 49],
  sums: [16, 20, 29, 33],
  means: [],
  periods: [36, 189, 200, 215],
  costs: [23, 25, 36, 44],
  tables: [1, 5, 16, 17],
  mixed: [19, 43, 60, 74],
  spreads: [27, 36, 57, 74],
  versus: [39, 74, 105, 121],
  few: [12, 27, 57, 70],
};
test.each(Object.entries(TELLING) as [Family, number[]][])(
  'pages that gave something away no longer do: %s',
  (family, seeds) => {
    const { before, found } = hunt(family, seeds);
    // The reader is able to find something.
    expect(before).toEqual(seeds);
    expect(found).toEqual([]);
  },
);

// ATTACK=2000 pnpm vitest run packages/core/src/disclosure/protect.small.test.ts: as many pages of each family.
const SEEDS = randomSeeds(1000, process.env);
test.each(Object.keys(FAMILIES) as Family[])(
  'a reader who knows small tables finds nothing that a page hides: %s',
  { timeout: 60_000 + SEEDS.length * 2000 },
  (family) => {
    const { before, found, patient, unread } = hunt(family, SEEDS);
    if (process.env.ATTACK) console.info(family, { before: before.length, patient, unread });
    expect(found).toEqual([]);
    // The reader nearly always comes to an end.
    expect(unread).toBeLessThanOrEqual(SEEDS.length / 50);
  },
);
