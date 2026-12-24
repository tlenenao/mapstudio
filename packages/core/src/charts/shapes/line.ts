import { area as areaOf, line as lineOf } from 'd3-shape';
import { ASCENT, cross, crosses, element, hatch, legend, type Pen, round } from '../draw.ts';
import type { Mark } from '../points.ts';
import { axisOf, croppedDomain, type Domain, domainOf, drawAxis, drawLabels, labelRows } from '../scales.ts';
import type { Drawn } from '../shape.ts';
import { notesOf, type Reading } from './reading.ts';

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
};
export function line(pen: Pen, marks: readonly Mark[], reading: Reading, options: LineOptions): Drawn | null {
  const values = marks.flatMap(({ value, previous }) => [
    ...(value === null ? [] : [value]),
    ...(options.previous && previous !== null ? [previous] : []),
  ]);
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
  { filled, accent }: LineOptions,
  domain: Domain,
  cropped: boolean,
): Drawn | null {
  const { em, line: lineHeight, width, height, head = 0 } = pen;
  // Clear of the figure written beside the lowest tick.
  const gap = 0.6 * em;
  const items = notesOf(marks, reading, false);
  const notes = legend(pen, cropped ? [...items, { mark: 'none', label: CROPPED }] : items);
  if (!notes) return null;
  const top = notes.height + head;
  const bottom = height - labelRows(marks) * lineHeight - gap;

  const placeIn = (left: number, from: number, to: number, { low, high }: Domain) => {
    const step = (width - left) / marks.length;
    const x = (index: number) => left + (index + 0.5) * step;
    const y = (value: number) => to - ((value - low) / (high - low)) * (to - from);
    // Without a value, a point cuts the line.
    const points = marks.map(({ value }, index) =>
      value === null ? null : { index, x: x(index), y: y(value) },
    );
    // Masked neighbours make a single band.
    const bands = marks.flatMap(({ masked }, index) => {
      if (!masked || marks[index - 1]?.masked) return [];
      let end = index + 1;
      while (marks[end]?.masked) end++;
      return [{ x: left + index * step, y: top, width: (end - index) * step, height: bottom - top }];
    });
    return { left, step, x, y, points, bands, zero: cropped ? null : y(0) };
  };

  // Values on the points when they all fit, without an axis; otherwise the axis.
  const inner = 1.7 * em;
  let axis = null;
  // Nothing is written below a zero line at the bottom.
  let place = placeIn(0, top + inner, domain.low === 0 ? bottom : bottom - inner, domain);
  let labels = bottom - top > 4.5 * lineHeight ? labelsOf(pen, marks, reading, place, bottom) : null;
  if (!labels) {
    axis = axisOf(pen, domain, reading.unit, bottom - top - 0.6 * em, reading.format);
    // An axis that starts from zero after all: the note would be false.
    if (!axis || bottom - top < 2 * lineHeight || (cropped && axis.low <= 0)) return null;
    const left = axis.width + 0.8 * em;
    if (left > 0.6 * width) return null;
    place = placeIn(left, top + 0.6 * em, bottom, axis);
    labels = [];
  }
  const { left, step, points, bands, x, zero } = place;

  const color = pen.theme.series[0] as string;
  const { muted, background } = pen.theme.colors;
  const outline = lineOf<Point | null>()
    .defined((point) => point !== null)
    .x((point) => point?.x ?? 0)
    .y((point) => point?.y ?? 0)
    .digits(3);
  const surface = areaOf<Point | null>()
    .defined((point) => point !== null)
    .x((point) => point?.x ?? 0)
    .y0(zero ?? bottom)
    .y1((point) => point?.y ?? 0)
    .digits(3);
  // A point without neighbours has no line to show it.
  const dots = points.filter(
    (point): point is Point => !!point && (!axis || (!points[point.index - 1] && !points[point.index + 1])),
  );
  const missing = marks.flatMap(({ value, masked }, index) =>
    value === null && !masked ? [cross(x(index), bottom - 0.5 * em, Math.min(em, 2 * step))] : [],
  );
  const stroke = {
    fill: 'none',
    stroke: color,
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  } as const;
  const nodes = [...notes.nodes];
  if (axis) nodes.push(...drawAxis(pen, axis, place.y, axis.width, width));
  if (bands.length > 0) nodes.push(hatch(bands, muted));
  if (filled) nodes.push(element('path', { d: surface(points) ?? '', fill: tint(color, background) }));
  if (zero !== null) {
    const d = `M${round(left)},${round(zero)}H${round(width)}`;
    nodes.push(element('path', { d, fill: 'none', stroke: muted, 'stroke-width': 0.25 }));
  }
  nodes.push(element('path', { d: outline(points) ?? '', ...stroke, 'stroke-width': WEIGHT }));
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
    marks.map(({ key }, index) => [key, { x: x(index), y: points[index]?.y ?? bottom }]),
  );
  return { nodes, plot, anchors, valueAt: place.y, along: 'y' };
}

// A quarter of the colour on the background. Opaque: transparency would change once printed.
export function tint(color: string, background: string): string {
  const mixed = [1, 3, 5].map((at) => {
    const channel = (hex: string) => Number.parseInt(hex.slice(at, at + 2), 16);
    const value = Math.round(0.25 * channel(color) + 0.75 * channel(background));
    return value.toString(16).padStart(2, '0');
  });
  return `#${mixed.join('')}`;
}

// Above a summit, below a hollow. Null: one of them would cross the line, zero, another label, a band or the dates.
function labelsOf(
  pen: Pen,
  marks: readonly Mark[],
  reading: Reading,
  place: { points: (Point | null)[]; bands: { x: number; width: number }[]; zero: number | null },
  floor: number,
): Label[] | null {
  const { points, bands, zero } = place;
  if (points.filter(Boolean).length > MAX_LABELS) return null;
  const { em, line: lineHeight, width } = pen;
  const placed: { left: number; right: number; top: number }[] = [];
  const labels: Label[] = [];
  for (const point of points) {
    if (!point) continue;
    const text = reading.format(marks[point.index]?.value ?? 0);
    const half = pen.measure(text) / 2;
    const x = Math.min(Math.max(point.x, half), width - half);
    const [left, right] = [x - half - 0.2 * em, x + half + 0.2 * em];
    const near = [points[point.index - 1], points[point.index + 1]].flatMap((other) => other?.y ?? []);
    const summit = near.reduce((sum, y) => sum + y - point.y, 0) >= 0;
    const free = (top: number) => {
      const bottom = top + lineHeight;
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
      return !crossed && !taken && bands.every((band) => band.x >= right || band.x + band.width <= left);
    };
    const tops = [point.y - lineHeight - 0.5 * em, point.y + 0.45 * em];
    const top = (summit ? tops : tops.reverse()).find(free);
    if (top === undefined) return null;
    placed.push({ left, right, top });
    labels.push({ x, top, text });
  }
  return labels;
}
