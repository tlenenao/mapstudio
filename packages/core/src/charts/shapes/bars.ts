import type { ChartOptions, SvgNode } from '../../schema/index.ts';
import { unwrittenNote } from '../axis.ts';
import {
  ASCENT,
  bar,
  cross,
  crosses,
  element,
  HOLLOW,
  hollowBar,
  inset,
  legend,
  MIDDLE,
  max,
  namesOf,
  type Pen,
  round,
} from '../draw.ts';
import type { Mark } from '../points.ts';
import { axisOf, domainOf, drawAxis, drawLabels, labelRows } from '../scales.ts';
import type { Drawn } from '../shape.ts';
import { note } from './axes.ts';
import { notesOf, type Reading } from './reading.ts';

export type BarOptions = {
  // The comparison is drawn beside each value, as an outline.
  pair: boolean;
  // Bars that touch, for the classes of a histogram.
  joined: boolean;
  // Periods or classes: always side by side, and some labels may be left out.
  ordered: boolean;
  // Key of the bar in the accent colour.
  accent?: string | null;
  labels?: ChartOptions['labels'];
};
type Entry = { index: number; side: number; value: number };
type Rectangle = {
  side: number;
  accent: boolean;
  box: { x: number; y: number; width: number; height: number };
};

const entriesOf = (marks: readonly Mark[], pair: boolean): Entry[] =>
  marks.flatMap(({ value, previous }, index) => [
    ...(value === null ? [] : [{ index, side: 0, value }]),
    ...(pair && previous !== null ? [{ index, side: 1, value: previous }] : []),
  ]);
const missingOf = (marks: readonly Mark[], pair: boolean) =>
  marks.flatMap(({ value, previous }, index) => [
    ...(value === null ? [{ index, side: 0 }] : []),
    ...(pair && previous === null ? [{ index, side: 1 }] : []),
  ]);
const drawBaseline = (d: string, color: string) =>
  element('path', { d, fill: 'none', stroke: color, 'stroke-width': 0.25 });

const isAccent = (marks: readonly Mark[], index: number, accent?: string | null) =>
  accent != null && marks[index]?.key === accent;

// Beyond this, the bars of a series are a single path: a document accepts a limited number of values.
const MANY = 40;
function drawBars(pen: Pen, rectangles: readonly Rectangle[], separated: boolean): SvgNode[] {
  const { background, accent: strong } = pen.theme.colors;
  const colorOf = (accent: boolean) => (accent ? strong : (pen.theme.series[0] as string));
  if (rectangles.length <= MANY) {
    return rectangles.map(({ box, side, accent }) => {
      const color = colorOf(accent);
      if (side === 1) return hollowBar(box, color, background);
      const node = bar(box, color);
      // A thin gap, so that equal neighbours stay distinct.
      if (separated) Object.assign(node.attributes, { stroke: background, 'stroke-width': 0.15 });
      return node;
    });
  }
  // A zero has no surface: a path would still draw the outline of one.
  const drawn = rectangles.filter(({ box }) => round(box.width) > 0 && round(box.height) > 0);
  // Too thin to be hollow: filled.
  const isHollow = ({ side, box }: Rectangle) => side === 1 && Math.min(box.width, box.height) > 2 * HOLLOW;
  return [0, 1, 2, 3].flatMap((group) => {
    const [outline, accent] = [group % 2 === 1, group > 1];
    const boxes = drawn
      .filter((rectangle) => isHollow(rectangle) === outline && rectangle.accent === accent)
      .map(({ box }) => box);
    if (boxes.length === 0) return [];
    const color = colorOf(accent);
    const d = boxes
      .map((box) => (outline ? inset(box) : box))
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

export function bars(pen: Pen, marks: readonly Mark[], reading: Reading, options: BarOptions): Drawn | null {
  const { labels, ordered, pair } = options;
  const items = notesOf(marks, reading, pair);
  const notes = legend(pen, items);
  if (!notes) return null;
  const upright = (written: Written, top = notes.height) =>
    vertical(pen, marks, reading, options, top, written);
  const lying = (direct: boolean, top = notes.height) =>
    ordered ? null : horizontal(pen, marks, reading, options, top, direct);
  const under = (above: typeof notes, drawn: Drawn | null) =>
    drawn && { ...drawn, nodes: [...above.nodes, ...drawn.nodes] };
  if (labels === 'none') return under(notes, upright('none') ?? lying(false));
  if (labels !== 'all') return under(notes, upright('auto') ?? lying(true) ?? lying(false));
  const whole = under(notes, upright('every') ?? lying(true));
  if (whole) return whole;
  // The longest that the note can be: what is written only takes less.
  const { length } = entriesOf(marks, pair);
  const counted = (n: number) => legend(pen, n > 0 ? [...items, note(unwrittenNote(n))] : items);
  const kept = counted(length);
  const some = kept && upright('some', kept.height);
  if (some) return under(counted(length - some.written) ?? kept, some);
  return kept && under(kept, lying(false, kept.height));
}

// The values: all of them or an axis; all of them; those that fit, beside an axis; an axis alone.
type Written = 'auto' | 'every' | 'some' | 'none';
// Null: a label does not fit under its bar, or the frame is too small.
function vertical(
  pen: Pen,
  marks: readonly Mark[],
  { unit, format }: Reading,
  { pair, joined, ordered, accent }: BarOptions,
  notes: number,
  written: Written,
): (Drawn & { written: number }) | null {
  const { em, line, width, height, head = 0 } = pen;
  const top = notes + head;
  // Below the axis, clear of the figure written beside its lowest tick.
  const gap = 0.6 * em;
  const widest = ordered ? 0 : max(marks.map(({ label }) => pen.measure(label))) + gap;
  const entries = entriesOf(marks, pair);
  const texts = entries.map(({ value }) => format(value));
  const widestValue = max(texts.map((text) => pen.measure(text))) + 0.3 * em;
  const fill = joined ? 1 : 0.72;
  // A bar as wide as the page would be a slab.
  const thicknessIn = (step: number) => Math.min((step * fill) / (pair ? 2 : 1), joined ? step : 20);
  const isRoomy = widestValue <= (pair ? thicknessIn(width / marks.length) : width / marks.length);
  const direct = written !== 'none' && written !== 'some' && isRoomy;
  if (written === 'every' && !direct) return null;
  const bottom = height - (ordered ? labelRows(marks) : 1) * line - gap;
  const values = entries.map(({ value }) => value);
  const domain = domainOf(values, unit);
  const beside = direct || written === 'some';
  const above = beside ? line : 0.6 * em;
  const below = beside && domain.low < 0 ? line : 0;
  const room = bottom - top - above - below;
  if (room < 2 * line) return null;
  const axis = direct ? null : axisOf(pen, domain, unit, room, format);
  if (!direct && !axis) return null;
  const { low, high } = axis ?? domain;
  const left = axis ? axis.width + 0.8 * em : 0;
  const step = (width - left) / marks.length;
  const thickness = thicknessIn(step);
  // An outline needs some room inside.
  if (step < widest || thickness < (pair ? 3 * HOLLOW : 0.25)) return null;
  const y = (value: number) => bottom - below - ((value - low) / (high - low)) * room;
  const start = (index: number, side: number) =>
    left + (index + 0.5) * step + (pair ? side - 1 : -0.5) * thickness;

  const { muted } = pen.theme.colors;
  const rectangles = entries.map(({ index, side, value }) => {
    const [from, to] = [Math.min(y(0), y(value)), Math.max(y(0), y(value))];
    const box = { x: start(index, side), y: from, width: thickness, height: to - from };
    return { side, box, accent: isAccent(marks, index, accent) };
  });
  const missing = missingOf(marks, pair).map(({ index, side }) =>
    cross(start(index, side) + thickness / 2, y(0) - 0.5 * em, Math.min(em, 2 * thickness)),
  );
  let end = left;
  // One after the other, as long as one does not touch the one before.
  const labels = entries.flatMap((entry, i) => {
    const text = texts[i] ?? '';
    const half = pen.measure(text) / 2;
    const x = start(entry.index, entry.side) + thickness / 2;
    if (!direct && (written !== 'some' || x - half < end || x + half > width)) return [];
    end = x + half + 0.3 * em;
    return [{ ...entry, text, x }];
  });
  const nodes = [
    ...(axis ? drawAxis(pen, axis, y, axis.width, width) : []),
    ...drawBars(pen, rectangles, joined && step > 1),
    drawBaseline(`M${round(left)},${round(y(0))}H${round(width)}`, muted),
    ...(missing.length > 0 ? [crosses(missing.join(''), muted)] : []),
    ...labels.map(({ value, text, x }) => {
      const baseline = value < 0 ? y(value) + ASCENT * em : y(value) - 0.3 * em;
      return pen.write(x, baseline, text, { anchor: 'middle' });
    }),
    ...(ordered
      ? drawLabels(pen, marks, (index) => left + (index + 0.5) * step, bottom + gap)
      : marks.map(({ label }, index) =>
          pen.write(left + (index + 0.5) * step, bottom + gap + ASCENT * em, label, { anchor: 'middle' }),
        )),
  ];
  const plot = { x: left, y: notes, width: width - left, height: bottom - notes };
  const anchors = new Map(
    marks.map(({ key, value }, index) => [key, { x: start(index, 0) + thickness / 2, y: y(value ?? 0) }]),
  );
  return { nodes, plot, anchors, valueAt: y, along: 'y', written: labels.length };
}

function horizontal(
  pen: Pen,
  marks: readonly Mark[],
  { unit, format }: Reading,
  { pair, accent }: BarOptions,
  notes: number,
  direct: boolean,
): Drawn | null {
  const { em, line, width, height, head = 0 } = pen;
  const top = notes + head;
  const gap = 0.5 * em;
  const end = direct ? height : height - line - 0.4 * em;
  const row = Math.min((end - top) / marks.length, line * (pen.isRoomy ? 6.2 : pair ? 3.4 : 2.4));
  if (row < line * (pair && direct ? 2.4 : 1)) return null;
  const labels = marks.map(({ label }) => label);
  // The name of a group is long: more room for it, if that keeps it whole.
  const isGrouped = pen.wantsGroups && marks.some(({ members }) => members);
  const most = Math.min(max(labels.map((label) => pen.measure(label))), (isGrouped ? 0.6 : 0.42) * width);
  const names = namesOf(labels, most, isGrouped ? 2 : Math.min(2, Math.floor(row / line)), pen);
  if (!names) return null;
  const labelWidth = isGrouped ? max(names.flat().map((text) => pen.measure(text))) : most;
  // A name on two lines takes the room of the others when the rows are low.
  const spare = (end - top - names.flat().length * line) / marks.length;
  const isUneven = names.some((lines) => lines.length * line > row);
  if (isUneven && spare < 0) return null;
  const heights = names.map((lines) => (isUneven ? lines.length * line + spare : row));
  const bottom = isUneven ? end : top + row * marks.length;
  const middles = heights.map(
    (own, i) => top + heights.slice(0, i).reduce((sum, one) => sum + one, 0) + own / 2,
  );
  const middleOf = (index: number) => (isUneven ? (middles[index] as number) : top + (index + 0.5) * row);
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
  const thickness = Math.min((pair ? 0.42 : 0.66) * row, pen.isRoomy && !pair ? 16 : 9);
  const start = (index: number, side: number) => middleOf(index) + (pair ? side - 1 : -0.5) * thickness;

  const { muted } = pen.theme.colors;
  const rectangles = entries.map(({ index, side, value }) => {
    const [from, to] = [Math.min(x(0), x(value)), Math.max(x(0), x(value))];
    const box = { x: from, y: start(index, side), width: to - from, height: thickness };
    return { side, box, accent: isAccent(marks, index, accent) };
  });
  const missing = missingOf(marks, pair).map(({ index, side }) =>
    cross(x(0) + 0.6 * em, start(index, side) + thickness / 2, em),
  );
  const ticks = axis?.ticks ?? [];
  const grid = ticks.map(({ value }) => `M${round(x(value))},${round(top)}V${round(bottom)}`).join('');
  const nodes = [
    ...(axis
      ? [element('path', { d: grid, fill: 'none', stroke: pen.theme.colors.line, 'stroke-width': 0.15 })]
      : []),
    ...ticks.map(({ value, text }) =>
      pen.write(x(value), bottom + 0.4 * em + ASCENT * em, text, { anchor: 'middle', fill: muted }),
    ),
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
    ...names.flatMap((lines, index) => {
      const first = middleOf(index) - ((lines.length - 1) * line) / 2 + MIDDLE * em;
      return lines.map((text, i) => pen.write(0, first + i * line, text));
    }),
  ];
  const plot = { x: left, y: notes, width: width - left, height: bottom - notes };
  const anchors = new Map(
    marks.map(({ key, value }, index) => [key, { x: x(value ?? 0), y: start(index, 0) + thickness / 2 }]),
  );
  return { nodes, plot, anchors, valueAt: x, along: 'x' };
}
