import type { DataResult } from '../schema/index.ts';

const MINUS = '\u2212';
const THIN_SPACE = '\u202f';
const HARD_SPACE = '\u00a0';
// Beyond, a double no longer holds every integer: the figures written would be invented.
const EXACT = 1e15;

const formats = new Map<string, Intl.NumberFormat>();
function digits(value: number, minimum: number, maximum: number): string {
  const huge = Math.abs(value) >= EXACT;
  const key = `${minimum} ${maximum} ${huge}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat('fr', {
      minimumFractionDigits: huge ? 0 : minimum,
      maximumFractionDigits: huge ? 3 : maximum,
      notation: huge ? 'scientific' : 'standard',
      // No minus sign before a value that rounds to zero.
      signDisplay: 'negative',
    });
    formats.set(key, format);
  }
  return format.format(value).replaceAll('-', MINUS);
}
const withUnit = (text: string, unit: string) =>
  unit === '' ? text : `${text}${unit === '%' ? THIN_SPACE : HARD_SPACE}${unit}`;

export const formatNumber = (value: number, { decimals, unit }: { decimals: number; unit: string }): string =>
  withUnit(digits(value, decimals, decimals), unit);
/** One that the author wrote, with all its decimals. */
export const formatExact = (value: number, { decimals, unit }: { decimals: number; unit: string }): string =>
  withUnit(digits(value, decimals, 20), unit);

export type Change = { amount: number; unit: '%' | 'point' };
// Rounded to one decimal: the arrow, the word and the figure must agree.
export function changeOf(
  value: number,
  previous: number,
  additivity: DataResult['additivity'],
  unit: string,
): Change | null {
  const points = additivity !== 'sum' && unit === '%';
  // A percentage of zero does not exist, and that of a negative value has a misleading sign.
  if (!points && (previous <= 0 || value < 0)) return null;
  const exact = points ? value - previous : ((value - previous) / previous) * 100;
  const amount = (Math.sign(exact) * Math.round(Math.abs(exact) * 10)) / 10;
  return Number.isFinite(amount) ? { amount: amount + 0, unit: points ? 'point' : '%' } : null;
}
export function formatAmount({ amount, unit }: Change): string {
  const plural = unit === 'point' && Math.abs(amount) >= 2 ? 's' : '';
  return withUnit(digits(amount, 0, 1), `${unit}${plural}`);
}
export function formatChange(
  value: number,
  previous: number,
  additivity: DataResult['additivity'],
  unit: string,
): string | null {
  const change = changeOf(value, previous, additivity, unit);
  return change && `${change.amount > 0 ? '+' : ''}${formatAmount(change)}`;
}

const MONTHS = 'janvier février mars avril mai juin juillet août septembre octobre novembre décembre'.split(
  ' ',
);
const SHORT_MONTHS = 'janv. févr. mars avr. mai juin juil. août sept. oct. nov. déc.'.split(' ');
const ordinal = (n: number | string) => (Number(n) === 1 ? '1er' : `${n}e`);

// `short` and `year` are for an axis, where the year is written once under the first of its periods.
export type PeriodParts = { long: string; short: string; year: string | null };
export function periodParts(key: string): PeriodParts | null {
  const [, year, quarter, month] = /^(\d{4})(?:-Q([1-4])|-(0[1-9]|1[0-2]))?$/.exec(key) ?? [];
  if (year === undefined) return null;
  if (quarter) return { long: `${ordinal(quarter)} trim. ${year}`, short: `T${quarter}`, year };
  if (!month) return { long: year, short: year, year: null };
  const index = Number(month) - 1;
  return { long: `${MONTHS[index]} ${year}`, short: SHORT_MONTHS[index] ?? '', year };
}
export const formatPeriodKey = (key: string): string => periodParts(key)?.long ?? key;

// Days, both included: "année 2024", "2e trimestre 2024", "de janvier à mai 2024", "du 3 mars 2024 au 5 avril 2024".
export function formatRange({ from, to }: { from: string; to: string }): string {
  const [start, end] = [Temporal.PlainDate.from(from), Temporal.PlainDate.from(to)];
  const day = (date: Temporal.PlainDate) =>
    `${date.day === 1 ? '1er' : date.day} ${MONTHS[date.month - 1]} ${date.year}`;
  if (from === to) return day(start);
  if (start.day !== 1 || end.day !== end.daysInMonth) return `du ${day(start)} au ${day(end)}`;
  const month = (date: Temporal.PlainDate) => `${MONTHS[date.month - 1]}`;
  if (start.year !== end.year) {
    if (start.month === 1 && end.month === 12) return `années ${start.year} à ${end.year}`;
    return `${de(month(start))} ${start.year} à ${month(end)} ${end.year}`;
  }
  const count = end.month - start.month + 1;
  if (count === 12) return `année ${start.year}`;
  if (count === 1) return `${month(start)} ${start.year}`;
  if (count === 3 && start.month % 3 === 1)
    return `${ordinal((start.month + 2) / 3)} trimestre ${start.year}`;
  return `${de(month(start))} à ${month(end)} ${start.year}`;
}
const de = (month: string) => (/^[ao]/.test(month) ? `d’${month}` : `de ${month}`);
