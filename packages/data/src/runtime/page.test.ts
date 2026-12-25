import { type Indicator, protect } from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { hunt, randomSeeds } from '../../../core/src/disclosure/testing/hunt.ts';
import {
  answers,
  FAILURE_RATE,
  MEAN_MINUTES,
  MINUTES,
  REGION_OF,
  REPAIRS,
} from '../../../core/src/disclosure/testing/index.ts';
import { FAMILIES, type World, ZONINGS } from '../../../core/src/disclosure/testing/small.ts';
import { computedAnswer } from '../testing/page.ts';

const engine = computedAnswer(REGION_OF);
type Family = keyof typeof FAMILIES;

// Pages that give something away before they are protected.
const TELLING: Record<Family, number[]> = {
  zones: [50258, 50427, 50476, 50541, 50549],
  regions: [50015, 50019, 50128, 50166, 50177],
  crossed: [50000, 50029, 50040, 50055, 50075],
  rates: [50055, 50128, 50131, 50166, 50197],
  sums: [50038, 50046, 50055, 50072, 50119],
  means: [],
  periods: [50035, 50097, 50122, 50217, 50219],
  costs: [50006, 50066, 50252, 50317, 50320],
  tables: [50099, 50134, 50166, 50212, 50268],
  mixed: [50135, 50136, 50344, 50498, 50508],
  spreads: [50015, 50100, 50231, 50333, 50629],
  versus: [50124, 50138, 50154, 50276, 50333],
  few: [20, 27, 51, 74, 91],
};
test.each(Object.entries(TELLING) as [Family, number[]][])(
  'pages that gave something away no longer do: %s',
  (family, seeds) => {
    const { before, found } = hunt(family, seeds, engine);
    // The reader is able to find something.
    expect(before).toEqual(seeds);
    expect(found).toEqual([]);
  },
);

// Pages that `protect` left open one day. One threshold for each layer has closed some of them since.
test.each([
  ['zones', [500049]],
  ['crossed', [500919, 501520]],
  ['rates', [111345, 502577]],
  ['sums', [100309, 220125, 500711, 501445]],
  ['costs', [800733]],
  ['mixed', [200090]],
  ['few', [587, 8000674, 8002454]],
] as [Family, number[]][])('pages that were left open are closed: %s', (family, seeds) => {
  expect(hunt(family, seeds, engine).found).toEqual([]);
});

// ATTACK=2000 ATTACK_FROM=1000000 pnpm vitest run packages/data/src/runtime/page.test.ts: as many pages of each family.
const SEEDS = randomSeeds(51_000, process.env);
test.each(Object.keys(FAMILIES) as Family[])(
  'a reader of computed results finds nothing that a page hides: %s',
  { timeout: 60_000 + SEEDS.length * 2000 },
  (family) => {
    const { before, found, patient, unread } = hunt(family, SEEDS, engine);
    if (process.env.ATTACK) console.info(family, { before: before.length, patient, unread });
    expect(found).toEqual([]);
    // The reader nearly always comes to an end.
    expect(unread).toBeLessThanOrEqual(SEEDS.length / 50);
  },
);

test('a month hidden twice does not come back from the year before', () => {
  const at = (month: string, count: number, minutes: number) => ({
    ...{ zone: 'A', kind: 'x', month, failed: false },
    ...{ count, minutes },
  });
  const world: World = [
    ...[at('2023-01', 3, 30), at('2023-02', 10, 200), at('2023-03', 12, 250)],
    ...[at('2024-01', 2, 25), at('2024-02', 4, 60), at('2024-03', 20, 400)],
  ];
  const asked = {
    ...{ indicator: MINUTES, split: undefined, limit: 50, entity: null, compared: true },
    ...{ by: { kind: 'none' as const }, period: { from: '2024-01-01', to: '2024-03-31' } },
  };
  const shown = new Map([
    ['months', engine(world, { ...asked, by: { kind: 'time', unit: 'month' } })],
    // Its own value is hidden, not the year before: 480 - 250 - 200 is what the 3 repairs of January 2023 took.
    ['february', engine(world, { ...asked, period: { from: '2024-02-01', to: '2024-02-29' } })],
  ]);
  expect(shown.get('months')?.result.points.map(({ masked }) => masked)).toEqual([true, true, undefined]);
  expect(shown.get('february')?.result).toMatchObject({ totalMasked: true, previousTotal: 200 });
  expect(protect(shown).added).not.toEqual([]);
});

describe('two blocks that gave a single table away', () => {
  const some = (zone: string, month: string, count: number) => ({
    ...{ zone, kind: 'x', month, failed: false },
    ...{ count, minutes: 12 * count },
  });
  const plain = { split: undefined, limit: 50, entity: null, compared: false };
  const none = { kind: 'none' } as const;
  const by = (dimension: string) => ({ kind: 'dimension', dimension, name: dimension }) as const;

  test('a spread asks for 7 rows, and the count beside it for 5', () => {
    const period = { from: '2024-02-01', to: '2024-02-29' };
    // Hidden in the list, and the only region with 5 repairs or more: the other one has 1 of the « fewer than 7 ».
    const shown = answers(
      [some('A', '2024-02', 5), some('D', '2024-02', 1)],
      [
        { ...plain, indicator: REPAIRS, by: none, period, entity: { level: 'region', code: 'R1' } },
        { ...plain, indicator: MEAN_MINUTES, by: by('region'), period, spread: true },
      ],
      engine,
    );
    const [count, means] = [...shown.values()].map(({ result }) => result);
    expect(count).toMatchObject({ total: null, totalMasked: true, disclosureThreshold: 7 });
    expect(means?.points.map(({ masked }) => masked)).toEqual([true, true]);
  });

  const at3 = (indicator: Indicator) => ({ ...indicator, disclosureThreshold: 3 });
  // Beside the number of repairs of everything, or of the region: that is what a reference shows.
  test.each(
    [REPAIRS, MINUTES, MEAN_MINUTES, FAILURE_RATE].flatMap((indicator) =>
      [null, { level: 'region', code: 'R1' }].map((entity) => [indicator.id, entity, indicator] as const),
    ),
  )('each zone of a list has a repair, in one of the two periods: %s, %o', (_, entity, indicator) => {
    const page = (...world: World) =>
      protect(
        answers(
          world,
          [
            {
              ...{ ...plain, indicator: at3(REPAIRS), by: none, entity },
              period: { from: '2023-01-01', to: '2024-06-30' },
            },
            {
              ...{ ...plain, indicator: at3(indicator), by: by('zone'), compared: true },
              period: { from: '2024-02-01', to: '2024-02-29' },
            },
          ],
          engine,
        ),
        ZONINGS,
      ).added;
    // 3 repairs in 3 zones, wherever the empty period is.
    for (const months of [
      ['2023-02', '2024-02', '2024-02'],
      ['2023-02', '2023-02', '2023-02'],
      ['2024-02', '2024-02', '2024-02'],
    ]) {
      const three = ['A', 'B', 'C'].map((zone, i) => some(zone, months[i] as string, 1));
      expect(page(...three)).toContainEqual({ block: 'block-0', keys: ['*'] });
      expect(page(...three, some('A', '2024-05', 2))).toEqual([]);
    }
  });
});
