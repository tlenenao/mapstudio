import { protect } from '../protect.ts';
import { type FAMILIES, read, smallPage, ZONINGS } from './small.ts';

/** What a reader finds on some pages of a family, before `protect` and after. */
export function hunt(
  family: keyof typeof FAMILIES,
  seeds: readonly number[],
  engine?: Parameters<typeof smallPage>[2],
) {
  const before: number[] = [];
  const found: string[] = [];
  const count = { patient: 0, unread: 0 };
  for (const seed of seeds) {
    const page = smallPage(family, seed, engine);
    if (read(page, 0).found.length > 0) before.push(seed);
    const { results } = protect(page.shown, ZONINGS);
    const shown = new Map(
      [...page.shown].map(([id, one]) => [id, { ...one, result: results.get(id) ?? one.result }]),
    );
    const reading = read({ ...page, shown });
    if (reading.found.length > 0) found.push(`${seed}: ${reading.found.join(', ')}`);
    if (reading.patient.length > 0) count.patient++;
    if (reading.unread.length > 0) count.unread++;
  }
  return { before, found, ...count };
}
/** Two pages at random. A long hunt is started by hand: `ATTACK` pages from the seed `ATTACK_FROM`. */
export const randomSeeds = (first: number, { ATTACK, ATTACK_FROM }: Record<string, string | undefined>) =>
  Array.from({ length: Number(ATTACK ?? 2) }, (_, i) => Number(ATTACK_FROM ?? first) + i);
