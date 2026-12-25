import { protect } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { MINUTES, REGION_OF } from '../../../core/src/disclosure/testing/index.ts';
import {
  FAMILIES,
  read,
  smallPage,
  type World,
  ZONINGS,
} from '../../../core/src/disclosure/testing/small.ts';
import { computedAnswer } from '../testing/page.ts';

// ATTACK=2000 pnpm vitest run packages/data/src/runtime/page.test.ts: as many pages of each family.
const PAGES = Number(process.env.ATTACK ?? 25);
const FIRST = Number(process.env.ATTACK_FROM ?? 50_000);
const engine = computedAnswer(REGION_OF);

let teeth = 0;
test.each(Object.keys(FAMILIES) as (keyof typeof FAMILIES)[])(
  'a reader of computed results finds nothing that a page hides: %s',
  { timeout: 60_000 + PAGES * 2000 },
  (family) => {
    const count = { pages: PAGES, before: 0, unread: 0 };
    const found: string[] = [];
    for (let seed = FIRST; seed < FIRST + PAGES; seed++) {
      const page = smallPage(family, seed, engine);
      if (read(page).found.length > 0) count.before++;
      const { results } = protect(page.shown, ZONINGS);
      const shown = new Map(
        [...page.shown].map(([id, one]) => [id, { ...one, result: results.get(id) ?? one.result }]),
      );
      const reading = read({ ...page, shown });
      if (reading.found.length > 0) found.push(`${seed}: ${reading.found.join(', ')}`);
      if (reading.unread.length > 0) count.unread++;
    }
    console.info(`${family}: ${JSON.stringify(count)}`);
    expect(found).toEqual([]);
    teeth += count.before;
    // The reader nearly always comes to an end.
    expect(count.unread).toBeLessThan(PAGES / 5);
  },
);

// With one threshold for a layer, few pages give something away: not one of 25 in some families.
test('this reader is able to find something', () => {
  expect(teeth).toBeGreaterThan(PAGES / 5);
});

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
