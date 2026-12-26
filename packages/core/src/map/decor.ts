import type { DrawingSize, MeasureText } from '../charts/draw.ts';
import {
  ASCENT,
  createPen,
  frame as drawing,
  element,
  MIDDLE,
  max,
  type Pen,
  round,
  wrap,
} from '../charts/draw.ts';
import { boxOf } from '../quality/geometry.ts';
import type { Rect } from '../schema/common.ts';
import type { SvgAttributes, SvgNode } from '../schema/computed.ts';
import type { MapContent, MapExtent } from '../schema/map.ts';
import type { PageTheme } from '../schema/page-theme.ts';
import { PICTURE_DOTS } from '../schema/renderer.ts';
import { contrastRatio } from '../schema/theme.ts';
import { convert } from '../schema/units.ts';
import { groundFactor } from './ground.ts';
import { hexOf, type Legend, type LegendEntry, type LegendSymbol, titlesOf } from './legend.ts';
import { pngOf } from './picture.ts';
import { scaleBar, writeDistance, writeScale } from './scale-bar.ts';

export type DecorInput = {
  // Of the block. Millimetres.
  size: DrawingSize;
  // Body text of the page, in points.
  body: number;
  // In the order of the layers: from the bottom to the top.
  legends: readonly Legend[];
  decor: MapContent['decor'];
  extent: MapExtent;
  // The author chose the scale: it is written.
  imposed?: boolean;
  // Of the ground, clockwise: at 90, the north is on the right.
  rotation: number;
  // The frames of the maps that this one situates, with the rotation of their ground.
  insets: readonly { extent: MapExtent; width: number; height: number; rotation?: number }[];
  // Drawn for 22 mm at most, or its texts would shrink with it.
  locator: SvgNode | null;
  theme: PageTheme;
  measurer: MeasureText;
};
// `frame`: the map alone. `decor`: over the whole block. `boxes`: where it draws something. `overflow`: something asked
// could not be drawn.
export type Decor = { frame: Rect; decor: SvgNode | null; boxes: readonly Rect[]; overflow: boolean };

const mm = (points: number) => convert(points, 'pt', 'mm');
// Points.
const SMALLEST = 7;
const THINNEST = 0.25;
// Share of the block that a legend may take, its distance to the map included.
const SHARE = 0.4;
// Millimetres.
const GAP = 2;
const LOCATOR = 22;

type Point = readonly [number, number];
const pathOf = (points: readonly Point[], end = '') =>
  `M${points.map(([x, y]) => `${round(x)},${round(y)}`).join('L')}${end}`;
const stroke = (d: string, color: string, width: number) =>
  element('path', { d, fill: 'none', stroke: color, 'stroke-width': round(width) });

// ---- Symbols

// Lengths of the dashes and the gaps, in widths of the line, as the SDK draws them.
const DASHES: Record<string, readonly number[]> = {
  esriSLSDash: [4, 3],
  esriSLSDashDot: [4, 3, 1, 3],
  esriSLSDashDotDot: [8, 3, 1, 3, 1, 3],
  esriSLSDot: [1, 3],
  esriSLSLongDash: [8, 3],
  esriSLSLongDashDot: [8, 3, 1, 3],
  esriSLSShortDash: [4, 1],
  esriSLSShortDashDot: [4, 1, 1, 1],
  esriSLSShortDashDotDot: [4, 1, 1, 1, 1, 1],
  esriSLSShortDot: [1, 1],
};
type Line = {
  color?: readonly number[] | null | undefined;
  width?: number | undefined;
  style?: string | undefined;
};
// Null: it cannot be seen.
function lineOf(line: Line | undefined, length: number): SvgAttributes | null {
  if (!line?.color || !line.width || line.style === 'esriSLSNull') return null;
  const width = mm(Math.max(THINNEST, line.width));
  const dashes = DASHES[line.style ?? ''];
  // Close enough for the whole pattern to be seen in this length.
  const unit = dashes ? Math.min(width, length / (1.3 * dashes.reduce((a, b) => a + b, 0))) : 0;
  return {
    ...{ stroke: hexOf(line.color), 'stroke-width': round(width) },
    ...(dashes && { 'stroke-dasharray': dashes.map((dash) => round(dash * unit)).join(' ') }),
  };
}
const HATCHES: Record<string, string> = {
  esriSFSHorizontal: '-',
  esriSFSVertical: '|',
  esriSFSCross: '-|',
  // Forward goes down to the right, as the SDK turns it.
  esriSFSForwardDiagonal: '\\',
  esriSFSBackwardDiagonal: '/',
  esriSFSDiagonalCross: '/\\',
};
function hatchOf(signs: string, { x, y, width, height }: Rect): string {
  const step = 1;
  const lines: Point[][] = [];
  const add = (...line: Point[]) => lines.push(line);
  if (signs.includes('-'))
    for (let at = y + step / 2; at < y + height; at += step) add([x, at], [x + width, at]);
  if (signs.includes('|'))
    for (let at = x + step / 2; at < x + width; at += step) add([at, y], [at, y + height]);
  for (const sign of signs.replace(/[-|]/g, ''))
    for (let at = step; at < width + height; at += step * Math.SQRT2) {
      const [from, to] = [Math.max(0, at - height), Math.min(width, at)];
      const across = (along: number) => x + (sign === '/' ? along : width - along);
      add([across(from), y + at - from], [across(to), y + at - to]);
    }
  return lines.map((points) => pathOf(points)).join('');
}

// Of the place that a symbol takes. An area or a line has a size of its own in a legend.
function sizeOf(symbol: LegendSymbol, em: number): DrawingSize {
  if (symbol.type === 'picture')
    return { width: mm((72 / PICTURE_DOTS) * symbol.columns), height: mm((72 / PICTURE_DOTS) * symbol.rows) };
  if (symbol.type === 'esriSFS') return { width: 1.8 * em, height: 1.05 * em };
  if (symbol.type === 'esriSLS') return { width: 2.6 * em, height: mm(Math.max(THINNEST, symbol.width)) };
  const edge = symbol.outline?.color ? mm(Math.max(THINNEST, symbol.outline.width ?? 0)) : 0;
  // From its centre, a triangle goes further than half its size; so does a corner, once turned.
  let reach = symbol.angle ? Math.SQRT2 : 1;
  if (symbol.style === 'esriSMSTriangle') reach = 4 / 3;
  if (symbol.style === 'esriSMSCircle') reach = 1;
  const side = mm(symbol.size) * reach + edge;
  return { width: side, height: side };
}
const CORNERS = {
  esriSMSSquare: [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ],
  esriSMSDiamond: [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ],
  // Equilateral, as high as its size, around its centre of gravity.
  esriSMSTriangle: [
    [0, -4 / 3],
    [1.1547, 2 / 3],
    [-1.1547, 2 / 3],
  ],
  // Two lines, and nothing to fill.
  esriSMSCross: [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ],
  esriSMSX: [
    [-1, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
  ],
} as const;
/** A symbol around a place. Its colours are opaque. */
function drawSymbol(symbol: LegendSymbol, cx: number, cy: number, em: number, theme: PageTheme): SvgNode[] {
  const { width, height } = sizeOf(symbol, em);
  if (symbol.type === 'picture') {
    const box = { x: round(cx - width / 2), y: round(cy - height / 2), width, height };
    const href = pngOf(symbol, symbol.opacity, theme.colors.background);
    // The dots are opaque: the empty ones would hide a coloured shape under the legend.
    const cut = symbol.outline && { 'clip-path': `path('${symbol.outline}')` };
    return [element('image', { ...box, href, ...(cut || {}) })];
  }
  if (symbol.type === 'esriSLS') {
    const line = lineOf(symbol, width);
    const ends: Point[] = [
      [cx - width / 2, cy],
      [cx + width / 2, cy],
    ];
    return line ? [element('path', { d: pathOf(ends), fill: 'none', ...line })] : [];
  }
  if (symbol.type === 'esriSFS') {
    const color = symbol.color && symbol.style !== 'esriSFSNull' ? hexOf(symbol.color) : 'none';
    const own = lineOf(symbol.outline, 2 * width);
    // An area as light as the page would not be seen without an edge, or with a white one: a hairline closes it.
    const isSeen = own && contrastRatio(String(own.stroke), theme.colors.background) >= 3;
    const line =
      own && (isSeen || color === 'none')
        ? own
        : { stroke: theme.colors.muted, 'stroke-width': round(mm(THINNEST)) };
    // A thicker one would hide the area.
    const edge = Math.min(line['stroke-width'] as number, height / 3);
    const box = {
      ...{ x: round(cx - (width - edge) / 2), y: round(cy - (height - edge) / 2) },
      ...{ width: round(width - edge), height: round(height - edge) },
    };
    const hatch = HATCHES[symbol.style];
    const border = { ...line, 'stroke-width': round(edge) };
    if (!hatch || color === 'none') return [element('rect', { ...box, fill: color, ...border })];
    return [
      stroke(hatchOf(hatch, box), color, mm(0.75)),
      element('rect', { ...box, fill: 'none', ...border }),
    ];
  }
  const [r, turn] = [mm(symbol.size) / 2, ((symbol.angle ?? 0) * Math.PI) / 180];
  if (r === 0) return [];
  const line = lineOf(symbol.outline, 6 * r);
  const fill = symbol.color ? hexOf(symbol.color) : 'none';
  if (symbol.style === 'esriSMSCircle')
    return [element('circle', { cx: round(cx), cy: round(cy), r: round(r), fill, ...line })];
  // The angle of ArcGIS goes against the clock.
  const corners = CORNERS[symbol.style].map(
    ([x, y]): Point => [
      cx + r * (x * Math.cos(turn) + y * Math.sin(turn)),
      cy + r * (y * Math.cos(turn) - x * Math.sin(turn)),
    ],
  );
  if (symbol.style !== 'esriSMSCross' && symbol.style !== 'esriSMSX')
    return [element('path', { d: pathOf(corners, 'Z'), fill, ...line })];
  const own = line ?? lineOf({ color: symbol.color, width: 1 }, 6 * r);
  const d = pathOf(corners.slice(0, 2)) + pathOf(corners.slice(2));
  return own ? [element('path', { d, fill: 'none', ...own })] : [];
}

// ---- Legend

type Piece = DrawingSize & { nodes: SvgNode[] };
type Row = { symbol: LegendSymbol; label: string };
const moved = (nodes: SvgNode[], x: number, y: number): SvgNode =>
  element('g', { transform: `translate(${round(x)} ${round(y)})` }, nodes);
function pile(pieces: readonly Piece[], space: number): Piece {
  let y = 0;
  const nodes = pieces.map((piece) => {
    const node = moved(piece.nodes, 0, y);
    y += piece.height + space;
    return node;
  });
  return { width: max(pieces.map(({ width }) => width)), height: y - space, nodes };
}

// Null: it does not fit. A long name may be cut, after four lines or far in a word; a text with a figure never.
function linesOf(pen: Pen, text: string, width: number, weight: 400 | 700 = 400): string[] | null {
  const measure = (one: string) => pen.measure(one, weight);
  const lines = wrap(text, width, 20, measure);
  const broken = lines.join('').replaceAll(' ', '') !== text.replaceAll(' ', '');
  if (/\d/.test(text)) return broken ? null : lines;
  if (broken && lines.some((one) => one.endsWith('…') && one.length < 12)) return null;
  return lines.length <= 4 ? lines : wrap(text, width, 4, measure);
}
function textOf(pen: Pen, text: string, width: number, weight: 400 | 700 = 400): Piece | null {
  const lines = linesOf(pen, text, width, weight);
  if (!lines) return null;
  return {
    width: max(lines.map((one) => pen.measure(one, weight))),
    height: lines.length * pen.line,
    nodes: lines.map((one, i) => pen.write(0, i * pen.line + ASCENT * pen.em, one, { weight })),
  };
}
// On one line if they all fit, or else in columns.
function rowsOf(pen: Pen, given: readonly Row[], width: number, stacked: boolean): Piece | null {
  const { em, line, theme } = pen;
  const [before, space] = [0.5 * em, 1.4 * em];
  const widest = max(given.map(({ symbol }) => sizeOf(symbol, em).width));
  const rows: { symbol: LegendSymbol; size: DrawingSize; lines: string[]; text: number; height: number }[] =
    [];
  const read = new Map<string, string>();
  for (const { symbol, label } of given) {
    const lines = label === '' ? [] : linesOf(pen, label, width - widest - before);
    if (!lines) return null;
    // Two names cut into the same one would lie.
    const text = lines.join('\n');
    if ((read.get(text) ?? label) !== label) return null;
    read.set(text, label);
    const size = sizeOf(symbol, em);
    const height = Math.max(size.height, lines.length * line);
    rows.push({ symbol, size, lines, text: max(lines.map((one) => pen.measure(one))), height });
  }
  if (widest > width) return null;
  const inLine =
    !stacked &&
    rows.reduce((sum, { size, text }) => sum + size.width + before + text + space, -space) <= width;
  const place = (own: number, text: number) => own + before + text + space;
  const column = place(widest, max(rows.map(({ text }) => text)));
  let columns = stacked ? 1 : Math.max(1, Math.floor((width + space) / column));
  if (inLine) columns = rows.length;
  const nodes: SvgNode[] = [];
  let [y, right] = [0, 0];
  for (let start = 0; start < rows.length; start += columns) {
    const cells = rows.slice(start, start + columns);
    const tall = max(cells.map(({ height }) => height));
    const middle = y + tall / 2;
    let x = 0;
    for (const { symbol, size, lines, text } of cells) {
      const own = inLine ? size.width : widest;
      nodes.push(...drawSymbol(symbol, x + own / 2, middle, em, theme));
      const top = middle - ((lines.length - 1) / 2) * line + MIDDLE * em;
      nodes.push(...lines.map((one, l) => pen.write(x + own + before, top + l * line, one)));
      right = Math.max(right, x + own + (lines.length > 0 ? before + text : 0));
      x += inLine ? place(own, text) : column;
    }
    y += tall + 0.2 * em;
  }
  return { width: right, height: y - 0.2 * em, nodes };
}
function rampOf(pen: Pen, entry: Extract<LegendEntry, { kind: 'ramp' }>, width: number): Piece | null {
  const { em, line, theme } = pen;
  const { colors, from, to, marks } = entry;
  const [start, end] = [pen.measure(from), pen.measure(to)];
  if (Math.max(start, end) > width) return null;
  // The two ends on one line, or on two.
  const apart = start + end + em <= width;
  const long = Math.min(width, Math.max(16 * em, start + end + em));
  const [tall, step] = [0.9 * em, long / colors.length];
  const text = tall + (ASCENT + 0.15) * em;
  const edge = mm(THINNEST);
  const nodes = [
    // Each one goes on under the next ones, or the page would show between them.
    ...colors.map((fill, i) =>
      element('rect', {
        ...{ x: round(i * step), y: 0, height: round(tall), fill },
        width: round(long - i * step),
      }),
    ),
    element('rect', {
      ...{ x: round(edge / 2), y: round(edge / 2), width: round(long - edge), height: round(tall - edge) },
      ...{ fill: 'none', stroke: theme.colors.line, 'stroke-width': round(edge) },
    }),
    pen.write(0, text, from),
    ...(to === '' ? [] : [pen.write(long, apart ? text : text + line, to, { anchor: 'end' })]),
  ];
  for (const { at, label } of apart ? marks : []) {
    const [x, half] = [at * long, pen.measure(label) / 2 + 0.6 * em];
    if (x - half < start || x + half > long - end) continue;
    nodes.push(
      stroke(
        pathOf([
          [x, 0],
          [x, tall + 0.2 * em],
        ]),
        theme.colors.text,
        mm(0.5),
      ),
    );
    nodes.push(pen.write(x, text, label, { anchor: 'middle' }));
  }
  return { width: long, height: tall + 0.15 * em + (apart ? 1 : 2) * line, nodes };
}
// Null: a text does not fit in the width. Each heading starts a part, beside the one before if there is room.
function groupOf(pen: Pen, { title, entries }: Legend, width: number, stacked: boolean): Piece | null {
  const [only] = entries;
  if (entries.length === 1 && only?.kind === 'swatch' && only.label === '')
    return rowsOf(pen, [{ symbol: only.symbol, label: title }], width, stacked);
  const name = textOf(pen, title, width, 700);
  const parts: (Piece | null)[][] = [[]];
  const add = (piece: Piece | null) => parts.at(-1)?.push(piece);
  let rows: Row[] = [];
  const flush = () => {
    if (rows.length > 0) add(rowsOf(pen, rows, width, stacked));
    rows = [];
  };
  for (const entry of entries) {
    if (entry.kind === 'swatch') {
      rows.push(entry);
      continue;
    }
    flush();
    if (entry.kind === 'ramp') add(rampOf(pen, entry, width));
    else if (entry.kind === 'sizes') {
      const { symbol } = entry;
      rows = entry.sizes.map(({ size, label }) => ({
        ...{ label, symbol: { ...symbol, [symbol.type === 'esriSMS' ? 'size' : 'width']: size } },
      }));
      flush();
    } else {
      if (entry.kind === 'heading' && parts.at(-1)?.length) parts.push([]);
      add(textOf(pen, entry.label, width));
    }
  }
  flush();
  const drawn = parts.map((part) => part.filter((piece) => piece !== null));
  if (!name || drawn.some((part, i) => part.length < (parts[i]?.length ?? 0))) return null;
  const piled = drawn.map((part) => pile(part, 0.35 * pen.em));
  return pile([name, flow(pen, piled, width, stacked)], 0.35 * pen.em);
}
// Side by side as long as they fit, then below.
function flow(pen: Pen, groups: readonly Piece[], width: number, stacked: boolean): Piece {
  const space = 3 * pen.em;
  const lines: Piece[] = [];
  for (const group of groups) {
    const last = lines.at(-1);
    if (!last || stacked || last.width + space + group.width > width) {
      lines.push({ ...group, nodes: [moved(group.nodes, 0, 0)] });
      continue;
    }
    last.nodes.push(moved(group.nodes, last.width + space, 0));
    last.width += space + group.width;
    last.height = Math.max(last.height, group.height);
  }
  return pile(lines, 0.9 * pen.em);
}

const INCOMPLETE = 'Légende incomplète : cadre trop petit';
type Laid = { pen: Pen; legend: Piece | null; overflow: boolean };
function layLegend({ size, body, legends, decor, theme, measurer }: DecorInput): Laid {
  const smallest = Math.min(SMALLEST, body);
  const beside = decor.legend === 'right';
  const width = beside ? SHARE * size.width - GAP : size.width;
  const height = beside ? size.height : SHARE * size.height - GAP;
  const titles = titlesOf(legends);
  const named = legends.map((legend, i) => ({ ...legend, title: titles[i] as string }));
  const top = decor.legend === 'none' ? [] : named.reverse();
  for (let points = 0.9 * body; ; points *= 0.92) {
    const pen = createPen({ size, theme, body, measureText: measurer }, Math.max(points, smallest));
    if (top.length === 0) return { pen, legend: null, overflow: false };
    const groups = top.map((legend) => groupOf(pen, legend, width, beside));
    const drawn = groups.filter((group) => group !== null);
    if (drawn.length === groups.length) {
      const legend = flow(pen, drawn, width, beside);
      if (legend.height <= height) return { pen, legend, overflow: false };
    }
    if (points > smallest) continue;
    // Whole legends only, as many as fit, and it is said that some are missing.
    const note = textOf(pen, INCOMPLETE, width);
    // Cut, it would say nothing.
    const said = linesOf(pen, INCOMPLETE, width)?.join(' ') === INCOMPLETE;
    if (!note || !said || note.height > height) return { pen, legend: null, overflow: true };
    const kept: Piece[] = [];
    let legend = note;
    for (const group of drawn) {
      const more = pile([flow(pen, [...kept, group], width, beside), note], 0.5 * pen.em);
      if (more.height > height) continue;
      kept.push(group);
      legend = more;
    }
    return { pen, legend, overflow: true };
  }
}

// ---- Over the map

const EARTH_RADIUS = 6_378_137;
// The names of Web Mercator are several: they shrink the ground in the same way.
export const sameProjection = (a: MapExtent, b: MapExtent) =>
  a.wkid === b.wkid || [a, b].every((one) => groundFactor({ ...one, y: EARTH_RADIUS }) !== 1);
// The part of a segment that is in the frame.
function clip([ax, ay]: Point, [bx, by]: Point, { width, height }: DrawingSize): Point[] | null {
  let [from, to] = [0, 1];
  for (const [start, move, end] of [
    [ax, bx - ax, width],
    [ay, by - ay, height],
  ] as const) {
    // Along the edge: in or out as a whole.
    if (Math.abs(move) < 1e-9) {
      if (start < 0 || start > end) return null;
      continue;
    }
    const [one, other] = [-start / move, (end - start) / move];
    from = Math.max(from, Math.min(one, other));
    to = Math.min(to, Math.max(one, other));
  }
  const at = (share: number): Point => [ax + (bx - ax) * share, ay + (by - ay) * share];
  return from < to ? [at(from), at(to)] : null;
}
// Clockwise, as y goes down.
function turned(x: number, y: number, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [x * cos - y * sin, x * sin + y * cos];
}
type Plate = { box: Rect; nodes: SvgNode[] };
function insetPlate(
  { extent, rotation, theme }: DecorInput,
  frame: Rect,
  inset: DecorInput['insets'][number],
): Plate | null {
  if (!sameProjection(extent, inset.extent)) return null;
  const perMetre = 1000 / extent.scale;
  const [east, south] = [inset.extent.x - extent.x, extent.y - inset.extent.y];
  const [dx, dy] = turned(east * perMetre, south * perMetre, rotation);
  const share = inset.extent.scale / extent.scale;
  // Half its sides, large enough to be seen.
  const [w, h] = [Math.max(1, (inset.width * share) / 2), Math.max(1, (inset.height * share) / 2)];
  const corners = (
    [
      [-w, -h],
      [w, -h],
      [w, h],
      [-w, h],
    ] as const
  ).map(([x, y]): Point => {
    const [cx, cy] = turned(x, y, rotation - (inset.rotation ?? 0));
    return [frame.width / 2 + dx + cx, frame.height / 2 + dy + cy];
  });
  const whole = corners.every(([x, y]) => x >= 0 && x <= frame.width && y >= 0 && y <= frame.height);
  const sides = corners.map((corner, i) => clip(corner, corners[(i + 1) % 4] as Point, frame));
  const d = whole ? pathOf(corners, 'Z') : sides.map((side) => (side ? pathOf(side) : '')).join('');
  if (d === '') return null;
  const { accent } = theme.strokes;
  // On a ground of any colour.
  return {
    box: boxOf(whole ? corners : sides.flatMap((side) => side ?? [])),
    nodes: [stroke(d, theme.colors.background, 3 * accent), stroke(d, theme.colors.accent, accent)],
  };
}

// What is written over the map has the colour of the page behind it.
const MARGIN = 2;
const behind = ({ x, y, width, height }: Rect, { colors }: PageTheme): SvgNode => {
  const box = { x: round(x), y: round(y), width: round(width), height: round(height) };
  return element('rect', { ...box, fill: colors.background });
};
function northPlate(pen: Pen, { rotation, theme }: DecorInput, frame: Rect): Plate {
  const r = 2.1 * pen.em;
  const [cx, cy] = [frame.width - MARGIN - r, MARGIN + r];
  const at = (x: number, y: number): Point => {
    const [dx, dy] = turned(x * r, y * r, rotation);
    return [cx + dx, cy + dy];
  };
  const [x, y] = at(0, -0.6);
  const arrow = [at(0, -0.22), at(0.32, 0.8), at(0, 0.58), at(-0.32, 0.8)];
  const { background, text } = theme.colors;
  return {
    box: { x: cx - r, y: cy - r, width: 2 * r, height: 2 * r },
    nodes: [
      element('circle', { cx: round(cx), cy: round(cy), r: round(r), fill: background }),
      element('path', { d: pathOf(arrow, 'Z'), fill: text }),
      // Always upright.
      pen.write(x, y + MIDDLE * pen.em, 'N', { anchor: 'middle', weight: 700 }),
    ],
  };
}
function scalePlate(pen: Pen, { extent, imposed, theme }: DecorInput, frame: Rect): Plate {
  const { em, line } = pen;
  const { millimetres, metres } = scaleBar(extent, frame.width);
  const distance = writeDistance(metres);
  const scale = writeScale(extent);
  const pad = 0.5 * em;
  const width = Math.max(millimetres, pen.measure(distance), imposed ? pen.measure(scale) : 0) + 2 * pad;
  const height = (imposed ? 2.4 : 1.4) * line + 2 * pad;
  const box = { x: MARGIN, y: frame.height - MARGIN - height, width, height };
  const [middle, bar] = [box.x + width / 2, box.y + pad + 1.3 * line];
  const [left, right] = [middle - millimetres / 2, middle + millimetres / 2];
  const write = (text: string, top: number) =>
    pen.write(middle, top + ASCENT * em, text, { anchor: 'middle' });
  const ends: Point[] = [
    [left, bar - 0.4 * em],
    [left, bar],
    [right, bar],
    [right, bar - 0.4 * em],
  ];
  return {
    box,
    nodes: [
      behind(box, theme),
      write(distance, box.y + pad),
      stroke(pathOf(ends), theme.colors.text, mm(1)),
      ...(imposed ? [write(scale, bar + 0.1 * line)] : []),
    ],
  };
}
function locatorPlate(locator: SvgNode, { theme }: DecorInput): Plate | null {
  const [, , width = 0, height = 0] = (locator.attributes.viewBox ?? '').split(/[ ,]+/).map(Number);
  if (!(width > 0 && height > 0)) return null;
  const share = Math.min(1, LOCATOR / width, LOCATOR / height);
  const pad = 1;
  const box = { x: MARGIN, y: MARGIN, width: width * share + 2 * pad, height: height * share + 2 * pad };
  const place = {
    ...{ x: box.x + pad, y: box.y + pad },
    ...{ width: round(width * share), height: round(height * share) },
  };
  return {
    box,
    nodes: [behind(box, theme), { ...locator, attributes: { ...locator.attributes, ...place } }],
  };
}

/** The legend, the scale bar, the north and the locator of a map, and what they leave to the map. */
export function drawDecor(input: DecorInput): Decor {
  const { size, decor, rotation, insets, locator } = input;
  const { pen, legend, overflow: cut } = layLegend(input);
  const beside = decor.legend === 'right';
  const frame: Rect = {
    ...{ x: 0, y: 0 },
    width: round(size.width - (legend && beside ? legend.width + GAP : 0)),
    height: round(size.height - (legend && !beside ? legend.height + GAP : 0)),
  };
  const outlines = insets.flatMap((inset) => insetPlate(input, frame, inset) ?? []);
  const nodes = outlines.flatMap(({ nodes }) => nodes);
  // Where there is no room for all, the first ones win.
  const plates = [
    ...(decor.north || rotation !== 0 ? [northPlate(pen, input, frame)] : []),
    ...(decor.scaleBar ? [scalePlate(pen, input, frame)] : []),
    ...(decor.locator && locator ? [locatorPlate(locator, input)] : []),
  ];
  const kept: Rect[] = [];
  for (const plate of plates) {
    if (!plate) continue;
    const { x, y, width, height } = plate.box;
    const inside = x >= 0 && y >= 0 && x + width <= frame.width && y + height <= frame.height;
    const apart = (other: Rect) =>
      x >= other.x + other.width ||
      other.x >= x + width ||
      y >= other.y + other.height ||
      other.y >= y + height;
    if (!inside || !kept.every(apart)) continue;
    kept.push(plate.box);
    nodes.push(...plate.nodes);
  }
  const boxes = [...outlines.map(({ box }) => box), ...kept];
  if (legend) {
    const [x, y] = beside ? [frame.width + GAP, 0] : [0, frame.height + GAP];
    nodes.push(moved(legend.nodes, x, y));
    boxes.push({ x, y, width: legend.width, height: legend.height });
  }
  return {
    frame,
    decor: nodes.length > 0 ? drawing(pen, nodes) : null,
    boxes,
    overflow: cut || kept.length < plates.length,
  };
}
