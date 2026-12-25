import type { ChartKind } from '../schema/index.ts';
import { readable } from '../theme/colors.ts';
import type { Pen } from './draw.ts';
import { marksOf } from './points.ts';
import type { ChartInput } from './shape.ts';

/** Every series in grey, except the one of rank `strong`: what is not highlighted. */
export function greyed(pen: Pen, strong = -1): Pen {
  const { neutrals, colors, series } = pen.theme;
  const grey = readable(neutrals[3] as string, colors.background, 3);
  return {
    ...pen,
    theme: { ...pen.theme, series: series.map((_, i) => (i === strong ? colors.accent : grey)) },
  };
}

/** The colours of a form of `basic.ts` with its highlight. Null: a key that has no value changes nothing. */
export function highlighted(kind: ChartKind, { result, options }: ChartInput): ((pen: Pen) => Pen) | null {
  // The parts are the marks that are not masked, in their order.
  const marks = marksOf(result).filter(({ masked }) => !masked);
  const strong = marks.findIndex(({ key, value }) => key === options.highlight && value !== null);
  if (strong < 0) return null;
  // Elsewhere, there is only one series: the form gives the accent to one of its marks.
  const byPart = kind === 'donut' || kind === 'stacked-bar-100';
  return (pen) => greyed(pen, byPart ? strong : -1);
}
