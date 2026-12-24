import type { Angle } from '../facts/index.ts';
import type { Entity, Indicator, Zoning } from '../schema/index.ts';

type Test = (indicator: Indicator, all: readonly Indicator[]) => boolean;
const isZoned: Test = ({ dimensions }) => dimensions.some(({ zoning }) => zoning !== null);

/** What these indicators can tell, the best first, from the catalogue alone. */
export function anglesOf(
  indicators: readonly Indicator[],
  zonings: readonly Zoning[],
  entity: Entity | null,
): Angle[] {
  const drawn = new Set(zonings.filter(({ hasShapes }) => hasShapes).map(({ id }) => id));
  // At equal notes, the first of this list comes first. The note is halved when the first indicator, which is the
  // most important, does not pass. `possible`: when one of them must.
  const angles: { angle: Angle; note: number; passes: Test; possible?: Test }[] = [
    { angle: 'overview', note: 0.7, passes: (_, all) => all.length > 1, possible: () => true },
    { angle: 'change', note: 0.9, passes: ({ date }) => date !== null },
    { angle: 'comparison', note: 0.8, passes: ({ references }) => references.length > 0 },
    // It ranks the first indicator, so by its own places.
    { angle: 'ranking', note: 0.6, passes: (one, all) => one === all[0] && isZoned(one, all) },
    {
      ...{ angle: 'place', note: 0.6, possible: isZoned },
      // Without contours, its map is replaced by bars.
      passes: ({ dimensions }) => dimensions.some(({ zoning }) => zoning !== null && drawn.has(zoning)),
    },
    { angle: 'figure', note: 0.5, passes: ({ direction }) => direction !== 'neutral' },
    {
      angle: 'portrait',
      note: 1,
      passes: (_, all) => entity !== null && all.length > 1,
      possible: () => entity !== null,
    },
    { angle: 'reference', note: 0.3, passes: (_, all) => all.length > 2 },
  ];
  return angles
    .filter(({ passes, possible = passes }) => indicators.some((one) => possible(one, indicators)))
    .map(({ angle, note, passes }) => ({
      angle,
      note: indicators.slice(0, 1).some((one) => passes(one, indicators)) ? note : note / 2,
    }))
    .sort((a, b) => b.note - a.note)
    .map(({ angle }) => angle);
}
