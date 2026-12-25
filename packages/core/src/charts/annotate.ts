import { type ChartKind, type ChartOptions, DEFAULT_THEME, type SvgNode } from '../schema/index.ts';
import { readable } from '../theme/colors.ts';
import { ASCENT, clean, type DrawContext, element, fitChart, type Pen, round, wrap } from './draw.ts';
import { formatNumber, formatPeriodKey } from './numbers.ts';
import { type Mark, marksOf, NONE, OTHERS, PROTECTED } from './points.ts';
import { chartRefusal, formOf, isTooLarge } from './registry.ts';
import type { Box, ChartInput, Drawn } from './shape.ts';
import { readingOf } from './shapes/reading.ts';

// The three are loaded together.
export { highlighted } from './highlight.ts';
export { describePanels, multiples } from './shapes/multiples.ts';

// Where only the data can hide an annotation, not the lack of room.
const LARGE: DrawContext = {
  ...{ size: { width: 180, height: 120 }, theme: DEFAULT_THEME, body: 10 },
  measureText: (text, { size }) => text.length * size * 0.18,
};

type Annotation = ChartOptions['annotations'][number];
// `room`: it would be shown in a larger frame. Otherwise, these data or this form have no place for it.
export type Hidden = { annotation: Annotation; room: boolean };
type Point = { x: number; y: number };
type Segment = [Point, Point];

// Not the events of a timeline, which draws them itself.
const annotationsOf = (kind: ChartKind, { options }: ChartInput): Annotation[] =>
  options.annotations.filter((annotation) => kind !== 'timeline' || annotation.kind !== 'event');

// They show more than one value for each group, or one that may be left out because of another indicator.
const WITHOUT_MEAN: readonly ChartKind[] = ['scatter', 'bubble', 'box-plot'];
/**
 * The mean of the groups drawn. Null when a single one is masked, as the mean would help to find it, and when the
 * form does not draw these values.
 */
function meanOf(kind: ChartKind, { result }: ChartInput, { anchors, valueAt, along }: Drawn): number | null {
  // Slopes between two series draw these, not their sums.
  if (WITHOUT_MEAN.includes(kind) || (kind === 'slope' && result.series)) return null;
  const marks = marksOf(result);
  if (!anchors || !valueAt || !along || marks.filter(({ masked }) => masked).length === 1) return null;
  const values: number[] = [];
  for (const { key, value } of marks) {
    const at = anchors.get(key)?.[along];
    // Several groups in one, and those without a name, are not one more group.
    if (value === null || at === undefined || key === NONE || key === OTHERS) continue;
    if (Math.abs(valueAt(value) - at) > 0.02) return null;
    values.push(value);
  }
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value / values.length, 0);
}
// Each group counts for one, whatever its size: this is always said, and which groups drawn are left out.
function meanName(label: string, { result }: ChartInput, isShort: boolean): string {
  const left = marksOf(result).filter(({ key }) => key === NONE || key === OTHERS);
  const names = left.map((mark) => `«\u00a0${clean(mark.label, 60)}\u00a0»`).join(' et ');
  const how = `simple${isShort ? '' : ', non pondérée, des valeurs affichées'}${names && `, hors ${names}`}`;
  return label ? `${label} (moyenne ${how})` : `Moyenne ${how}`;
}
// With the decimals that it needs, up to `most`: the figure must be where the line is.
function exactly(value: number, { decimals, unit }: ChartInput['result'], most: number): string {
  let used = decimals;
  while (used < most && Math.abs(Number(value.toFixed(used)) - value) > 1e-9 * Math.abs(value)) used++;
  return formatNumber(value, { decimals: used, unit: clean(unit, 60) === '%' ? '%' : '' });
}
// Empty: nothing to call it.
function wordsOf(annotation: Annotation, input: ChartInput, mean: number | null, isShort = false): string {
  const label = clean(annotation.label, 120);
  const { result } = input;
  const typed = (value: number) => exactly(value, result, 10);
  if (annotation.kind === 'line') {
    if (annotation.at !== 'mean') return `${label && `${label}\u00a0: `}${typed(annotation.at)}`;
    return mean === null
      ? ''
      : `${meanName(label, input, isShort)}\u00a0: ${exactly(mean, result, result.decimals + 1)}`;
  }
  if (annotation.kind !== 'band') return label;
  const { at } = annotation;
  if (at !== 'previous') return label || `De ${typed(at.from)} à ${typed(at.to)}`;
  const name = label || readingOf(result).compared;
  return result.points.some(({ previousMasked }) => previousMasked) ? `${name} (${PROTECTED})` : name;
}

/** Draws a form with its annotations, if it has any: they ask for some room, then for less when the form does not fit. */
export function annotate(
  kind: ChartKind,
  draw: (pen: Pen) => Drawn | null,
  input: ChartInput,
): ((pen: Pen) => (Drawn & { hidden: Hidden[]; mean: number | null }) | null) | null {
  const annotations = annotationsOf(kind, input);
  if (annotations.length === 0) return null;
  const marks = marksOf(input.result);
  return (pen) => {
    const plain = draw(pen);
    if (!plain) return null;
    const mean = meanOf(kind, input, plain);
    let best: ReturnType<typeof place> | null = null;
    // The shorter name of a mean, when something has no room.
    for (const isShort of mean === null ? [false] : [false, true]) {
      const named = annotations.map((annotation) => ({
        annotation,
        text: wordsOf(annotation, input, mean, isShort),
      }));
      const upright = plain.along === 'y';
      const are = (...kinds: Annotation['kind'][]) =>
        named.filter(({ annotation: { kind }, text }) => text !== '' && kinds.includes(kind));
      // On the right of the plot, and above it: the names of the lines across it, and those of the rest.
      const [beside, over] = [are('line', 'band'), are('event', 'callout')];
      const [right, above] = upright ? [beside, over] : [are('callout'), beside];
      const widths = right.map(({ text }) => widthOf(pen, text));
      const side = right.length > 0 ? Math.max(...widths) + (upright ? 0.8 : 1.7) * pen.em : 0;
      const head = above.length > 0 ? 2.4 * pen.line : 0;
      for (const [margin, top] of [
        [side, head],
        [0, head],
        [side, 0],
        [0, 0],
        // The names of close lines, on three lines each.
        [0, upright ? 0 : 1.5 * head],
      ] as const) {
        const drawn = margin + top > 0 ? draw({ ...pen, width: pen.width - margin, head: top }) : plain;
        // Narrower, the bars may have turned.
        if (!drawn || drawn.along !== plain.along) continue;
        const placed = place(drawn, named, marks, mean, input, { ...pen, head: top });
        if (!best || placed.hidden.length < best.hidden.length) best = placed;
        if (best.hidden.length === 0) return { ...best, mean };
      }
    }
    return best && { ...best, mean };
  };
}
// Of a name on the right, on three lines at most.
function widthOf(pen: Pen, text: string): number {
  const longest = Math.max(...text.split(' ').map((word) => pen.measure(word)));
  const whole = pen.measure(text);
  for (const width of [0.12, 0.17, 0.22, 0.28].map((share) => share * pen.width)) {
    if (whole <= width) return whole;
    if (longest > width) continue;
    const lines = wrap(text, width, 3, pen.measure);
    if (lines.join(' ') === text) return Math.max(...lines.map((line) => pen.measure(line)));
  }
  return 0;
}

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
// The part of a segment that is in a box, from 0 to 1 along it. Null: none.
function inside([a, b]: Segment, box: Box): [number, number] | null {
  let [from, to] = [0, 1];
  for (const [start, end, low, high] of [
    [a.x, b.x, box.x, box.x + box.width],
    [a.y, b.y, box.y, box.y + box.height],
  ] as const) {
    if (start === end) {
      if (start <= low || start >= high) return null;
      continue;
    }
    const [one, other] = [(low - start) / (end - start), (high - start) / (end - start)];
    from = Math.max(from, Math.min(one, other));
    to = Math.min(to, Math.max(one, other));
  }
  return from < to ? [from, to] : null;
}

type Obstacles = { texts: Box[]; marks: Box[]; segments: Segment[]; grid: Segment[] };
// What a form has drawn, read again: the names must not cover it.
function obstaclesOf(nodes: readonly SvgNode[], pen: Pen, dx = 0, dy = 0): Obstacles {
  const found: Obstacles = { texts: [], marks: [], segments: [], grid: [] };
  for (const { tag, attributes: a, children } of nodes) {
    const at = (x = 0, y = 0) => ({ x: x + dx, y: y + dy });
    if (tag === 'text') {
      const text = children.join('');
      const em = a['font-size'] ?? pen.em;
      const width = pen.measure(text, a['font-weight'], (pen.size * em) / pen.em);
      const shift = a['text-anchor'] === 'middle' ? width / 2 : a['text-anchor'] === 'end' ? width : 0;
      const { x, y } = at(a.x, a.y);
      found.texts.push({ x: x - shift, y: y - ASCENT * em, width, height: 1.2 * em });
    } else if (tag === 'rect') {
      found.marks.push({ ...at(a.x, a.y), width: a.width ?? 0, height: a.height ?? 0 });
    } else if (tag === 'circle') {
      const r = a.r ?? 0;
      found.marks.push({ ...at((a.cx ?? 0) - r, (a.cy ?? 0) - r), width: 2 * r, height: 2 * r });
    } else if (tag === 'path' || tag === 'line') {
      const segments =
        tag === 'line' ? [[at(a.x1, a.y1), at(a.x2, a.y2)] as Segment] : segmentsOf(a.d ?? '', dx, dy);
      (a.stroke === pen.theme.colors.line ? found.grid : found.segments).push(...segments);
    } else {
      const [, x = 0, y = 0] = /^translate\((\S+) (\S+)\)$/.exec(a.transform ?? '') ?? [];
      const inner = children.filter((child) => typeof child !== 'string');
      const other = obstaclesOf(inner, pen, dx + Number(x), dy + Number(y));
      for (const key of ['texts', 'marks', 'segments', 'grid'] as const)
        (found[key] as unknown[]).push(...other[key]);
    }
  }
  return found;
}
// ponytail: a curve or an arc counts as its chord. The forms with a plot draw straight lines.
function segmentsOf(d: string, dx: number, dy: number): Segment[] {
  const found: Segment[] = [];
  let [x, y] = [0, 0];
  let start: Point = { x, y };
  for (const [, command = '', rest = ''] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = Array.from(rest.matchAll(/-?\d*\.?\d+(?:e[-+]?\d+)?/g), ([number]) => Number(number));
    const upper = command.toUpperCase();
    const relative = command !== upper;
    const count = { M: 2, L: 2, H: 1, V: 1, A: 7, C: 6, S: 4, Q: 4, T: 2 }[upper] ?? 0;
    const go = (toX: number, toY: number, drawn = true) => {
      if (drawn)
        found.push([
          { x: x + dx, y: y + dy },
          { x: toX + dx, y: toY + dy },
        ]);
      [x, y] = [toX, toY];
    };
    if (upper === 'Z') go(start.x, start.y);
    for (let i = 0; count > 0 && i + count <= n.length; i += count) {
      const [last, before] = [n[i + count - 1] as number, n[i + count - 2] ?? 0];
      const [fromX, fromY] = relative ? [x, y] : [0, 0];
      if (upper === 'H') go(fromX + last, y);
      else if (upper === 'V') go(x, fromY + last);
      else go(fromX + before, fromY + last, upper !== 'M' || i > 0);
      if (upper === 'M' && i === 0) start = { x, y };
    }
  }
  return found;
}

type Label = { box: Box; lines: string[]; anchor: 'start' | 'middle' | 'end' };
const DISTANCES = [0.9, 1.6, 2.6, 4, 6, 9];

function place(
  drawn: Drawn,
  named: readonly { annotation: Annotation; text: string }[],
  marks: readonly Mark[],
  mean: number | null,
  { result }: ChartInput,
  pen: Pen,
): Drawn & { hidden: Hidden[] } {
  const { plot, anchors, valueAt, along } = drawn;
  const hidden: Hidden[] = [];
  if (!plot || !anchors || !valueAt || !along)
    return {
      ...drawn,
      hidden: named.map(({ annotation }) => ({ annotation, room: false })),
    };
  const { em, line, theme } = pen;
  const { text: ink, background } = theme.colors;
  const grey = readable(theme.neutrals[3] as string, background, 3);
  const pale = theme.neutrals[1] as string;
  const upright = along === 'y';
  const [right, bottom] = [plot.x + plot.width, plot.y + plot.height];
  const obstacles = obstaclesOf(drawn.nodes, pen);
  const [behind, above]: [SvgNode[], SvgNode[]] = [[], []];
  // Of the bands: cut around the texts, as the lines are.
  const edges: Segment[] = [];
  const values = [...obstacles.texts];
  const lines: { segment: Segment; color: string; width: number }[] = [];
  const labels: SvgNode[] = [];

  // Their edges must not cross a name, nor its background hide a part of them.
  const bands = named.flatMap(({ annotation }): Box[] => {
    if (annotation.kind !== 'band' || annotation.at === 'previous') return [];
    const [a, b] = [valueAt(annotation.at.from), valueAt(annotation.at.to)];
    const [from, size] = [Math.min(a, b), Math.abs(a - b)];
    return [upright ? { ...plot, y: from, height: size } : { ...plot, x: from, width: size }];
  });
  const holds = (band: Box, box: Box) =>
    upright
      ? box.y >= band.y && box.y + box.height <= band.y + band.height
      : box.x >= band.x && box.x + box.width <= band.x + band.width;
  const isFree = (box: Box, soft: boolean) => {
    if (bands.some((band) => overlap(band, box) && (soft || !holds(band, box)))) return false;
    if (box.x < plot.x - 0.01 || box.x + box.width > pen.width + 0.01) return false;
    if (box.y < plot.y - 0.01 || box.y + box.height > bottom + 0.01) return false;
    const crossed = (segment: Segment) => inside(segment, box) !== null;
    if ([...obstacles.texts, ...obstacles.marks].some((other) => overlap(box, other))) return false;
    return !obstacles.segments.some(crossed) && (soft || !obstacles.grid.some(crossed));
  };
  // The name whole, on one line or more, never cut.
  const layouts = (
    text: string,
    rows: number,
    widths = [0.2, 0.35, 0.55, 1].map((share) => share * plot.width),
  ) => {
    const all = widths.flatMap((width) => {
      const wrapped = wrap(text, width, rows, pen.measure);
      return wrapped.join(' ') === text ? [wrapped] : [];
    });
    return all
      .filter((one, i) => all.findIndex(({ length }) => length === one.length) === i)
      .toSorted((a, b) => a.length - b.length)
      .map((wrapped) => ({
        lines: wrapped,
        width: Math.max(...wrapped.map((one) => pen.measure(one))),
        height: wrapped.length * line,
      }));
  };
  // The first place that is free, clear of the grid if possible.
  const write = (candidates: readonly Label[], accept: (label: Label) => boolean = () => true) => {
    for (const soft of [false, true]) {
      const found = candidates.find((label) => isFree(label.box, soft) && accept(label));
      if (!found) continue;
      const { box, anchor } = found;
      if (soft) {
        const fill = { fill: background };
        labels.push(
          element('rect', {
            ...{ x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) },
            ...fill,
          }),
        );
      }
      const x = box.x + { start: 0, middle: box.width / 2, end: box.width }[anchor];
      found.lines.forEach((one, i) => {
        const options = anchor === 'start' ? {} : { anchor };
        labels.push(pen.write(x, box.y + i * line + ASCENT * em, one, options));
      });
      obstacles.texts.push(box);
      return found;
    }
    return null;
  };
  // A line keeps clear of every text, those to come included: it is cut around them at the end.
  const rule = (segment: Segment, color: string, width: number) => {
    lines.push({ segment, color, width });
    obstacles.segments.push(segment);
  };

  // Beside the plot, at that height; otherwise along the line, on either side of it.
  const besidePlot = (text: string, at: number): Label[] =>
    layouts(text, 3, [pen.width - right - 0.6 * em]).flatMap(({ lines, width, height }) => {
      const clamp = (y: number) => Math.min(Math.max(y, plot.y), bottom - height);
      return [0, -0.5, 0.5, -1, 1].map(
        (shift): Label => ({
          ...{ lines, anchor: 'start' },
          box: { x: right + 0.6 * em, y: clamp(at - height / 2 + shift * height), width, height },
        }),
      );
    });
  const alongLine = (text: string, at: number, gap: number): Label[] => [
    ...besidePlot(text, at),
    ...layouts(text, 3).flatMap(({ lines, width, height }) =>
      [1, 0, 0.75, 0.5, 0.25].flatMap((share) =>
        [at - height - gap, at + gap].map(
          (y): Label => ({
            ...{ lines, anchor: 'start' },
            box: { x: plot.x + share * (plot.width - width), y, width, height },
          }),
        ),
      ),
    ),
  ];
  // Beside an upright line, from the top.
  const besideLine = (text: string, at: number): Label[] =>
    layouts(text, 3).flatMap(({ lines, width, height }) =>
      [0, 1, 2, 3, 4, 6, 8].flatMap((row) =>
        (['start', 'end'] as const).map((anchor): Label => {
          const x = anchor === 'start' ? at + 0.4 * em : at - 0.4 * em - width;
          return { lines, anchor, box: { x, y: plot.y + row * line, width, height } };
        }),
      ),
    );
  const nameLine = (text: string, at: number, gap: number) =>
    write(upright ? alongLine(text, at, gap) : besideLine(text, at + gap));

  const within = (at: number) =>
    upright ? at >= plot.y - 0.01 && at <= bottom + 0.01 : at >= plot.x - 0.01 && at <= right + 0.01;
  const acrossPlot = (at: number): Segment =>
    upright
      ? [
          { x: plot.x, y: at },
          { x: right, y: at },
        ]
      : [
          { x: at, y: plot.y },
          { x: at, y: bottom },
        ];

  const drawLine = (annotation: Extract<Annotation, { kind: 'line' }>, text: string): Hidden | null => {
    const value = annotation.at === 'mean' ? mean : annotation.at;
    const at = value === null ? Number.NaN : valueAt(value);
    if (!within(at)) return { annotation, room: false };
    const segment = acrossPlot(at);
    // Above the marks, a name may cross another line, which is then cut around it.
    const top = plot.y + (upright ? 0 : (pen.head ?? 0));
    obstacles.segments.push(upright ? segment : [{ x: at, y: top }, segment[1]]);
    if (!nameLine(text, at, 0.15 * em)) return { annotation, room: true };
    lines.push({ segment, color: ink, width: round(1.4 * theme.strokes.line) });
    return null;
  };
  const drawBand = (annotation: Extract<Annotation, { kind: 'band' }>, text: string): Hidden | null => {
    if (annotation.at === 'previous') return drawPrevious(annotation, text);
    const ends = [annotation.at.from, annotation.at.to].map(valueAt).toSorted((a, b) => a - b);
    const [low, high] = ends as [number, number];
    const [first, last] = upright ? [plot.y, bottom] : [plot.x, right];
    // Not entirely in the plot: it would seem to stop where the plot does.
    if (!(low >= first - 0.01 && high <= last + 0.01)) return { annotation, room: false };
    const middle = (low + high) / 2;
    const placed = nameLine(text, middle, -pen.line / 2) ?? nameLine(text, middle, (high - low) / 2);
    if (!placed) return { annotation, room: true };
    const [start, size] = [round(low), round(Math.max(high - low, 0.2))];
    behind.push(
      element('rect', {
        ...(upright
          ? { x: round(plot.x), y: start, width: round(plot.width), height: size }
          : { x: start, y: round(plot.y), width: size, height: round(plot.height) }),
        fill: pale,
      }),
    );
    for (const at of ends) edges.push(acrossPlot(at));
    return null;
  };
  // A pale surface, under a line in a grey that can be seen.
  const drawPrevious = (annotation: Annotation, text: string): Hidden | null => {
    const points = marks.map(({ key, previous }) => {
      const x = anchors.get(key)?.x;
      const y = previous === null ? Number.NaN : valueAt(previous);
      return x !== undefined && within(y) ? { x, y } : null;
    });
    const known = points.filter((point) => point !== null);
    const lost = marks.some(({ previous }, i) => previous !== null && !points[i]);
    // Added up, they would give a masked total away.
    const hides = result.previousTotalMasked;
    if (!upright || result.grouping.kind !== 'time' || known.length === 0 || lost || hides)
      return { annotation, room: false };
    const base = Math.min(valueAt(0), bottom);
    const runs: Point[][] = [[]];
    for (const point of points) {
      if (point) runs.at(-1)?.push(point);
      else runs.push([]);
    }
    const shown = runs.filter((run) => run.length > 0);
    // The name must not hide the line that it names.
    for (const run of shown)
      for (const [i, point] of run.entries()) obstacles.segments.push([run[i - 1] ?? point, point]);
    const near = besidePlot(text, (known.at(-1) as Point).y);
    const beside = layouts(text, 2).flatMap(({ lines, width, height }) =>
      known.flatMap(({ x, y }) =>
        [y + 0.3 * em, y - height - 0.3 * em].map(
          (top): Label => ({
            ...{ lines, anchor: 'middle' },
            box: { x: Math.min(Math.max(x - width / 2, plot.x), right - width), y: top, width, height },
          }),
        ),
      ),
    );
    if (!write([...near, ...beside])) return { annotation, room: true };
    const path = (run: readonly Point[]) => run.map(({ x, y }) => `${round(x)},${round(y)}`).join('L');
    const surfaces = shown.map((run) => {
      const [first, last] = [run[0] as Point, run.at(-1) as Point];
      return `M${round(first.x)},${round(base)}L${path(run)}L${round(last.x)},${round(base)}Z`;
    });
    behind.push(element('path', { d: surfaces.join(''), fill: pale }));
    // A point without neighbours is a dot.
    const d = shown.map((run) => (run.length === 1 ? `M${path(run)}h0` : `M${path(run)}`)).join('');
    const round_ = { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
    above.push(
      element('path', {
        d,
        fill: 'none',
        stroke: grey,
        'stroke-width': round(1.2 * theme.strokes.line),
        ...round_,
      }),
    );
    return null;
  };
  // Where its period begins: between two marks, which it does not hide.
  const drawEvent = (annotation: Extract<Annotation, { kind: 'event' }>, text: string): Hidden | null => {
    const keys = [...anchors.keys()];
    const index = keys.indexOf(annotation.key);
    if (!upright || result.grouping.kind !== 'time' || index < 0) return { annotation, room: false };
    const xOf = (i: number) => anchors.get(keys[i] ?? '')?.x;
    const own = xOf(index) as number;
    const [before, after] = [xOf(index - 1), xOf(index + 1)];
    const step = before !== undefined ? own - before : after !== undefined ? after - own : plot.width;
    const at = own - step / 2;
    const segment: Segment = [
      { x: at, y: plot.y },
      { x: at, y: bottom },
    ];
    obstacles.segments.push(segment);
    if (!write(besideLine(text, at))) return { annotation, room: true };
    lines.push({ segment, color: ink, width: 0.25 });
    return null;
  };
  // A name and an arrow: above, on the right, below, then on the left.
  const drawCallout = (annotation: Extract<Annotation, { kind: 'callout' }>, text: string): Hidden | null => {
    const point = anchors.get(annotation.key);
    // Without a value, there is no mark to point at.
    if (!point || marks.find(({ key }) => key === annotation.key)?.value == null)
      return { annotation, room: false };
    for (const [ux, uy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ] as const) {
      // Past the value written beside the mark, which stays between the two.
      let from = 0.35 * em;
      const reach: Segment = [point, { x: point.x + ux * 2 * em, y: point.y + uy * 2 * em }];
      for (const box of values) {
        if (!inside(reach, box)) continue;
        const edge = ux > 0 ? box.x + box.width : ux < 0 ? box.x : uy > 0 ? box.y + box.height : box.y;
        from = Math.max(from, Math.abs(edge - (ux === 0 ? point.y : point.x)) + 0.15 * em);
      }
      const tip = { x: point.x + ux * from, y: point.y + uy * from };
      const candidates = layouts(text, 4).flatMap((layout) =>
        DISTANCES.map((distance) => ({ layout, away: distance * em })),
      );
      const ends = new Map<Label, Segment>();
      const boxes = candidates.map(({ layout: { lines, width, height }, away }): Label => {
        const end = { x: tip.x + ux * away, y: tip.y + uy * away };
        const inPlot = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
        const x =
          ux > 0 ? end.x : ux < 0 ? end.x - width : inPlot(end.x - width / 2, plot.x, pen.width - width);
        const y =
          uy > 0 ? end.y : uy < 0 ? end.y - height : inPlot(end.y - height / 2, plot.y, bottom - height);
        const label: Label = {
          ...{ lines, anchor: ux > 0 ? 'start' : ux < 0 ? 'end' : 'middle' },
          box: { x: x + ux * 0.2 * em, y, width, height },
        };
        ends.set(label, [tip, end]);
        return label;
      });
      const isClear = (label: Label) => {
        const leader = ends.get(label) as Segment;
        const [a, b] = leader;
        // Room for the head of the arrow.
        const half = 0.25 * em;
        const lane: Box = {
          x: Math.min(a.x, b.x) - (ux === 0 ? half : 0),
          y: Math.min(a.y, b.y) - (uy === 0 ? half : 0),
          width: Math.abs(a.x - b.x) + (ux === 0 ? 2 * half : 0),
          height: Math.abs(a.y - b.y) + (uy === 0 ? 2 * half : 0),
        };
        return (
          ![...obstacles.texts, ...obstacles.marks].some((box) => overlap(lane, box)) &&
          !obstacles.segments.some((segment) => inside(segment, lane)) &&
          !overlap(lane, { ...label.box, x: label.box.x + ux * 0.01, y: label.box.y + uy * 0.01 })
        );
      };
      const found = write(boxes, isClear);
      if (!found) continue;
      const [start, end] = ends.get(found) as Segment;
      rule([start, end], ink, 0.25);
      const [w, l] = [0.22 * em, 0.45 * em];
      const wing = (side: number) =>
        `${round(start.x + ux * l + side * uy * w)},${round(start.y + uy * l + side * ux * w)}`;
      const d = `M${round(start.x)},${round(start.y)}L${wing(1)}L${wing(-1)}Z`;
      above.push(element('path', { d, fill: ink }));
      return null;
    }
    return { annotation, room: true };
  };

  // The lines first: they cannot move.
  const ranks = { line: 0, band: 1, event: 2, callout: 3 };
  for (const { annotation, text } of named.toSorted(
    (a, b) => ranks[a.annotation.kind] - ranks[b.annotation.kind],
  )) {
    const problem =
      text === ''
        ? { annotation, room: false }
        : annotation.kind === 'line'
          ? drawLine(annotation, text)
          : annotation.kind === 'band'
            ? drawBand(annotation, text)
            : annotation.kind === 'event'
              ? drawEvent(annotation, text)
              : drawCallout(annotation, text);
    if (problem) hidden.push(problem);
  }
  const drawnLines = lines.flatMap(({ segment, color, width }) => {
    const pieces = around(segment, obstacles.texts, 0.15 * em);
    return pieces.map((piece) => drawSegment(piece, color, width));
  });
  const drawnEdges = edges.flatMap((edge) =>
    around(edge, obstacles.texts, 0.15 * em).map((piece) => drawSegment(piece, grey, 0.15)),
  );
  return {
    ...drawn,
    nodes: [...behind, ...drawnEdges, ...drawn.nodes, ...above, ...drawnLines, ...labels],
    hidden,
  };
}
const drawSegment = ([a, b]: Segment, stroke: string, width: number) =>
  element('path', {
    d: `M${round(a.x)},${round(a.y)}L${round(b.x)},${round(b.y)}`,
    ...{ fill: 'none', stroke, 'stroke-width': width },
  });
// The parts of a segment that are clear of the texts.
function around([a, b]: Segment, texts: readonly Box[], margin: number): Segment[] {
  const gaps = texts
    .flatMap(({ x, y, width, height }) => {
      const wider = { x: x - margin, y, width: width + 2 * margin, height };
      return [inside([a, b], wider) ?? []].filter((gap) => gap.length > 0) as [number, number][];
    })
    .toSorted((one, other) => one[0] - other[0]);
  const at = (share: number): Point => ({ x: a.x + share * (b.x - a.x), y: a.y + share * (b.y - a.y) });
  const pieces: Segment[] = [];
  let start = 0;
  for (const [from, to] of [...gaps, [1, 1] as const]) {
    if (from > start + 1e-6) pieces.push([at(start), at(from)]);
    start = Math.max(start, to);
  }
  return pieces;
}

function hiddenIn(
  kind: ChartKind,
  input: ChartInput,
  context: DrawContext,
): { hidden: Hidden[]; mean: number | null } {
  const annotations = annotationsOf(kind, input);
  if (annotations.length === 0 || chartRefusal(kind, input) || isTooLarge(input))
    return { hidden: [], mean: null };
  const draw = formOf(kind, input) as ReturnType<typeof annotate>;
  let last: ReturnType<NonNullable<typeof draw>> = null;
  fitChart(context, (pen) => {
    last = draw?.(pen) ?? null;
    return last;
  });
  // Null: the frame is too small for the whole chart.
  return last ?? { hidden: annotations.map((annotation) => ({ annotation, room: true })), mean: null };
}
/** See the function of the same name in `registry.ts`, which loads this one. */
export function markAt(kind: ChartKind, input: ChartInput, context: DrawContext, { x, y }: Point) {
  const draw = formOf(kind, input);
  let last: Drawn | null = null;
  fitChart(context, (pen) => {
    last = draw(pen);
    return last;
  });
  const { plot, anchors, along, keyAt } = (last as Drawn | null) ?? {};
  if (keyAt) return keyAt({ x, y });
  if (!plot || !anchors) return null;
  // Beside the marks, in their row or their column: a short bar is easier to choose. Not in the legend.
  const isIn = {
    x: x >= plot.x && x <= plot.x + plot.width,
    y: y >= plot.y && y <= plot.y + plot.height,
  };
  if (!(along === 'x' ? isIn.y : along === 'y' ? isIn.x : isIn.x && isIn.y)) return null;
  const away = (one: Point) => Math.hypot(along === 'x' ? 0 : one.x - x, along === 'y' ? 0 : one.y - y);
  const shown = new Set(marksOf(input.result).flatMap(({ key, value }) => (value === null ? [] : [key])));
  const near = [...anchors].filter(([key]) => shown.has(key)).sort(([, a], [, b]) => away(a) - away(b));
  return near[0]?.[0] ?? null;
}
/** See the function of the same name in `registry.ts`, which loads this one. */
export const hiddenAnnotations = (kind: ChartKind, input: ChartInput, context?: DrawContext): Annotation[] =>
  hiddenIn(kind, input, context ?? LARGE)
    .hidden.filter(({ room }) => context !== undefined || !room)
    .map(({ annotation }) => annotation);

/** In words, for the text alternative: also those that are not drawn, which are said to be hidden. */
export function describeAnnotations(
  kind: ChartKind,
  input: ChartInput,
  context: DrawContext = LARGE,
): string {
  const annotations = annotationsOf(kind, input);
  if (annotations.length === 0) return '';
  const found = hiddenIn(kind, input, context);
  const hidden = found.hidden.map(({ annotation }) => annotation);
  const marks = marksOf(input.result);
  const say = (annotation: Annotation) => {
    const label = clean(annotation.label, 120);
    if (annotation.kind === 'line' && annotation.at === 'mean' && found.mean === null)
      return `${meanName(label, input, false)}${WITHOUT_MEAN.includes(kind) ? ' (pas possible sur cette forme)' : ''}`;
    const text = wordsOf(annotation, input, found.mean) || label;
    if (annotation.kind !== 'event' && annotation.kind !== 'callout') return text;
    const own = marks.find(({ key }) => key === annotation.key)?.label ?? formatPeriodKey(annotation.key);
    return `${clean(own, 60)}, ${text}`;
  };
  const list = (all: readonly Annotation[]) => clean(all.map(say).join(' ; '), 700);
  const shown = annotations.filter((annotation) => !hidden.includes(annotation));
  return [
    ...(shown.length > 0 ? [`Repères : ${list(shown)}.`] : []),
    ...(hidden.length > 0 ? [`Repères non affichés : ${list(hidden)}.`] : []),
  ].join(' ');
}
