import { expect, test } from 'vitest';
import { protect } from './protect.ts';
import { FAMILIES, read, smallPage, ZONINGS } from './testing/small.ts';

// ATTACK=2000 pnpm vitest run packages/core/src/disclosure/protect.small.test.ts: as many pages of each family.
const PAGES = Number(process.env.ATTACK ?? 25);
const FIRST = Number(process.env.ATTACK_FROM ?? 0);

test.each(Object.keys(FAMILIES) as (keyof typeof FAMILIES)[])(
  'a reader who tries all the small tables finds nothing that a page hides: %s',
  { timeout: 60_000 + PAGES * 2000 },
  (family) => {
    const count = { pages: PAGES, before: 0, found: 0, patient: 0, unread: 0 };
    const found: string[] = [];
    for (let seed = FIRST; seed < FIRST + PAGES; seed++) {
      const page = smallPage(family, seed);
      if (read(page).found.length > 0) count.before++;
      const { results } = protect(page.shown, ZONINGS);
      const shown = new Map(
        [...page.shown].map(([id, one]) => [id, { ...one, result: results.get(id) ?? one.result }]),
      );
      const reading = read({ ...page, shown });
      if (reading.found.length > 0) found.push(`${seed}: ${reading.found.join(', ')}`);
      if (reading.patient.length > 0) count.patient++;
      if (reading.unread.length > 0) count.unread++;
    }
    count.found = found.length;
    console.info(`${family}: ${JSON.stringify(count)}`);
    expect(found).toEqual([]);
    // The reader is able to find something, and nearly always comes to an end.
    expect(count.before).toBeGreaterThan(PAGES / 50);
    expect(count.unread).toBeLessThan(PAGES / 10);
  },
);
