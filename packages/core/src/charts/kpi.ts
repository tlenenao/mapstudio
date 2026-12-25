import type { DataResult, SvgNode } from '../schema/index.ts';
import { comparedTo, type Trend, trendOf } from './describe.ts';
import { ASCENT, clean, type DrawContext, element, fit, message, type Pen, round, wrap } from './draw.ts';
import { formatNumber } from './numbers.ts';
import { noData, PROTECTED } from './points.ts';

export const LARGEST = 4;
const SMALLEST = 1.5;

// `bottom`: where what is written ends.
type Written = { nodes: SvgNode[]; bottom: number; isCut: boolean };
/** Draws a figure and its words, leaving `room` under them. Null: they do not fit. */
export type Above = (room: number) => Written | null;

/** `add` takes the place of the drawing when there is a figure to show, and may put `above` in its own. */
export function renderWith(
  label: string,
  result: DataResult,
  context: DrawContext,
  add?: (pen: Pen, above: Above) => SvgNode[] | null,
): SvgNode {
  const instead = result.total !== null ? null : result.totalMasked ? PROTECTED : noData(result.period);
  const trend = instead === null ? trendOf(result) : null;
  // Of the last one drawn.
  let last = { size: 0, isCut: false, change: trend };
  const at = (change: Trend | null, most: 2 | 3, smallest?: number) =>
    fit(
      context,
      context.body,
      (pen) => {
        const above = (room: number) => {
          const written = draw({ ...pen, height: pen.height - room }, label, result, instead, change, most);
          if (written) last = { size: pen.size, isCut: written.isCut, change };
          return written;
        };
        return add && instead === null ? add(pen, above) : (above(0)?.nodes ?? null);
      },
      smallest,
    );
  // The change goes before the text becomes too small.
  const drawn = at(trend, 2) ?? (trend && at(null, 2));
  if (!drawn) return message(context, instead ?? 'Cadre trop petit pour ce chiffre');
  // A name cut short has a third line. All the others are as they have always been.
  const least = Math.min(last.size, context.least ?? Infinity);
  return (last.isCut && at(last.change, 3, least)) || drawn;
}
export const renderKpi = (label: string, result: DataResult, context: DrawContext): SvgNode =>
  renderWith(label, result, context);

function draw(
  pen: Pen,
  label: string,
  result: DataResult,
  instead: string | null,
  trend: Trend | null,
  most: 2 | 3,
): Written | null {
  const { total, decimals } = result;
  const { size, em, line, width, height } = pen;
  const unit = clean(result.unit, 60);
  const name = clean(label) || clean(result.name);
  const fits = (text: string) => (at: number) => pen.measure(text, 700, at) <= width;
  let value = instead ?? formatNumber(total ?? 0, { decimals, unit });
  let below = name;
  // A long unit would make the figure small: it goes after the label.
  if (total !== null && unit !== '' && !fits(value)(SMALLEST * size)) {
    value = formatNumber(total, { decimals, unit: '' });
    below = clean(`${name} (${unit})`, 260);
  }
  const lines = wrap(below, width, most, pen.measure);
  const isCut = lines.join('').replaceAll(' ', '') !== below.replaceAll(' ', '');
  if (isCut && most === 3) return null;
  const direction = trend && trendLines(pen, trend, result);
  const rest = (count: number) => lines.length * line + (count > 0 ? 0.3 * em + count * line : 0);
  for (const change of direction ? [direction.long, direction.short] : [[]]) {
    if (change.some((text) => pen.measure(text) > width - 1.1 * em)) continue;
    // A sentence in place of the figure stays close to the text.
    const largest = total === null ? SMALLEST : LARGEST;
    for (let scale = largest; scale >= (total === null ? 1 : SMALLEST) - 1e-9; scale -= 0.1) {
      const top = scale * line;
      if (!fits(value)(scale * size) || top + rest(change.length) > height) continue;
      const nodes = [pen.write(0, ASCENT * scale * em, value, { size: scale * size, weight: 700 })];
      lines.forEach((text, i) => void nodes.push(pen.write(0, top + i * line + ASCENT * em, text)));
      if (trend && direction) {
        const start = top + lines.length * line + 0.3 * em;
        const { fill } = direction;
        nodes.push(element('path', { d: arrow(trend.word, start + (ASCENT - 0.33) * em, em), fill }));
        change.forEach(
          (text, i) => void nodes.push(pen.write(1.1 * em, start + i * line + ASCENT * em, text, { fill })),
        );
      }
      return { nodes, bottom: top + rest(change.length), isCut };
    }
  }
  return null;
}

// What the change is compared with, when the whole sentence does not fit.
const OVER = {
  none: '',
  'previous-period': 'd’une période à l’autre',
  'previous-year': 'sur un an',
};
function trendLines(pen: Pen, { word, amount }: Trend, result: DataResult) {
  const { good, bad, text } = pen.theme.colors;
  const rising = word === 'hausse';
  const neutral = word === 'stable' || result.direction === 'neutral';
  const fill = neutral ? text : rising === (result.direction === 'up-is-good') ? good : bad;
  const signed = `${rising ? '+' : '−'}${amount}`;
  const change = word === 'stable' ? word : `${signed}, ${word}`;
  const over = OVER[result.compare];
  const short = over ? `${word === 'stable' ? word : signed} ${over}` : change;
  const long = wrap(`${change} ${comparedTo(result)}`.trim(), pen.width - 1.1 * pen.em, 2, pen.measure);
  // Cut short, the comparison would say nothing.
  return { fill, long: long.some((line) => line.endsWith('…')) ? [short] : long, short: [short] };
}
function arrow(word: Trend['word'], middle: number, em: number): string {
  const [left, center, right] = [0, round(0.35 * em), round(0.7 * em)];
  const [top, bottom] = [round(middle - 0.3 * em), round(middle + 0.3 * em)];
  if (word === 'hausse') return `M${left},${bottom}H${right}L${center},${top}Z`;
  if (word === 'baisse') return `M${left},${top}H${right}L${center},${bottom}Z`;
  const bars = [middle - 0.2 * em, middle + 0.08 * em].map(round);
  return bars.map((y) => `M${left},${y}H${right}v${round(0.12 * em)}H${left}Z`).join('');
}
