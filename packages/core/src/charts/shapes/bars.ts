import type { SvgNode } from '../../schema/index.ts';
import {
  ASCENT,
  bar,
  cross,
  crosses,
  element,
  HOLLOW,
  hatch,
  hollowBar,
  inset,
  legend,
  MIDDLE,
  max,
  type Pen,
  round,
  shorten,
  wrap,
} from '../draw.ts';
import type { Mark } from '../points.ts';
import { axisOf, domainOf, drawAxis, drawLabels, labelRows } from '../scales.ts';
import { notesOf, type Reading } from './reading.ts';

export type BarOptions = {
  // The comparison is drawn beside each value, as an outline.
  pair: boolean;
  // Bars that touch, for the classes of a histogram.
  joined: boolean;
  // Periods or classes: always side by side, and some labels may be left out.
  ordered: boolean;
};
type Entry = { index: number; side: number; value: number };
type Rectangle = { side: number; box: { x: number; y: number; width: number; height: number } };

const entriesOf = (marks: readonly Mark[], pair: boolean): Entry[] =>
  marks.flatMap(({ value, previous }, index) => [
    ...(value === null ? [] : [{ index, side: 0, value }]),
    ...(pair && previous !== null ? [{ index, side: 1, value: previous }] : []),
  ]);
const missingOf = (marks: readonly Mark[], pair: boolean) =>
  marks.flatMap(({ value, previous, masked }, index) => [
    ...(value === null && !masked ? [{ index, side: 0 }] : []),
    ...(pair && previous === null && !masked ? [{ index, side: 1 }] : []),
  ]);
const drawBaseline = (d: string, color: string) =>
  element('path', { d, fill: 'none', stroke: color, 'stroke-width': 0.25 });

// Beyond this, the bars of a series are a single path: a document accepts a limited number of values.
const MANY = 40;
function drawBars(pen: Pen, rectangles: readonly Rectangle[], separated: boolean): SvgNode[] {
  const color = pen.theme.series[0] as string;
  const { background } = pen.theme.colors;
  if (rectangles.length <= MANY) {
    return rectangles.map(({ box, side }) => {
      if (side === 1) return hollowBar(box, color, background);
      const node = bar(box, color);
      // A thin gap, so that equal neighbours stay distinct.
      if (separated) Object.assign(node.attributes, { stroke: background, 'stroke-width': 0.15 });
      return node;
    });
  }
  return [0, 1].flatMap((side) => {
    const boxes = rectangles.filter((rectangle) => rectangle.side === side).map(({ box }) => box);
    if (boxes.length === 0) return [];
    const outline = side === 1;
    const d = boxes
      .map((box) => (outline && box.height > HOLLOW ? inset(box) : box))
      .map(({ x, y, width, height }) => {
        const [w, h] = [round(width), round(height)];
        return `M${round(x)},${round(y)}h${w}v${h}h${round(-w)}Z`;
      })
      .join('');
    return [
      element(
        'path',
        outline ? { d, fill: background, stroke: color, 'stroke-width': HOLLOW } : { d, fill: color },
      ),
    ];
  });
}

export function bars(
  pen: Pen,
  marks: readonly Mark[],
  reading: Reading,
  options: BarOptions,
): SvgNode[] | null {
  const notes = legend(pen, notesOf(marks, reading, options.pair));
  if (!notes) return null;
  const drawing =
    vertical(pen, marks, reading, options, notes.height) ??
    (options.ordered
      ? null
      : (horizontal(pen, marks, reading, options.pair, notes.height, true) ??
        horizontal(pen, marks, reading, options.pair, notes.height, false)));
  return drawing && [...notes.nodes, ...drawing];
}

// Null: a label does not fit under its bar, or the frame is too small.
function vertical(
  pen: Pen,
  marks: readonly Mark[],
  { unit, format }: Reading,
  { pair, joined, ordered }: BarOptions,
  top: number,
): SvgNode[] | null {
  const { em, line, width, height } = pen;
  // Below the axis, clear of the figure written beside its lowest tick.
  const gap = 0.6 * em;
  const widest = ordered ? 0 : max(marks.map(({ label }) => pen.measure(label))) + gap;
  const entries = entriesOf(marks, pair);
  const texts = entries.map(({ value }) => format(value));
  const widestValue = max(texts.map((text) => pen.measure(text))) + 0.3 * em;
  const fill = joined ? 1 : 0.72;
  // A bar as wide as the page would be a slab.
  const stepIn = (room: number) => Math.min(room / marks.length, joined ? room : Math.max(28, widest));
  const direct = widestValue <= stepIn(width) * (pair ? fill / 2 : 1);
  const bottom = height - (ordered ? labelRows(marks) : 1) * line - gap;
  const values = entries.map(({ value }) => value);
  const domain = domainOf(values, unit);
  const above = direct ? line : 0.6 * em;
  const below = direct && domain.low < 0 ? line : 0;
  const room = bottom - top - above - below;
  if (room < 2 * line) return null;
  const axis = direct ? null : axisOf(pen, domain, unit, room, format);
  if (!direct && !axis) return null;
  const { low, high } = axis ?? domain;
  const left = axis ? axis.width + 0.8 * em : 0;
  const step = stepIn(width - left);
  const thickness = (step * fill) / (pair ? 2 : 1);
  // An outline needs some room inside.
  if (step < widest || thickness < (pair ? 3 * HOLLOW : 0.25)) return null;
  const y = (value: number) => bottom - below - ((value - low) / (high - low)) * room;
  const end = left + step * marks.length;
  const start = (index: number, side: number) => left + (index + (1 - fill) / 2) * step + side * thickness;

  const { muted } = pen.theme.colors;
  const rectangles = entries.map(({ index, side, value }) => {
    const [from, to] = [Math.min(y(0), y(value)), Math.max(y(0), y(value))];
    return { side, box: { x: start(index, side), y: from, width: thickness, height: to - from } };
  });
  const masked = marks.flatMap(({ masked }, index) =>
    masked ? [{ x: start(index, 0), y: top + above, width: step * fill, height: bottom - top - above }] : [],
  );
  const missing = missingOf(marks, pair).map(({ index, side }) =>
    cross(start(index, side) + thickness / 2, y(0) - 0.5 * em, Math.min(em, 2 * thickness)),
  );
  return [
    ...(axis ? drawAxis(pen, axis, y, axis.width, end) : []),
    ...(masked.length > 0 ? [hatch(masked, muted)] : []),
    ...drawBars(pen, rectangles, joined && step > 1),
    drawBaseline(`M${round(left)},${round(y(0))}H${round(end)}`, muted),
    ...(missing.length > 0 ? [crosses(missing.join(''), muted)] : []),
    ...(direct ? entries : []).map(({ index, side, value }, i) => {
      const baseline = value < 0 ? y(value) + ASCENT * em : y(value) - 0.3 * em;
      return pen.write(start(index, side) + thickness / 2, baseline, texts[i] ?? '', { anchor: 'middle' });
    }),
    ...(ordered
      ? drawLabels(pen, marks, (index) => left + (index + 0.5) * step, bottom + gap)
      : marks.map(({ label }, index) =>
          pen.write(left + (index + 0.5) * step, bottom + gap + ASCENT * em, label, { anchor: 'middle' }),
        )),
  ];
}

function horizontal(
  pen: Pen,
  marks: readonly Mark[],
  { unit, format }: Reading,
  pair: boolean,
  top: number,
  direct: boolean,
): SvgNode[] | null {
  const { em, line, width, height } = pen;
  const gap = 0.5 * em;
  const end = direct ? height : height - line - 0.4 * em;
  const row = Math.min((end - top) / marks.length, line * (pair ? 3.4 : 2.4));
  if (row < line * (pair && direct ? 2.4 : 1)) return null;
  const labelWidth = Math.min(max(marks.map(({ label }) => pen.measure(label))), 0.42 * width);
  const entries = entriesOf(marks, pair);
  const texts = entries.map(({ value }) => format(value));
  const values = entries.map(({ value }) => value);
  const domain = domainOf(values, unit);
  const room = max(texts.map((text) => pen.measure(text))) + gap;
  const left = labelWidth + 2 * gap + (direct && domain.low < 0 ? room : 0);
  // Without values beside the bars, half of the last figure of the axis is still on the right.
  const length = width - left - (direct ? room : room / 2 + em);
  if (length < 0.2 * width) return null;
  const axis = direct ? null : axisOf(pen, domain, unit, length, format, true);
  if (!direct && (!axis || axis.width / 2 > width - left - length)) return null;
  const { low, high } = axis ?? domain;
  const x = (value: number) => left + ((value - low) / (high - low)) * length;
  const thickness = Math.min((pair ? 0.42 : 0.66) * row, 9);
  const start = (index: number, side: number) =>
    top + (index + 0.5) * row + (pair ? side - 1 : -0.5) * thickness;

  const { muted } = pen.theme.colors;
  const rectangles = entries.map(({ index, side, value }) => {
    const [from, to] = [Math.min(x(0), x(value)), Math.max(x(0), x(value))];
    return { side, box: { x: from, y: start(index, side), width: to - from, height: thickness } };
  });
  const masked = marks.flatMap(({ masked }, index) =>
    masked ? [{ x: left, y: start(index, 0), width: length, height: thickness * (pair ? 2 : 1) }] : [],
  );
  const missing = missingOf(marks, pair).map(({ index, side }) =>
    cross(x(0) + 0.6 * em, start(index, side) + thickness / 2, em),
  );
  const rows = Math.min(2, Math.floor(row / line));
  const bottom = top + row * marks.length;
  const ticks = axis?.ticks ?? [];
  const grid = ticks.map(({ value }) => `M${round(x(value))},${round(top)}V${round(bottom)}`).join('');
  return [
    ...(axis
      ? [element('path', { d: grid, fill: 'none', stroke: pen.theme.colors.line, 'stroke-width': 0.15 })]
      : []),
    ...ticks.map(({ value, text }) =>
      pen.write(x(value), bottom + 0.4 * em + ASCENT * em, text, { anchor: 'middle', fill: muted }),
    ),
    ...(masked.length > 0 ? [hatch(masked, muted)] : []),
    ...drawBars(pen, rectangles, false),
    drawBaseline(`M${round(x(0))},${round(top)}V${round(bottom)}`, muted),
    ...(missing.length > 0 ? [crosses(missing.join(''), muted)] : []),
    ...(direct ? entries : []).map(({ index, side, value }, i) =>
      pen.write(
        x(value) + (value < 0 ? -0.4 : 0.4) * em,
        start(index, side) + thickness / 2 + MIDDLE * em,
        texts[i] ?? '',
        value < 0 ? { anchor: 'end' } : {},
      ),
    ),
    ...marks.flatMap(({ label }, index) => {
      const lines =
        rows < 2 ? [shorten(label, labelWidth, pen.measure)] : wrap(label, labelWidth, rows, pen.measure);
      const first = top + (index + 0.5) * row - ((lines.length - 1) * line) / 2 + MIDDLE * em;
      return lines.map((text, i) => pen.write(0, first + i * line, text));
    }),
  ];
}
