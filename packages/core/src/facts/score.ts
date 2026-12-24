import type { Fact, FactKind } from './facts.ts';

export type Angle =
  'overview' | 'change' | 'comparison' | 'portrait' | 'figure' | 'ranking' | 'place' | 'reference';

// Under this note, a fact is not worth a sentence.
export const MIN_SCORE = 0.25;

// The size from which a fact is as large as it can be.
const FULL: Record<FactKind, number> = {
  // Part of the value before, or of 100 points.
  change: 0.25,
  // Part of the mean, for each period.
  trend: 0.1,
  // 0 in the middle, 1 at both ends.
  rank: 1,
  // Part of the total.
  share: 0.5,
  // As for a change.
  gap: 0.25,
  // Number of periods.
  record: 12,
  // Part of the categories that is not needed.
  concentration: 1,
};
// What a page is about. A kind that is not there counts for nothing.
const ANGLES: Record<Angle, Partial<Record<FactKind, number>>> = {
  overview: { change: 1, trend: 0.7, share: 0.6, record: 0.6, gap: 0.5, concentration: 0.5, rank: 0.3 },
  change: { change: 1, trend: 1, record: 0.8 },
  comparison: { gap: 1, rank: 0.8, share: 0.6, concentration: 0.6, change: 0.3 },
  portrait: { rank: 1, gap: 0.9, change: 0.7, share: 0.5, trend: 0.4, record: 0.4 },
  figure: { change: 1, record: 0.8, gap: 0.7, trend: 0.5 },
  ranking: { rank: 1, concentration: 0.9, share: 0.8, gap: 0.4 },
  place: { concentration: 1, share: 0.9, rank: 0.8, gap: 0.6 },
  reference: { change: 0.8, trend: 0.8, share: 0.8, gap: 0.8, rank: 0.8, record: 0.8, concentration: 0.8 },
};

// From 0 to 1. `few`: the fact rests on a small count.
export function scoreOf(
  { kind, provisional }: Pick<Fact, 'kind' | 'provisional'>,
  size: number,
  few: boolean,
  angle: Angle,
): number {
  const sure = 1 - (provisional ? 0.4 : 0) - (few ? 0.3 : 0);
  return 0.5 * Math.min(1, Math.abs(size) / FULL[kind]) + 0.3 * sure + 0.2 * (ANGLES[angle][kind] ?? 0);
}
