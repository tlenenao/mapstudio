import { contrastRatio, type SvgNode } from '../../schema/index.ts';
import { bar, element, hatch, MIDDLE, max, namesOf, type Pen, round } from '../draw.ts';
import { formatNumber } from '../numbers.ts';
import { ringPath } from '../paths.ts';
import { type Part, PROTECTED } from '../points.ts';

const percent = (tenths: number) => formatNumber(tenths / 10, { decimals: 1, unit: '%' });
const colorOf = (pen: Pen, index: number) => pen.theme.series[index] as string;
// The colour of a figure written on a part.
const inkOf = ({ theme: { colors } }: Pen, fill: string) =>
  contrastRatio(colors.background, fill) >= contrastRatio(colors.text, fill)
    ? colors.background
    : colors.text;

type Area = { left: number; top: number; width: number; height: number; centered: boolean };
// Lines that name the parts, in up to three columns, on two lines for a long name. Null: they do not fit.
// Each part has a number, in the drawing and here: once printed in grey, its colour says nothing.
function key(
  pen: Pen,
  parts: readonly Part[],
  area: Area,
  shares: boolean,
): { height: number; nodes: SvgNode[] } | null {
  const { em, line } = pen;
  const before = 1.75 * em;
  const figures = shares ? max(parts.map((part) => pen.measure(textOf(part), 700))) + 0.7 * em : 0;
  const shown = parts.filter(({ kind }) => kind !== 'masked').map(({ label }) => label);
  let best: { rows: number; column: number; names: string[][]; heights: number[]; height: number } | null =
    null;
  for (let columns = 1; columns <= 3; columns++) {
    const rows = Math.ceil(parts.length / columns);
    const column = (area.width - (columns - 1) * em) / columns;
    const room = column - before - figures;
    // Less would leave no readable name, or cut the only one that must never be.
    const hidden = shown.length < parts.length && pen.measure(PROTECTED) > room + figures;
    if (room < 3 * em || hidden) break;
    for (const lines of [1, 2]) {
      const names = namesOf(shown, room, lines, pen);
      if (!names) continue;
      const heights = parts.map((_, i) => 1.5 * em + ((names[i]?.length ?? 1) - 1) * line);
      const height = max(
        Array.from({ length: columns }, (_, c) =>
          heights.slice(c * rows, (c + 1) * rows).reduce((sum, one) => sum + one, 0),
        ),
      );
      if (height > area.height) continue;
      const layout = { rows, column, names, heights, height };
      if (names.every((name, i) => name.join(' ') === shown[i]))
        return drawKey(pen, parts, area, layout, figures);
      // Two lines hold more of a name than one, narrower columns hold less.
      if (!best || best.rows === rows) best = layout;
    }
  }
  return best && drawKey(pen, parts, area, best, figures);
}
function drawKey(
  pen: Pen,
  parts: readonly Part[],
  area: Area,
  layout: { rows: number; column: number; names: string[][]; heights: number[]; height: number },
  figures: number,
) {
  const { em, line, theme } = pen;
  const { rows, column, names, heights, height } = layout;
  const side = 1.25 * em;
  const first = area.top + (area.centered ? (area.height - height) / 2 : 0);
  let top = first;
  const nodes = parts.flatMap((part, i): SvgNode[] => {
    if (i % rows === 0) top = first;
    const x = area.left + Math.floor(i / rows) * (column + em);
    const middle = top + 0.75 * em;
    top += heights[i] as number;
    const box = { x, y: middle - side / 2, width: side, height: side };
    const baseline = middle + MIDDLE * em;
    const start = x + 1.75 * em;
    if (part.kind === 'masked') {
      return [hatch([box], theme.colors.muted), pen.write(start, baseline, part.label)];
    }
    const end = start + figures;
    const share = pen.write(end - 0.7 * em, baseline, textOf(part), { weight: 700, anchor: 'end' });
    return [
      bar(box, colorOf(pen, i)),
      number(pen, i, x + side / 2, middle),
      ...(figures > 0 ? [share] : []),
      ...(names[i] ?? []).map((text, n) => pen.write(end, baseline + n * line, text)),
    ];
  });
  return { height, nodes };
}
// Rounded to zero, a part that exists would read as none.
const textOf = ({ kind, tenths, weight }: Part) => {
  if (kind !== 'shown') return kind === 'empty' ? 'n.\u00a0d.' : '';
  return tenths === 0 && weight > 0 ? `<\u00a0${percent(1)}` : percent(tenths);
};
const number = (pen: Pen, index: number, x: number, middle: number) =>
  pen.write(x, middle + MIDDLE * pen.em, String(index + 1), {
    anchor: 'middle',
    weight: 700,
    fill: inkOf(pen, colorOf(pen, index)),
  });

// `partAt`: the rank of the part drawn there, or -1.
type Shares = { nodes: SvgNode[]; partAt: (point: { x: number; y: number }) => number };
/** The part that holds this share of the whole, from 0 to 1. */
function partIn(parts: readonly Part[], total: number, share: number): number {
  let end = 0;
  return parts.findIndex(({ weight }) => {
    end += weight / total;
    return share < end;
  });
}

export function donut(pen: Pen, parts: readonly Part[]): Shares | null {
  const { em, width, height, theme } = pen;
  const beside = width >= 1.2 * height;
  const size = beside ? Math.min(height, 0.42 * width, 80) : Math.min(width, 0.55 * height, 80);
  const gap = 1.2 * em;
  const area = beside
    ? { left: size + gap, top: 0, width: width - size - gap, height, centered: true }
    : { left: 0, top: size + gap, width, height: height - size - gap, centered: false };
  const lines = key(pen, parts, area, true);
  const outer = size / 2 - 0.2;
  const inner = 0.58 * outer;
  if (!lines || outer - inner < 1.4 * em) return null;
  const [cx, cy] = [beside ? size / 2 : width / 2, beside ? height / 2 : size / 2];
  const total = parts.reduce((sum, { weight }) => sum + weight, 0);
  const { background, muted } = theme.colors;
  const middle = (outer + inner) / 2;
  const point = (at: number, radius: number) =>
    `${round(Math.sin(at) * radius)},${round(-Math.cos(at) * radius)}`;
  const starts: { at: number; arc: number }[] = [];
  let angle = 0;
  const slices = parts.flatMap((part, i): SvgNode[] => {
    const [from, to] = [angle, angle + (part.weight / total) * 2 * Math.PI];
    angle = to;
    if (part.weight === 0) return [];
    starts.push({ at: from, arc: (to - from) * middle });
    if (part.kind === 'masked') {
      // Clear of the lines that separate the parts.
      const margin = Math.min(0.2 / inner, (to - from) / 4);
      const span = to - from - 2 * margin;
      const count = Math.max(2, Math.round(span * middle));
      const lines = Array.from({ length: count + 1 }, (_, line) => {
        const at = from + margin + (span * line) / count;
        return `M${point(at, inner)}L${point(at, outer)}`;
      });
      return [element('path', { d: lines.join(''), fill: 'none', stroke: muted, 'stroke-width': 0.15 })];
    }
    const d = ringPath(from, to, inner, outer);
    const at = (from + to) / 2;
    const [x, y] = [Math.sin(at) * middle, -Math.cos(at) * middle];
    const slice = element('path', { d, fill: colorOf(pen, i) });
    return (to - from) * middle < 1.4 * em ? [slice] : [slice, number(pen, i, x, y)];
  });
  // A line of the background between two parts, thinner beside a thin one, which it would hide.
  const separators = starts.map(({ at, arc }, i) => {
    const width = Math.min(0.4, Math.max(0.05, Math.min(arc, (starts.at(i - 1) as { arc: number }).arc) / 3));
    const d = `M${point(at, inner - 0.1)}L${point(at, outer + 0.1)}`;
    return element('path', { d, fill: 'none', stroke: background, 'stroke-width': round(width) });
  });
  // Around a whole ring there is nothing to separate.
  const drawn = starts.length > 1 ? [...slices, ...separators] : slices;
  return {
    nodes: [element('g', { transform: `translate(${round(cx)} ${round(cy)})` }, drawn), ...lines.nodes],
    partAt: ({ x, y }) => {
      const radius = Math.hypot(x - cx, y - cy);
      if (radius < inner || radius > outer) return -1;
      const turn = Math.atan2(x - cx, cy - y) / (2 * Math.PI);
      return partIn(parts, total, turn < 0 ? turn + 1 : turn);
    },
  };
}

// One bar for the whole, as wide as the frame.
export function stacked(pen: Pen, parts: readonly Part[]): Shares | null {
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
  // In the middle of a tall frame.
  const shift = round((height - top - lines.height) / 2);
  return {
    nodes: [element('g', { transform: `translate(0 ${shift})` }, [...segments, ...lines.nodes])],
    partAt: ({ x, y }) =>
      x < 0 || y < shift || y > shift + thickness ? -1 : partIn(parts, total, x / width),
  };
}
