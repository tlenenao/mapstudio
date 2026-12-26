import type { ChartOptions, DataPoint, DataResult, SvgNode } from '../../schema/index.ts';
import { readable } from '../../theme/colors.ts';
import { between } from '../axis.ts';
import { ASCENT, clean, element, type LegendItem, max, type Pen, round } from '../draw.ts';
import { formatNumber } from '../numbers.ts';
import { type Mark, marksOf } from '../points.ts';
import { type Axis, axisOf, domainOf } from '../scales.ts';

export const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
export const note = (label: string): LegendItem => ({ mark: 'none', label });
export const lineOf = (d: string, stroke: string, width: number): SvgNode =>
  element('path', { d, fill: 'none', stroke, 'stroke-width': width });
// With its unit: for the texts, where no axis tells it.
export const write = (value: number, { decimals, unit }: DataResult) =>
  formatNumber(value, { decimals, unit: clean(unit, 60) });
export const short = (text: string) => clean(text, 60);
// As thin as in `drawAxis`, for the lines that cross its own.
export const GRID = 0.15;
// Beyond, a difference is no longer finite. `chartMessage` only checks the first result.
export const safe = (value: number | null | undefined): number | null =>
  value != null && Math.abs(value) <= 1e300 ? value : null;
export const byKey = (result: DataResult, points: DataPoint[] = result.points): Map<string, Mark> =>
  new Map(marksOf({ ...result, points }).map((mark) => [mark.key, { ...mark, value: safe(mark.value) }]));
// Grey enough to leave the highlighted one alone, and still visible.
export const quiet = ({ theme }: Pen) => readable(theme.neutrals[3] as string, theme.colors.background, 3);

// Positions are read here, not lengths: zero may be out. Equal values are in the middle.
export function openAxis(
  pen: Pen,
  values: readonly number[],
  unit: number,
  length: number,
  format: (value: number) => string,
  across: boolean,
): Axis | null {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  // From 1e15, labels would no longer tell the ticks apart.
  if (Math.max(-low, high) >= 1e15) return axisOf(pen, domainOf(values, unit), unit, length, format, across);
  if (high - low >= unit) return axisOf(pen, { low, high }, unit, length, format, across);
  const middle = (low + high) / 2;
  const reach = Math.max(unit, Math.abs(middle) / 10);
  const axis = axisOf(
    pen,
    { low: middle - reach, high: middle + reach },
    ...([unit, length, format, across] as const),
  );
  if (!axis) return null;
  const half = Math.max(middle - axis.low, axis.high - middle);
  return { ...axis, low: middle - half, high: middle + half };
}
export const isCropped = ({ low, high }: Axis) => low > 0 || high < 0;
// An axis under the drawing, between `from` and `to`, where the labels at both ends must fit.
export function axisUnder(
  pen: Pen,
  values: readonly number[],
  { unit, format }: { unit: number; format(value: number): string },
  { from, to }: { from: number; to: number },
  // Those that the author chose. The values are between them.
  ends: Pick<ChartOptions['axis'], 'from' | 'to'> | null = null,
) {
  const all = [...values, ...[ends?.from, ends?.to].flatMap((end) => end ?? [])];
  const side = max([Math.min(...all), Math.max(...all)].map((value) => pen.measure(format(value)))) / 2;
  const end = Math.min(to, pen.width - side - 0.5 * pen.em);
  const open = end - from < 0.2 * pen.width ? null : openAxis(pen, all, unit, end - from, format, true);
  const axis = open && ends ? between(open, ends, format, pen.measure) : open;
  if (!axis || axis.width / 2 > Math.min(from, pen.width - end)) return null;
  const at = (value: number) => from + ((value - axis.low) / (axis.high - axis.low)) * (end - from);
  const draw = (top: number, bottom: number): SvgNode[] => [
    lineOf(
      axis.ticks.map(({ value }) => `M${round(at(value))},${round(top)}V${round(bottom)}`).join(''),
      pen.theme.colors.line,
      GRID,
    ),
    ...axis.ticks.map(({ value, text }) =>
      pen.write(at(value), bottom + (0.4 + ASCENT) * pen.em, text, {
        anchor: 'middle',
        fill: pen.theme.colors.muted,
      }),
    ),
  ];
  return { axis, at, draw };
}
