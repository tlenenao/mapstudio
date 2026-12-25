import {
  convert,
  DEFAULT_THEME,
  type FontFamily,
  type PageTheme,
  type SvgAttributes,
  type SvgNode,
} from '../schema/index.ts';

export type TextFont = { family: FontFamily; size: number; weight: 400 | 700 }; // points
export type MeasureText = (text: string, font: TextFont) => number; // width in mm
export type DrawingSize = { width: number; height: number }; // mm
export type DrawContext = {
  size: DrawingSize;
  theme: PageTheme;
  body: number;
  measureText: MeasureText;
  // Bars fill a high frame. Not in the grid, whose pages keep the ones they have.
  isRoomy?: boolean;
  // Points: a name cut short may take smaller letters, down to these. Without it, it keeps their size.
  least?: number;
};

// `+ 0`: no negative zero, which JSON would not give back.
export const round = (value: number): number => Math.round(value * 1000) / 1000 + 0;
export const max = (values: readonly number[]): number => values.reduce((a, b) => Math.max(a, b), 0);

export const element = (
  tag: SvgNode['tag'],
  attributes: SvgAttributes,
  children: SvgNode['children'] = [],
): SvgNode => ({ tag, attributes, children });

// Control characters make a document invalid, and direction overrides would reverse what follows.
const UNWANTED = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069\ufffe\uffff ]+/gu;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
// One line of readable text, of a length that can be measured many times.
export function clean(text: string, limit = 200): string {
  const line = text.slice(0, limit).replace(UNWANTED, ' ').trim();
  if (!VISIBLE.test(line)) return '';
  return text.length > limit ? `${line}…` : line;
}

export type TextOptions = { size?: number; weight?: 400 | 700; fill?: string; anchor?: 'middle' | 'end' };
// Everything a shape needs to measure and write. Lengths in mm, except `size`, in points.
export type Pen = {
  theme: PageTheme;
  width: number;
  height: number;
  size: number;
  em: number;
  line: number;
  // Last resort before no drawing at all: names that clash are cut in the middle.
  cutMiddle?: boolean;
  isRoomy?: boolean;
  // Room left free above the marks, between the legend and the plot, for the annotations.
  head?: number;
  measure(text: string, weight?: 400 | 700, size?: number): number;
  write(x: number, baseline: number, text: string, options?: TextOptions): SvgNode;
};
// Within its line, the baseline of a text. Accents and descenders stay inside.
export const ASCENT = 0.92;
const LINE = 1.2;
// From the middle of a capital or a figure down to the baseline.
export const MIDDLE = 0.33;

export function createPen(
  { size: frame, theme, measureText, isRoomy = false }: DrawContext,
  size: number,
): Pen {
  const family = theme.fonts.body;
  // Measured at the size that is written: rounding it afterwards would widen a long text.
  const written = (points: number) => round(convert(points, 'pt', 'mm'));
  const em = written(size);
  return {
    theme,
    width: frame.width,
    height: frame.height,
    size,
    em,
    line: em * LINE,
    isRoomy,
    measure: (text, weight = 400, at = size) =>
      measureText(text, { family, size: convert(written(at), 'mm', 'pt'), weight }),
    // The family, the usual size and the usual colour are on the root: a drawing must hold few values.
    write: (x, baseline, text, { size: other, weight, fill, anchor } = {}) =>
      element(
        'text',
        {
          x: round(x),
          y: round(baseline),
          ...(other === undefined || other === size ? {} : { 'font-size': written(other) }),
          ...(weight === 700 ? { 'font-weight': weight } : {}),
          ...(fill === undefined ? {} : { fill }),
          ...(anchor === undefined ? {} : { 'text-anchor': anchor }),
        },
        [text],
      ),
  };
}
// Smallest text, in points, unless the body of the page is already smaller.
const SMALLEST = 7;
// The drawing with the largest text that fits, from the size `from` down. Null: the frame is too small.
export function fit(
  context: DrawContext,
  from: number,
  draw: (pen: Pen) => SvgNode[] | null,
  smallest = Math.min(SMALLEST, context.body),
): SvgNode | null {
  for (let size = from; ; size *= 0.92) {
    const pen = createPen(context, Math.max(size, smallest));
    const nodes = draw(pen);
    if (nodes) return frame(pen, nodes);
    if (size <= smallest) return null;
  }
}
// A chart, whose names are cut only when it does not fit otherwise.
export function fitChart(
  context: DrawContext,
  draw: (pen: Pen) => { nodes: SvgNode[] } | null,
): SvgNode | null {
  const from = context.body * 0.9;
  return (
    fit(context, from, (pen) => draw(pen)?.nodes ?? null) ??
    fit(context, from, (pen) => draw({ ...pen, cutMiddle: true })?.nodes ?? null)
  );
}
// The first forms write the widths of `default@1`: each stands for the one of the theme.
const { hairline, line: thin, accent } = DEFAULT_THEME.strokes;
function withStrokes(nodes: readonly SvgNode[], { strokes }: PageTheme): SvgNode[] {
  const widths = new Map([
    [hairline, strokes.hairline],
    [thin, strokes.line],
    [accent, strokes.accent],
  ]);
  const visit = (node: SvgNode): SvgNode => {
    const width = widths.get(node.attributes['stroke-width'] ?? 0);
    return {
      ...node,
      attributes: width === undefined ? node.attributes : { ...node.attributes, 'stroke-width': width },
      children: node.children.map((child) => (typeof child === 'string' ? child : visit(child))),
    };
  };
  return nodes.map(visit);
}
export const frame = ({ theme, width, height, em }: Pen, children: SvgNode[]): SvgNode =>
  element(
    'svg',
    {
      viewBox: `0 0 ${round(width)} ${round(height)}`,
      'font-family': `'${theme.fonts.body}'`,
      'font-size': round(em),
      fill: theme.colors.text,
    },
    withStrokes(children, theme),
  );

type Measure = (text: string) => number;
const segmenter = new Intl.Segmenter('fr', { granularity: 'grapheme' });
// Longest beginning that fits, never cut inside an emoji or an accented letter.
function beginning(text: string, width: number, measure: Measure, end = ''): string {
  const parts = Array.from(segmenter.segment(text), ({ segment }) => segment);
  let [low, high] = [0, parts.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(parts.slice(0, middle).join('') + end) <= width) low = middle;
    else high = middle - 1;
  }
  return parts.slice(0, low).join('');
}
export function shorten(text: string, width: number, measure: Measure): string {
  if (measure(text) <= width) return text;
  const start = beginning(text, width, measure, '…').trimEnd();
  return start !== '' || measure('…') <= width ? `${start}…` : '';
}
export function wrap(text: string, width: number, lines: number, measure: Measure): string[] {
  const result: string[] = [];
  let rest = text;
  while (rest !== '' && result.length < lines - 1 && measure(rest) > width) {
    const start = beginning(rest, width, measure);
    const space = rest[start.length] === ' ' ? start.length : start.lastIndexOf(' ');
    // A word is cut with an ellipsis, not split.
    if (space <= 0) break;
    const line = rest.slice(0, space);
    result.push(line);
    rest = rest.slice(line.length).trimStart();
  }
  return [...result, shorten(rest, width, measure)].filter((line) => line !== '');
}

// "Atelier de… nord": the last word is often the one that differs. Null: under three letters before it.
function middleCut(name: string, width: number, measure: Measure): string[] | null {
  const end = `… ${name.slice(name.lastIndexOf(' ') + 1)}`;
  const start = beginning(name, width, measure, end).trimEnd();
  return start.length < 3 ? null : [start + end];
}
// Names on one line or more. Null: once cut, two different names would read the same.
export function namesOf(
  names: readonly string[],
  width: number,
  lines: number,
  { measure, cutMiddle }: Pick<Pen, 'measure' | 'cutMiddle'>,
): string[][] | null {
  const clashing = (written: readonly string[][]) => {
    const read = written.map((name) => name.join('\n'));
    return names.map((name, i) => read.some((text, j) => text === read[i] && names[j] !== name));
  };
  const written = names.map((name) => wrap(name, width, lines, measure));
  const clashes = clashing(written);
  const result: string[][] = [];
  for (const [i, name] of names.entries()) {
    const shown = clashes[i] ? cutMiddle && middleCut(name, width, measure) : written[i];
    if (!shown) return null;
    result.push(shown);
  }
  return clashing(result).includes(true) ? null : result;
}

// A sentence in place of a drawing, always whole: smaller rather than cut.
export function message(context: DrawContext, text: string): SvgNode {
  for (let size = context.body; size > 0.01; size *= 0.9) {
    const pen = createPen(context, size);
    const rows = Math.min(4, Math.floor(pen.height / pen.line));
    const words = text.split(' ');
    if (rows < 1 || words.some((word) => pen.measure(word) > pen.width)) continue;
    const lines = wrap(text, pen.width, rows, pen.measure);
    if (lines.join(' ') !== text) continue;
    const top = (pen.height - lines.length * pen.line) / 2;
    const { muted } = pen.theme.colors;
    return frame(
      pen,
      lines.map((line, i) =>
        pen.write(pen.width / 2, top + i * pen.line + ASCENT * pen.em, line, {
          anchor: 'middle',
          fill: muted,
        }),
      ),
    );
  }
  return frame(createPen(context, context.body), []);
}

type Box = { x: number; y: number; width: number; height: number };
// "No reading here": thin slanted lines, cut at the edges by computation, as a drawing has no clipping.
// The spacing grows with the surface, so that the path never exceeds what a document accepts.
export function hatch(boxes: readonly Box[], color: string): SvgNode {
  const length = boxes.reduce((sum, { width, height }) => sum + width + height, 0);
  const spacing = Math.max(1, length / 1500);
  let d = '';
  for (const { x, y, width, height } of boxes) {
    const last = x + y + width + height;
    for (let c = (Math.floor((x + y) / spacing) + 1) * spacing; c < last; c += spacing) {
      const [from, to] = [Math.max(x, c - y - height), Math.min(x + width, c - y)];
      d += `M${round(from)},${round(c - from)}L${round(to)},${round(c - to)}`;
    }
  }
  return element('path', { d, fill: 'none', stroke: color, 'stroke-width': 0.15 });
}
export const cross = (x: number, y: number, em: number) => {
  const r = 0.2 * em;
  const [left, right, top, bottom] = [round(x - r), round(x + r), round(y - r), round(y + r)];
  return `M${left},${top}L${right},${bottom}M${left},${bottom}L${right},${top}`;
};
export const crosses = (d: string, color: string) =>
  element('path', { d, fill: 'none', stroke: color, 'stroke-width': 0.25 });

export type LegendItem = { mark: 'none' | 'solid' | 'hollow' | 'hatch' | 'cross'; label: string };
export const HOLLOW = 0.3;
// Items on as few lines as possible, from the top left corner. Null: one of them does not fit.
export function legend(pen: Pen, items: readonly LegendItem[]): { height: number; nodes: SvgNode[] } | null {
  const { em, line, theme } = pen;
  const side = 0.7 * em;
  const [color, muted] = [theme.series[0] as string, theme.colors.muted];
  const nodes: SvgNode[] = [];
  let [x, top] = [0, 0];
  for (const { mark, label } of items) {
    const before = mark === 'none' ? 0 : side + 0.4 * em;
    const width = before + pen.measure(label);
    if (width > pen.width) return null;
    if (x > 0 && x + width > pen.width) [x, top] = [0, top + line];
    const baseline = top + ASCENT * em;
    const box = { x, y: baseline - side, width: side, height: side };
    if (mark === 'solid') nodes.push(bar(box, color));
    if (mark === 'hollow') nodes.push(hollowBar(box, color, theme.colors.background));
    if (mark === 'hatch') nodes.push(hatchedBox(box, muted));
    if (mark === 'cross') nodes.push(crosses(cross(x + side / 2, baseline - side / 2, em), muted));
    nodes.push(pen.write(x + before, baseline, label, { fill: muted }));
    x += width + 1.2 * em;
  }
  return { height: items.length === 0 ? 0 : top + line + 0.5 * em, nodes };
}
export const bar = ({ x, y, width, height }: Box, fill: string): SvgNode =>
  element('rect', { x: round(x), y: round(y), width: round(width), height: round(height), fill });
// The outline stays inside the box. Too thin to be hollow: filled.
export function hollowBar(box: Box, color: string, background: string): SvgNode {
  if (Math.min(box.width, box.height) <= 2 * HOLLOW) return bar(box, color);
  const inner = inset(box);
  return element('rect', { ...bar(inner, background).attributes, stroke: color, 'stroke-width': HOLLOW });
}
export const inset = ({ x, y, width, height }: Box): Box => ({
  x: x + HOLLOW / 2,
  y: y + HOLLOW / 2,
  width: width - HOLLOW,
  height: height - HOLLOW,
});
// Small enough for the usual spacing to leave it empty.
const hatchedBox = ({ x, y, width: s }: Box, color: string) => {
  const [left, right, top, bottom, h] = [x, x + s, y, y + s, s / 2].map(round) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const d = `M${left},${top}H${right}V${bottom}H${left}ZM${left},${round(top + h)}L${round(left + h)},${top}M${left},${bottom}L${right},${top}M${round(left + h)},${bottom}L${right},${round(top + h)}`;
  return element('path', { d, fill: 'none', stroke: color, 'stroke-width': 0.15 });
};
