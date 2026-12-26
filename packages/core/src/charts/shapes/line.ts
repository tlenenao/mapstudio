import type { ChartOptions } from '../../schema/index.ts';
import { tint } from '../../theme/colors.ts';
import { between, isOutside, outsideNote, unwrittenNote } from '../axis.ts';
import { ASCENT, cross, crosses, element, legend, type Pen, round, shorten } from '../draw.ts';
import { areaPath, clippedPath, linePath } from '../paths.ts';
import type { Mark } from '../points.ts';
import {
  axisOf,
  croppedDomain,
  type Domain,
  domainOf,
  drawAxis,
  drawLabels,
  endsOf,
  labelRows,
} from '../scales.ts';
import type { Drawn } from '../shape.ts';
import { note } from './axes.ts';
import { notesOf, type Reading, titleWith, withEnds } from './reading.ts';

const CROPPED = 'Axe ne partant pas de zéro';
// Beyond, values written on the line would be noise.
const MAX_LABELS = 12;
const WEIGHT = 0.5;

type Point = { index: number; x: number; y: number };
type Label = { x: number; top: number; text: string };

export type LineOptions = {
  // The surface down to zero is filled.
  filled: boolean;
  // Room for the values of the comparison, which are a surface: from zero too.
  previous?: boolean;
  // Key of the point in the accent colour.
  accent?: string | null;
  // What the author chose of the axis. Null: the form chooses its ends.
  ends?: Ends | null;
  title?: string | null;
  labels?: ChartOptions['labels'];
};
type Ends = Pick<ChartOptions['axis'], 'from' | 'to'>;

export function line(pen: Pen, marks: readonly Mark[], reading: Reading, options: LineOptions): Drawn | null {
  const values = marks.flatMap(({ value, previous }) => [
    ...(value === null ? [] : [value]),
    ...(options.previous && previous !== null ? [previous] : []),
  ]);
  if (options.ends) {
    const { from, to } = options.ends;
    const known = domainOf(
      [...values.filter((value) => !isOutside(options.ends as Ends, value)), from ?? 0, to ?? 0],
      reading.unit,
    );
    const low = from ?? Math.min(known.low, (to as number) - reading.unit);
    const domain = { low, high: to ?? Math.max(known.high, low + reading.unit) };
    return draw(pen, marks, reading, options, domain, low > 0 || domain.high < 0);
  }
  const cropped = options.filled || options.previous ? null : croppedDomain(values, reading.unit);
  return (
    (cropped && draw(pen, marks, reading, options, cropped, true)) ??
    draw(pen, marks, reading, options, domainOf(values, reading.unit), false)
  );
}

function draw(
  pen: Pen,
  marks: readonly Mark[],
  reading: Reading,
  { filled, accent, ends = null, title = null, labels: wanted = 'auto' }: LineOptions,
  domain: Domain,
  cropped: boolean,
): Drawn | null {
  const { em, line: lineHeight, width, height, head = 0 } = pen;
  // Clear of the figure written beside the lowest tick.
  const gap = 0.6 * em;
  const outside = ends ? marks.filter(({ value }) => value !== null && isOutside(ends, value)).length : 0;
  // Cut, it would lose the unit, which is then written alone.
  const full = title && titleWith(title, reading);
  const isWhole = full !== null && pen.measure(full) <= pen.width;
  const items = [
    ...(title ? [note(isWhole ? full : shorten(title, pen.width, pen.measure))] : []),
    ...notesOf(marks, isWhole ? { ...reading, unitName: '' } : reading, false),
    ...(cropped ? [note(CROPPED)] : []),
    ...(outside > 0 ? [note(outsideNote(outside))] : []),
  ];
  const drawn = (unwritten: number) =>
    legend(pen, unwritten > 0 ? [...items, note(unwrittenNote(unwritten))] : items);
  let notes = drawn(0);
  if (!notes) return null;
  let top = notes.height + head;
  const bottom = height - labelRows(marks) * lineHeight - gap;

  const placeIn = (left: number, from: number, to: number, { low, high }: Domain) => {
    const step = (width - left) / marks.length;
    const x = (index: number) => left + (index + 0.5) * step;
    const y = (value: number) => to - ((value - low) / (high - low)) * (to - from);
    // Without a value, a point cuts the line.
    const points = marks.map(({ value }, index) =>
      value === null ? null : { index, x: x(index), y: y(value) },
    );
    // Those that are drawn.
    const shown = points.map((point, index) =>
      ends && isOutside(ends, marks[index]?.value ?? 0) ? null : point,
    );
    return { left, step, x, y, points: shown, all: points, zero: cropped ? null : y(0) };
  };

  // Values on the points when they all fit, without an axis; otherwise the axis.
  const inner = 1.7 * em;
  let axis = null;
  // Nothing is written below a zero line at the bottom.
  let place = placeIn(0, top + inner, domain.low === 0 ? bottom : bottom - inner, domain);
  const isDirect = !ends && wanted !== 'none' && bottom - top > 4.5 * lineHeight;
  let labels = isDirect ? labelsOf(pen, marks, reading, place, bottom) : null;
  if (!labels) {
    const known = marks.filter(({ value }) => value !== null).length - outside;
    if (wanted === 'all') {
      // The longest that this can be: what is written only takes less.
      notes = drawn(known);
      if (!notes) return null;
      top = notes.height + head;
    }
    const { format } = withEnds(reading, ends);
    const scale = [pen, domain, reading.unit, bottom - top - 0.6 * em, format] as const;
    axis = axisOf(...scale);
    if (ends) axis = axis && between(axis, ends, format, pen.measure);
    else if (cropped && (!axis || axis.low <= 0)) axis = endsOf(...scale);
    // An axis that starts from zero after all: the note would be false.
    if (!axis || bottom - top < 2 * lineHeight || (cropped && !ends && axis.low <= 0)) return null;
    const left = axis.width + 0.8 * em;
    if (left > 0.6 * width) return null;
    place = placeIn(left, top + 0.6 * em, bottom, axis);
    labels = [];
    if (wanted === 'all') {
      labels = labelsOf(pen, marks, reading, place, bottom, { left, top: notes.height }) ?? [];
      notes = drawn(known - labels.length) ?? notes;
    }
  }
  const { left, step, points, x, zero } = place;

  const color = pen.theme.series[0] as string;
  const { muted, background } = pen.theme.colors;
  // A point without neighbours has no line to show it.
  const dots = points.filter(
    (point): point is Point => !!point && (!axis || (!points[point.index - 1] && !points[point.index + 1])),
  );
  const missing = marks.flatMap(({ value }, index) =>
    value === null ? [cross(x(index), bottom - 0.5 * em, Math.min(em, 2 * step))] : [],
  );
  const stroke = {
    fill: 'none',
    stroke: color,
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  } as const;
  const nodes = [...notes.nodes];
  if (axis) nodes.push(...drawAxis(pen, axis, place.y, axis.width, width));
  if (filled)
    nodes.push(element('path', { d: areaPath(points, zero ?? bottom), fill: tint(color, background) }));
  if (zero !== null) {
    const d = `M${round(left)},${round(zero)}H${round(width)}`;
    nodes.push(element('path', { d, fill: 'none', stroke: muted, 'stroke-width': 0.25 }));
  }
  const d = outside > 0 ? clippedPath(place.all, place.y(axis?.high ?? 0), bottom) : linePath(points);
  nodes.push(element('path', { d, ...stroke, 'stroke-width': WEIGHT }));
  if (dots.length > 0) {
    // Round ends make a dot of an empty line.
    const d = dots.map((point) => `M${round(point.x)},${round(point.y)}h0`).join('');
    nodes.push(element('path', { d, ...stroke, 'stroke-width': 3 * WEIGHT }));
  }
  const strong =
    accent == null ? undefined : points.find((point) => point && marks[point.index]?.key === accent);
  if (strong) {
    const d = `M${round(strong.x)},${round(strong.y)}h0`;
    nodes.push(
      element('path', { d, ...stroke, stroke: pen.theme.colors.accent, 'stroke-width': 4 * WEIGHT }),
    );
  }
  if (missing.length > 0) nodes.push(crosses(missing.join(''), muted));
  for (const label of labels) {
    nodes.push(pen.write(label.x, label.top + ASCENT * em, label.text, { anchor: 'middle' }));
  }
  nodes.push(...drawLabels(pen, marks, x, bottom + gap));
  const plot = { x: left, y: notes.height, width: width - left, height: bottom - notes.height };
  const anchors = new Map(
    marks.flatMap(({ key, value }, index) =>
      value !== null && !points[index] ? [] : [[key, { x: x(index), y: points[index]?.y ?? bottom }]],
    ),
  );
  return { nodes, plot, anchors, valueAt: place.y, along: 'y' };
}

// Above a summit, below a hollow. Null: one of them would cross the line, zero, another label, a band or the dates.
// `among`: beside an axis, where only those that fit are written.
function labelsOf(
  pen: Pen,
  marks: readonly Mark[],
  reading: Reading,
  place: { points: (Point | null)[]; zero: number | null },
  floor: number,
  among?: { left: number; top: number },
): Label[] | null {
  const { points, zero } = place;
  if (!among && points.filter(Boolean).length > MAX_LABELS) return null;
  const { em, line: lineHeight, width } = pen;
  const placed: { left: number; right: number; top: number }[] = [];
  const labels: Label[] = [];
  for (const point of points) {
    if (!point) continue;
    const text = reading.format(marks[point.index]?.value ?? 0);
    const half = pen.measure(text) / 2;
    const x = Math.min(Math.max(point.x, (among?.left ?? 0) + half), width - half);
    const [left, right] = [x - half - 0.2 * em, x + half + 0.2 * em];
    const near = [points[point.index - 1], points[point.index + 1]].flatMap((other) => other?.y ?? []);
    const summit = near.reduce((sum, y) => sum + y - point.y, 0) >= 0;
    const free = (top: number) => {
      const bottom = top + lineHeight;
      if (among && top < among.top) return false;
      if (bottom > floor || (zero !== null && zero > top && zero < bottom)) return false;
      const crossed = points.some((a, i) => {
        const b = points[i + 1];
        if (!a || !b || b.x < left || a.x > right) return false;
        const y = (at: number) => a.y + ((b.y - a.y) * (at - a.x)) / (b.x - a.x);
        const ends = [y(Math.max(a.x, left)), y(Math.min(b.x, right))];
        return Math.min(...ends) < bottom && Math.max(...ends) > top;
      });
      const taken = placed.some(
        (other) => other.right > left && other.left < right && Math.abs(other.top - top) < lineHeight,
      );
      return !crossed && !taken;
    };
    const tops = [point.y - lineHeight - 0.5 * em, point.y + 0.45 * em];
    const top = (summit ? tops : tops.reverse()).find(free);
    if (top === undefined) {
      if (among) continue;
      return null;
    }
    placed.push({ left, right, top });
    labels.push({ x, top, text });
  }
  return labels;
}
