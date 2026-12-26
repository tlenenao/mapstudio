import type { ChartKind, ChartOptions } from '../schema/index.ts';
import type { Axis } from './scales.ts';

type Ends = Pick<ChartOptions['axis'], 'from' | 'to'>;
const hasEnds = ({ from, to }: Ends) => from !== null || to !== null;
// A bar and an area are read by their length: they always start from zero.
export const WITH_AXIS: readonly ChartKind[] = ['line', 'scatter', 'bubble'];
/** The forms that draw the icon of their options. */
export const WITH_ICON: readonly ChartKind[] = ['ranking', 'pictograms'];
/** The forms that write their values, or an axis instead. */
export const WITH_LABELS: readonly ChartKind[] = ['bar', 'grouped-bar', 'histogram', 'line', 'area'];

/** The ends that the author chose, when the form follows them. Null: it chooses its own. */
export function endsIn(kind: ChartKind, { axis, multiples, annotations }: ChartOptions): Ends | null {
  // The previous period is an area behind the line.
  const isArea = annotations.some((one) => one.kind === 'band' && one.at === 'previous');
  return hasEnds(axis) && WITH_AXIS.includes(kind) && !(kind === 'line' && (multiples || isArea))
    ? axis
    : null;
}
/** Its ends, or its title. */
export const isAxisIgnored = (kind: ChartKind, options: ChartOptions): boolean =>
  (hasEnds(options.axis) && !endsIn(kind, options)) ||
  (options.axis.title !== null && (!WITH_AXIS.includes(kind) || (kind === 'line' && options.multiples)));
export const isOutside = ({ from, to }: Ends, value: number): boolean =>
  (from !== null && value < from) || (to !== null && value > to);
export const outsideNote = (n: number) => `${n} ${n < 2 ? 'valeur' : 'valeurs'} hors de l’axe`;
export const unwrittenNote = (n: number) => `${n} ${n < 2 ? 'valeur non écrite' : 'valeurs non écrites'}`;

/** Exactly between these ends, with the ticks of the axis that are inside, or the ends themselves. */
export function between(
  axis: Axis,
  { from, to }: Ends,
  text: (value: number) => string,
  measure: (text: string) => number,
): Axis | null {
  const [low, high] = [from ?? axis.low, to ?? axis.high];
  // Also once added to a number so large that the other end is lost.
  if (!(high > low)) return null;
  const inside = axis.ticks.filter(({ value }) => value >= low && value <= high);
  const ticks = inside.length > 1 ? inside : [low, high].map((value) => ({ value, text: text(value) }));
  return { ...axis, low, high, ticks, width: Math.max(...ticks.map((tick) => measure(tick.text))) };
}
