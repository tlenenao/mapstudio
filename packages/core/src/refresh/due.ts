import type { Definition, Period } from '../schema/index.ts';

export type Every = NonNullable<Definition['refresh']['every']>;

const MONTHS: Record<Every, number> = { month: 1, quarter: 3, 'half-year': 6, year: 12 };

/** Both days in the configured time zone. True once a whole period of `every` has ended since `last`. */
export function isDue(every: Every, last: string, today: string): boolean {
  // The rank of the calendar period that holds the day.
  const rankOf = (day: string) => {
    const { year, month } = Temporal.PlainDate.from(day);
    return Math.floor((year * 12 + month - 1) / MONTHS[every]);
  };
  return rankOf(today) > rankOf(last);
}

/** False for a period that never moves: nothing would change. */
export const isRolling = ({ kind }: Period): boolean => kind === 'last-complete' || kind === 'last-months';
