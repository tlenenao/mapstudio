import type { Period, TimeUnit } from './data.ts';

// Days, both included.
export type DayRange = { from: string; to: string };

const MONTHS: Record<TimeUnit, number> = { month: 1, quarter: 3, year: 12 };

const startOf = (day: Temporal.PlainDate, unit: TimeUnit) => {
  const month = day.month - ((day.month - 1) % MONTHS[unit]);
  return day.with({ month, day: 1 });
};
const range = (from: Temporal.PlainDate, end: Temporal.PlainDate): DayRange => ({
  from: from.toString(),
  to: end.subtract({ days: 1 }).toString(),
});

// `today` is the current day in the configured time zone.
export function resolvePeriod(period: Period, today: string): DayRange {
  const day = Temporal.PlainDate.from(today);
  switch (period.kind) {
    case 'last-complete': {
      const end = startOf(day, period.unit);
      return range(end.subtract({ months: MONTHS[period.unit] }), end);
    }
    case 'last-months': {
      const end = startOf(day, 'month');
      return range(end.subtract({ months: period.count }), end);
    }
    case 'year':
      return { from: `${period.year}-01-01`, to: `${period.year}-12-31` };
    case 'between':
      return { from: period.from, to: period.to };
  }
}

// previous-period: whole months are shifted by months, any other range by its number of days.
// previous-year: both days are shifted by one year; from the first of a month, the end of a month stays one.
export function previousRange(current: DayRange, compare: 'previous-period' | 'previous-year'): DayRange {
  const from = Temporal.PlainDate.from(current.from);
  const end = Temporal.PlainDate.from(current.to).add({ days: 1 });
  if (compare === 'previous-year') {
    const to = Temporal.PlainDate.from(current.to);
    const shifted = to.subtract({ years: 1 });
    const wholeMonths = from.day === 1 && to.day === to.daysInMonth;
    const end = wholeMonths ? shifted.with({ day: shifted.daysInMonth }) : shifted;
    return { from: from.subtract({ years: 1 }).toString(), to: end.toString() };
  }
  if (from.day === 1 && end.day === 1) {
    const { years, months } = from.until(end, { largestUnit: 'years' });
    return range(from.subtract({ years, months }), from);
  }
  return range(from.subtract({ days: from.until(end).days }), from);
}

export type Bucket = DayRange & { key: string };

// Consecutive periods of one unit that cover the range; the first and the last may be cut short.
export function bucketsOf(current: DayRange, unit: TimeUnit): Bucket[] {
  const end = Temporal.PlainDate.from(current.to).add({ days: 1 });
  const buckets: Bucket[] = [];
  let from = Temporal.PlainDate.from(current.from);
  while (Temporal.PlainDate.compare(from, end) < 0) {
    const start = startOf(from, unit);
    const next = start.add({ months: MONTHS[unit] });
    const stop = Temporal.PlainDate.compare(next, end) < 0 ? next : end;
    const quarter = (start.month + 2) / 3;
    const key = {
      year: `${start.year}`,
      quarter: `${start.year}-Q${quarter}`,
      month: start.toString().slice(0, 7),
    }[unit];
    buckets.push({ key, ...range(from, stop) });
    from = stop;
  }
  return buckets;
}

// First moment of a day of `timeZone`, written in the time zone of a layer: "2026-03-28 23:00:00".
export function startIn(day: string, timeZone: string, layerTimeZone: string): string {
  return Temporal.PlainDate.from(day)
    .toZonedDateTime(timeZone)
    .withTimeZone(layerTimeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: 'second' })
    .replace('T', ' ');
}
