import { arc, area, line } from 'd3-shape';
import type { DataResult, PageTheme, SvgNode } from '../schema/index.ts';
import { readable } from '../theme/colors.ts';
import { describeKpi } from './describe.ts';
import {
  ASCENT,
  bar,
  clean,
  cross,
  crosses,
  type DrawContext,
  element,
  hatch,
  hollowBar,
  legend,
  message,
  type Pen,
  round,
  shorten,
  wrap,
} from './draw.ts';
import { type Above, LARGEST, renderKpi, renderWith } from './kpi.ts';
import { formatAmount, formatNumber } from './numbers.ts';
import { marksOf, valuesOf } from './points.ts';
import { axisOf, domainOf } from './scales.ts';
import { type ChartInput, PROBLEMS } from './shape.ts';
import { tint } from './shapes/line.ts';
import { notesOf, readingOf } from './shapes/reading.ts';

export type FigureKind = 'figure' | 'sparkline' | 'gauge' | 'progress';
const capital = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

// As for the values of a chart: beyond, a difference or a margin would not be a number.
export const isTooLarge = (value: number | null | undefined) => Math.abs(value ?? 0) > 1e300;

/** Why this figure cannot be drawn, in a sentence without its end. A total that is not there is said by the figure. */
function refusalOf(kind: FigureKind, { result, options: { target } }: ChartInput): string | null {
  if (result.total === null || kind === 'figure') return null;
  const drawn = kind === 'sparkline' ? valuesOf(marksOf(result)) : [target?.value];
  if ([result.total, ...drawn].some(isTooLarge)) return capital(PROBLEMS['too-large']);
  const known = () => marksOf(result).filter(({ value }) => value !== null).length;
  if (kind === 'sparkline' && (result.grouping.kind !== 'time' || known() < 3))
    return capital(PROBLEMS['not-enough-points']);
  const needsTarget =
    (kind === 'gauge' && !target && result.unit !== '%') ||
    (kind === 'progress' && !(target && target.value > 0));
  return needsTarget ? capital(PROBLEMS['needs-target']) : null;
}

export function renderFigure(
  kind: FigureKind,
  label: string,
  input: ChartInput,
  context: DrawContext,
): SvgNode {
  const refusal = refusalOf(kind, input);
  if (refusal) return message(context, refusal);
  if (kind === 'figure') return renderKpi(label, input.result, context);
  return renderWith(label, input.result, context, (pen, above) => {
    if (kind === 'gauge') return gauge(pen, label, input);
    return (kind === 'sparkline' ? sparkline : progress)(pen, input, above);
  });
}

// On the paper, and on the panel that may be behind the block.
export const onPage = ({ colors }: PageTheme, color: string): string =>
  readable(readable(color, colors.surface, 3), colors.background, 3);

// The shape of a series, from zero, without an axis. Its last value is marked.
function sparkline(pen: Pen, { result }: ChartInput, above: Above): SvgNode[] | null {
  const { em, width, height, theme } = pen;
  const gap = 0.5 * em;
  const least = Math.max(1.8 * em, 0.3 * height);
  const marks = marksOf(result);
  // The unit is already beside the figure.
  const notes = legend(pen, notesOf(marks, { ...readingOf(result), unitName: '' }, false));
  const written = notes && above(least + gap + notes.height);
  if (!written) return null;
  const floor = height - notes.height;
  const radius = Math.min(0.3 * em, 1.2);
  // Not a wall: a wide frame keeps a low curve.
  const [top, bottom] = [Math.max(written.bottom + gap, floor - 0.45 * width) + radius, floor - radius];
  const { low, high } = domainOf(
    marks.flatMap(({ value }) => value ?? []),
    10 ** -result.decimals,
  );
  const step = (width - 2 * radius) / (marks.length - 1);
  const x = (index: number) => radius + index * step;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const points = marks.map(({ value }, i) => (value === null ? null : { x: x(i), y: y(value) }));
  type Point = (typeof points)[number];
  const isThere = (point: Point) => point !== null;
  const curve = line<Point>(
    (point) => point?.x ?? 0,
    (point) => point?.y ?? 0,
  )
    .defined(isThere)
    .digits(3);
  const surface = area<Point>()
    .defined(isThere)
    .x((point) => point?.x ?? 0)
    .y0(y(0))
    .y1((point) => point?.y ?? 0)
    .digits(3);
  const bands = marks.flatMap(({ masked }, i) => {
    if (!masked) return [];
    const [from, to] = [Math.max(x(i - 0.5), 0), Math.min(x(i + 0.5), width)];
    return [{ x: from, y: top, width: to - from, height: bottom - top }];
  });
  const gaps = marks.flatMap(({ value, masked }, i) =>
    value === null && !masked
      ? [
          cross(
            Math.min(Math.max(x(i), 0.2 * em), width - 0.2 * em),
            bottom - 0.5 * em,
            Math.min(em, 2 * step),
          ),
        ]
      : [],
  );
  const color = theme.series[0] as string;
  const { muted, background } = theme.colors;
  const last = points.findLast(isThere) as NonNullable<Point>;
  const rounded = { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' } as const;
  return [
    ...written.nodes,
    element('path', { d: surface(points) ?? '', fill: tint(color, background) }),
    ...(bands.length > 0 ? [hatch(bands, muted)] : []),
    ...(gaps.length > 0 ? [crosses(gaps.join(''), muted)] : []),
    element('path', {
      ...{ d: curve(points) ?? '', fill: 'none', stroke: color },
      ...{ 'stroke-width': theme.strokes.accent, ...rounded },
    }),
    element('circle', { cx: round(last.x), cy: round(last.y), r: round(radius), fill: color }),
    ...(notes.nodes.length > 0
      ? [element('g', { transform: `translate(0 ${round(floor + 0.5 * em)})` }, notes.nodes)]
      : []),
  ];
}

// Around a line that crosses marks of any colour.
export const HALO = 0.25;
// What a person typed keeps its own decimals: it is not a measure. At most 6, as in an indicator.
export function formatTarget(value: number, { decimals, unit }: DataResult): string {
  let own = decimals;
  while (own < 6 && Number(value.toFixed(own)) !== value) own++;
  return formatNumber(value, { decimals: own, unit: unit === '%' ? '%' : '' });
}
const targetName = (label: string) => clean(label) || 'Objectif';

// Never rounded up to a target that is not reached.
function shareOf(total: number, target: number): string {
  const percent = (total / target) * 100;
  if (percent > 0 && percent < 0.1)
    return `Moins de ${formatAmount({ amount: 0.1, unit: '%' })} de l’objectif`;
  const rounded = Math.round(percent * 10) / 10;
  const amount = percent < 100 ? Math.min(rounded, 99.9) : rounded;
  return `${formatAmount({ amount, unit: '%' })} de l’objectif`;
}
function progress(pen: Pen, { result, options }: ChartInput, above: Above): SvgNode[] | null {
  const { em, line, width, theme } = pen;
  // Not null: `refusalOf` has seen to it.
  const [total, target] = [result.total as number, options.target as { value: number; label: string }];
  const share = shareOf(total, target.value);
  const end = ` : ${formatTarget(target.value, result)}`;
  const room = width - pen.measure(end);
  if (pen.measure(share) > width || room < 3 * em) return null;
  const name = `${shorten(targetName(target.label), room, pen.measure)}${end}`;
  const thickness = 0.9 * em;
  // Side by side when there is room.
  const beside = pen.measure(share) + pen.measure(name) + em <= width;
  const written = above(0.6 * em + thickness + 0.3 * em + (beside ? 1 : 2) * line);
  if (!written) return null;
  const top = written.bottom + 0.6 * em;
  const color = theme.series[0] as string;
  const { muted, background } = theme.colors;
  const box = { x: 0, y: top, width, height: thickness };
  const below = top + thickness + 0.3 * em + ASCENT * em;
  return [
    ...written.nodes,
    hollowBar(box, color, background),
    bar({ ...box, width: Math.min(Math.max(total / target.value, 0), 1) * width }, color),
    pen.write(0, below, share),
    beside
      ? pen.write(width, below, name, { anchor: 'end', fill: muted })
      : pen.write(0, below + line, name, { fill: muted }),
  ];
}

// Half a turn. The value inside, the ends of the scale under it, then the name and the target.
function gauge(pen: Pen, label: string, { result, options: { target } }: ChartInput): SvgNode[] | null {
  const { em, line, size, width, height, theme } = pen;
  const { decimals } = result;
  const total = result.total as number;
  const unit = clean(result.unit, 60);
  const isPercent = unit === '%';
  const format = (value: number) => formatNumber(value, { decimals, unit: isPercent ? unit : '' });
  const known = [total, ...(target ? [target.value] : [])];
  const isShare = isPercent && known.every((value) => value >= 0 && value <= 100);
  const step = 10 ** -decimals;
  const domain = isShare
    ? { low: 0, high: 100 }
    : axisOf(
        pen,
        domainOf([...known, 1.1 * (target?.value ?? 0)], step),
        step,
        Number.POSITIVE_INFINITY,
        format,
      );
  if (!domain) return null;
  const { low, high } = domain;

  const name = clean(label) || clean(result.name);
  const names = wrap(isPercent || !unit ? name : clean(`${name} (${unit})`, 260), width, 2, pen.measure);
  const end = target ? ` : ${formatTarget(target.value, result)}` : '';
  // After a short line, which is the mark of the target.
  const before = 0.7 * em;
  const room = width - before - pen.measure(end);
  if (target && room < 3 * em) return null;
  const goal = target && `${shorten(targetName(target.label), room, pen.measure)}${end}`;
  const below = 0.2 * em + line * (1 + names.length + (goal ? 1 : 0));
  const over = 1;
  const outer = Math.min(width / 2 - over, height - below - over, 45);
  const inner = 0.76 * outer;
  const text = format(total);
  // In half a disc, the corners of a wide text are what comes near the ring.
  const scale = Array.from({ length: 26 }, (_, i) => LARGEST - 0.1 * i).find(
    (by) => Math.hypot(pen.measure(text, 700, by * size) / 2, 0.95 * by * em) <= 0.94 * inner,
  );
  const ends = [format(low), format(high)] as const;
  if (outer <= 0 || scale === undefined) return null;
  const [cx, cy] = [width / 2, (height - below - outer - over) / 2 + over + outer];
  const middle = (outer + inner) / 2;
  const places = ends.map((one, i) => {
    const half = pen.measure(one) / 2;
    return Math.min(Math.max(cx + (i === 0 ? -middle : middle), half), width - half);
  }) as [number, number];
  if (places[1] - places[0] < (pen.measure(ends[0]) + pen.measure(ends[1])) / 2 + 0.5 * em) return null;

  const at = (value: number) => ((value - low) / (high - low) - 0.5) * Math.PI;
  const ring = arc<[number, number]>()
    .innerRadius(inner)
    .outerRadius(outer)
    .startAngle(([from, to]) => Math.min(from, to))
    .endAngle(([from, to]) => Math.max(from, to))
    .digits(3);
  const across = (value: number, from: number, to: number, color: string, thick: number) => {
    const [sin, cos] = [Math.sin(at(value)), Math.cos(at(value))];
    const d = `M${round(sin * from)},${round(-cos * from)}L${round(sin * to)},${round(-cos * to)}`;
    return element('path', { d, fill: 'none', stroke: color, 'stroke-width': round(thick) });
  };
  const { colors, strokes, series } = theme;
  const color = series[0] as string;
  const mark = (from: number, to: number, value: number) => [
    across(value, from, to, colors.background, strokes.accent + 2 * HALO),
    across(value, from, to, colors.text, strokes.accent),
  ];
  const first = cy + 0.2 * em + ASCENT * em;
  const drawn = [
    element('path', { d: ring([at(low), at(high)]) ?? '', fill: tint(color, colors.background) }),
    ...(total === 0 ? [] : [element('path', { d: ring([at(0), at(total)]) ?? '', fill: color })]),
    // Elsewhere, zero is an end of the scale.
    ...(low < 0 && high > 0 ? [across(0, inner, outer, colors.muted, strokes.line)] : []),
    ...(target ? mark(inner - 0.6, outer + 0.6, target.value) : []),
  ];
  const goalWidth = goal ? before + pen.measure(goal) : 0;
  const goalLine = first + (names.length + 1) * line;
  return [
    element('g', { transform: `translate(${round(cx)} ${round(cy)})` }, drawn),
    pen.write(cx, cy - 0.2 * scale * em, text, { size: scale * size, weight: 700, anchor: 'middle' }),
    ...ends.map((one, i) =>
      pen.write(places[i] as number, first, one, { anchor: 'middle', fill: colors.muted }),
    ),
    ...names.map((one, i) => pen.write(cx, first + (i + 1) * line, one, { anchor: 'middle' })),
    ...(goal
      ? [
          element('path', {
            d: `M${round(cx - goalWidth / 2 + 0.2 * em)},${round(goalLine + 0.05 * em)}v${round(-0.75 * em)}`,
            ...{ fill: 'none', stroke: colors.text, 'stroke-width': strokes.accent },
          }),
          pen.write(cx - goalWidth / 2 + before, goalLine, goal, { fill: colors.muted }),
        ]
      : []),
  ];
}

/** The text alternative of a figure: what it adds to `describeKpi` is said after it. */
export function describeFigure(kind: FigureKind, label: string, input: ChartInput): string {
  const { result, options } = input;
  const { total } = result;
  const refusal = refusalOf(kind, input);
  const said = [describeKpi(label, result)];
  if (refusal) return `${said[0]} ${refusal}.`;
  if (total === null || kind === 'figure') return said.join(' ');
  if (kind === 'sparkline') {
    const marks = marksOf(result);
    const known = marks.filter(({ value }) => value !== null);
    const masked = marks.filter((mark) => mark.masked).length;
    const { label: when, value } = known.at(-1) as (typeof known)[number];
    const text = formatNumber(value as number, { decimals: result.decimals, unit: clean(result.unit, 60) });
    said.push(`Courbe de ${known.length} valeurs, la dernière en ${clean(when, 100)} : ${text}.`);
    if (masked > 0) said.push(`${masked} ${masked > 1 ? 'valeurs protégées' : 'valeur protégée'}.`);
    const missing = marks.length - known.length - masked;
    if (missing > 0)
      said.push(`${missing} ${missing > 1 ? 'valeurs non disponibles' : 'valeur non disponible'}.`);
    return said.join(' ');
  }
  const { target } = options;
  if (target && kind === 'progress') said.push(`${shareOf(total, target.value)}.`);
  if (target) said.push(`${targetName(target.label)} : ${formatTarget(target.value, result)}.`);
  return said.join(' ');
}
