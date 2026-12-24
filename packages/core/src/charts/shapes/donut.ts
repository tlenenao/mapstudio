import { arc } from 'd3-shape';
import { contrastRatio, type SvgNode } from '../../schema/index.ts';
import { bar, element, hatch, MIDDLE, max, type Pen, round, shorten } from '../draw.ts';
import { formatNumber } from '../numbers.ts';
import { type Part, PROTECTED } from '../points.ts';

const percent = (tenths: number) => formatNumber(tenths / 10, { decimals: 1, unit: '%' });
const colorOf = (pen: Pen, index: number) => pen.theme.series[index] as string;
// The colour of a figure written on a part.
const inkOf = ({ theme: { colors } }: Pen, fill: string) =>
  contrastRatio(colors.background, fill) >= contrastRatio(colors.text, fill)
    ? colors.background
    : colors.text;

type Area = { left: number; top: number; width: number; height: number; centered: boolean };
// Lines that name the parts, in up to three columns. Null: they do not fit.
// Each part has a number, in the drawing and here: once printed in grey, its colour says nothing.
function key(pen: Pen, parts: readonly Part[], area: Area, shares: boolean): SvgNode[] | null {
  const { em, theme } = pen;
  const row = 1.5 * em;
  const side = 1.25 * em;
  const before = side + 0.5 * em;
  const figures = shares ? max(parts.map((part) => pen.measure(textOf(part), 700))) + 0.7 * em : 0;
  for (let columns = 1; columns <= 3; columns++) {
    const rows = Math.ceil(parts.length / columns);
    if (rows * row > area.height) continue;
    const column = (area.width - (columns - 1) * em) / columns;
    const room = column - before - figures;
    // Less would leave no readable name.
    if (room < 3 * em) return null;
    // The only name that must never be cut.
    if (parts.some(({ kind }) => kind === 'masked') && pen.measure(PROTECTED) > room + figures) return null;
    const first = area.top + (area.centered ? (area.height - rows * row) / 2 : 0);
    return parts.flatMap((part, i): SvgNode[] => {
      const x = area.left + Math.floor(i / rows) * (column + em);
      const middle = first + ((i % rows) + 0.5) * row;
      const box = { x, y: middle - side / 2, width: side, height: side };
      const baseline = middle + MIDDLE * em;
      if (part.kind === 'masked') {
        return [hatch([box], theme.colors.muted), pen.write(x + before, baseline, part.label)];
      }
      const end = x + before + figures;
      const share = pen.write(end - 0.7 * em, baseline, textOf(part), { weight: 700, anchor: 'end' });
      return [
        bar(box, colorOf(pen, i)),
        number(pen, i, x + side / 2, middle),
        ...(shares ? [share] : []),
        pen.write(end, baseline, shorten(part.label, room, pen.measure)),
      ];
    });
  }
  return null;
}
const textOf = ({ kind, tenths }: Part) =>
  kind === 'shown' ? percent(tenths) : kind === 'empty' ? 'n.\u00a0d.' : '';
const number = (pen: Pen, index: number, x: number, middle: number) =>
  pen.write(x, middle + MIDDLE * pen.em, String(index + 1), {
    anchor: 'middle',
    weight: 700,
    fill: inkOf(pen, colorOf(pen, index)),
  });

export function donut(pen: Pen, parts: readonly Part[]): SvgNode[] | null {
  const { em, width, height, theme } = pen;
  const beside = width >= 1.2 * height;
  const size = beside ? Math.min(height, 0.42 * width, 80) : Math.min(width, 0.55 * height, 80);
  const gap = 1.2 * em;
  const area = beside
    ? { left: size + gap, top: 0, width: width - size - gap, height, centered: true }
    : { left: 0, top: size + gap, width, height: height - size - gap, centered: false };
  const lines = key(pen, parts, area, true);
  // The gap between two parts is a line of the background, half of it outside.
  const outer = size / 2 - 0.2;
  const inner = 0.58 * outer;
  if (!lines || outer - inner < 1.4 * em) return null;
  const [cx, cy] = [beside ? size / 2 : width / 2, beside ? height / 2 : size / 2];
  const total = parts.reduce((sum, { weight }) => sum + weight, 0);
  const ring = arc<{ startAngle: number; endAngle: number }>()
    .innerRadius(inner)
    .outerRadius(outer)
    .digits(3);
  const { background, muted } = theme.colors;
  const middle = (outer + inner) / 2;
  let angle = 0;
  const slices = parts.flatMap((part, i): SvgNode[] => {
    const [from, to] = [angle, angle + (part.weight / total) * 2 * Math.PI];
    angle = to;
    if (part.weight === 0) return [];
    const d = ring({ startAngle: from, endAngle: to }) ?? '';
    const point = (at: number, radius: number) =>
      `${round(Math.sin(at) * radius)},${round(-Math.cos(at) * radius)}`;
    if (part.kind === 'masked') {
      // Inside the line that surrounds the other parts.
      const margin = Math.min(0.2 / inner, (to - from) / 4);
      const span = to - from - 2 * margin;
      const count = Math.max(2, Math.round(span * middle));
      const lines = Array.from({ length: count + 1 }, (_, line) => {
        const at = from + margin + (span * line) / count;
        return `M${point(at, inner + 0.2)}L${point(at, outer - 0.2)}`;
      });
      return [element('path', { d: lines.join(''), fill: 'none', stroke: muted, 'stroke-width': 0.15 })];
    }
    const at = (from + to) / 2;
    const [x, y] = [Math.sin(at) * middle, -Math.cos(at) * middle];
    const slice = element('path', {
      d,
      fill: colorOf(pen, i),
      // Around a whole ring there is nothing to separate.
      ...(part.weight === total ? {} : { stroke: background, 'stroke-width': 0.4 }),
    });
    return (to - from) * middle < 1.4 * em ? [slice] : [slice, number(pen, i, x, y)];
  });
  return [element('g', { transform: `translate(${round(cx)} ${round(cy)})` }, slices), ...lines];
}

// One bar for the whole, as wide as the frame.
export function stacked(pen: Pen, parts: readonly Part[]): SvgNode[] | null {
  const { em, width, height, theme } = pen;
  const thickness = Math.min(Math.max(0.3 * height, 2 * em), 14);
  const top = thickness + 0.8 * em;
  const total = parts.reduce((sum, { weight }) => sum + weight, 0);
  // Written on the parts when they all have room, otherwise beside their names.
  const direct =
    thickness > 2.6 * em &&
    parts.every(
      (part) => part.kind === 'masked' || (part.weight / total) * width > pen.measure(textOf(part), 700) + em,
    );
  const area = { left: 0, top, width, height: height - top, centered: false };
  const lines = key(pen, parts, area, !direct);
  if (!lines) return null;
  let x = 0;
  const segments = parts.flatMap((part, i): SvgNode[] => {
    const box = { x, y: 0, width: (part.weight / total) * width, height: thickness };
    x += box.width;
    if (part.weight === 0) return [];
    if (part.kind === 'masked') return [hatch([box], theme.colors.muted)];
    const gap = Math.min(0.4, box.width / 3);
    return [
      bar(box, colorOf(pen, i)),
      ...(x < width - 0.001
        ? [bar({ x: x - gap, y: 0, width: gap, height: thickness }, theme.colors.background)]
        : []),
      ...(box.width < 1.4 * em
        ? []
        : [number(pen, i, box.x + box.width / 2, thickness / 2 - (direct ? 0.65 * em : 0))]),
      ...(direct
        ? [
            pen.write(box.x + box.width / 2, thickness / 2 + (0.65 + MIDDLE) * em, textOf(part), {
              anchor: 'middle',
              fill: inkOf(pen, colorOf(pen, i)),
            }),
          ]
        : []),
    ];
  });
  return [...segments, ...lines];
}
