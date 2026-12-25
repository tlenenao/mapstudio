import type { SvgNode } from '../schema/index.ts';
import { ASCENT, element, MIDDLE, max, type Pen, round, shorten } from './draw.ts';
import { periodParts } from './numbers.ts';
import type { Mark } from './points.ts';
import { tickStep } from './steps.ts';

export type Domain = { low: number; high: number };
// `unit`: the smallest difference that a written value shows. A smaller range would enlarge figures
// that all read the same.
export function domainOf(values: readonly number[], unit: number): Domain {
  const high = max(values);
  const low = 0 - max(values.map((value) => -value));
  if (high - low >= unit) return { low, high };
  return high === 0 && low < 0 ? { low: -unit, high } : { low, high: low + unit };
}
// A line may leave zero out when it would otherwise look flat.
export function croppedDomain(values: readonly number[], unit: number): Domain | null {
  const high = Math.max(...values);
  const low = Math.min(...values);
  // From 1e15, the labels of an axis would no longer tell its ticks apart.
  return low >= high / 2 && high - low >= 2 * unit && high < 1e15 ? { low, high } : null;
}

export type Axis = Domain & { ticks: { value: number; text: string }[]; width: number };
// Null: not even two ticks fit in this length. `across`: the labels are side by side, not one above the other.
export function axisOf(
  pen: Pen,
  { low, high }: Domain,
  unit: number,
  length: number,
  text: (value: number) => string,
  across = false,
): Axis | null {
  for (let count = 5; count > 0; count--) {
    const step = Math.max(tickStep(low, high, count), unit);
    const [first, last] = [Math.floor(low / step), Math.ceil(high / step)];
    const ticks = Array.from({ length: last - first + 1 }, (_, i) => {
      const value = (first + i) * step;
      return { value, text: text(value) };
    });
    const width = max(ticks.map((tick) => pen.measure(tick.text)));
    if (length < (last - first) * (across ? width + 0.8 * pen.em : 1.3 * pen.line)) continue;
    return { low: first * step, high: last * step, ticks, width };
  }
  return null;
}
/** Of values far from zero, where the labels of a usual axis would not fit: only its two ends. */
export function endsOf(
  pen: Pen,
  { low, high }: Domain,
  unit: number,
  length: number,
  text: (value: number) => string,
): Axis | null {
  if (length < 1.3 * pen.line) return null;
  const step = Math.max(tickStep(low, high, 3), unit);
  const ends = [Math.floor(low / step) * step, Math.ceil(high / step) * step] as const;
  const ticks = ends.map((value) => ({ value, text: text(value) }));
  return { low: ends[0], high: ends[1], ticks, width: max(ticks.map((tick) => pen.measure(tick.text))) };
}
// `right` is the right end of the labels; the grid goes from there to `end`.
export function drawAxis(
  pen: Pen,
  { ticks }: Axis,
  y: (value: number) => number,
  right: number,
  end: number,
): SvgNode[] {
  const { line, muted } = pen.theme.colors;
  const grid = ticks.map(({ value }) => `M${round(right + 0.4 * pen.em)},${round(y(value))}H${round(end)}`);
  return [
    element('path', { d: grid.join(''), fill: 'none', stroke: line, 'stroke-width': 0.15 }),
    ...ticks.map(({ value, text }) =>
      pen.write(right, y(value) + MIDDLE * pen.em, text, { anchor: 'end', fill: muted }),
    ),
  ];
}

// Regular steps when the labels do not all fit: whole quarters and years for months, whole years for quarters.
const YEARS = [1, 2, 5, 10, 20, 50, 100];
function stepsOf(marks: readonly Mark[]): number[] {
  const key = marks[0]?.key ?? '';
  if (!periodParts(key)?.year) return [...YEARS, 200, 500];
  return key.includes('Q') ? [1, 2, ...YEARS.map((n) => 4 * n)] : [1, 2, 3, 6, ...YEARS.map((n) => 12 * n)];
}

// Labels under ordered points, on one line, or on two when the year is written apart.
export const labelRows = (marks: readonly Mark[]): number =>
  marks.some(({ key }) => periodParts(key)?.year) ? 2 : 1;
export function drawLabels(
  pen: Pen,
  marks: readonly Mark[],
  x: (index: number) => number,
  top: number,
): SvgNode[] {
  const texts = marks.map(({ key, label, members }) => {
    const parts = members ? null : periodParts(key);
    const short = shorten(parts?.short ?? label, pen.width, pen.measure);
    return { short, width: pen.measure(short), year: parts?.year ?? null };
  });
  const place = (step: number) => {
    let year: string | null = null;
    const placed = texts.flatMap((text, i) => {
      if (i % step !== 0) return [];
      // Written once, under the first of its periods.
      const shown = text.year === year ? null : text.year;
      year = text.year;
      const half = Math.max(text.width, shown ? pen.measure(shown) : 0) / 2;
      return [
        { short: text.short, year: shown, half, center: Math.min(Math.max(x(i), half), pen.width - half) },
      ];
    });
    const apart = placed.every(({ center, half }, i) => {
      const before = placed[i - 1];
      return !before || center - half >= before.center + before.half + 0.5 * pen.em;
    });
    return apart ? placed : null;
  };
  const steps = stepsOf(marks);
  let labels: ReturnType<typeof place> = null;
  for (let i = 0; !labels; i++) labels = place(steps[i] ?? texts.length);
  const fill = pen.theme.colors.muted;
  return labels.flatMap(({ short, year, center }) => [
    pen.write(center, top + ASCENT * pen.em, short, { anchor: 'middle' }),
    ...(year ? [pen.write(center, top + pen.line + ASCENT * pen.em, year, { anchor: 'middle', fill })] : []),
  ]);
}
