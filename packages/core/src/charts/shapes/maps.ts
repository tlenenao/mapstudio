// Small maps drawn like any other chart, from contours that are already projected and simplified.
import { contrastRatio, type SvgNode } from '../../schema/index.ts';
import { classesFor } from '../classes.ts';
import {
  ASCENT,
  bar,
  clean,
  cross,
  crosses,
  element,
  type LegendItem,
  legend,
  MIDDLE,
  max,
  namesOf,
  type Pen,
  round,
  shorten,
} from '../draw.ts';
import { formatPeriodKey } from '../numbers.ts';
import { type Mark, marksOf, NONE, OTHERS, PROTECTED } from '../points.ts';
import type { Box, ChartInput, ChartProblem, Drawn, Family, ZoneShapes } from '../shape.ts';
import { type Reading, readingOf } from './reading.ts';

type Point = readonly [number, number];
type Ring = readonly Point[];

// ---- Contours

// Where a horizontal line is inside the rings, from left to right.
function spans(rings: readonly Ring[], y: number): Point[] {
  const xs: number[] = [];
  for (const ring of rings) {
    let [ax, ay] = ring.at(-1) as Point;
    for (const [bx, by] of ring) {
      if (ay <= y !== by <= y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      [ax, ay] = [bx, by];
    }
  }
  xs.sort((a, b) => a - b);
  return Array.from({ length: xs.length >> 1 }, (_, i) => [xs[2 * i] as number, xs[2 * i + 1] as number]);
}
const widest = (found: readonly Point[]): Point | undefined =>
  found.reduce<Point | undefined>((a, b) => (a && a[1] - a[0] >= b[1] - b[0] ? a : b), undefined);

type Edges = { left: number; right: number; top: number; bottom: number };
function edgesOf(points: Iterable<Point>): Edges {
  const edges = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const [x, y] of points) {
    edges.left = Math.min(edges.left, x);
    edges.right = Math.max(edges.right, x);
    edges.top = Math.min(edges.top, y);
    edges.bottom = Math.max(edges.bottom, y);
  }
  return edges;
}
const middleOf = ({ top, bottom }: Edges) => (top + bottom) / 2;
const corners = ({ left, right, top, bottom }: Edges): Point[] => [
  [left, top],
  [right, bottom],
];
// From the first point, as coordinates far from the origin would lose their digits.
function surface(ring: Ring): number {
  const [ox, oy] = ring[0] as Point;
  return ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length] as Point;
    return sum + ((x - ox) * (ny - oy) - (nx - ox) * (y - oy)) / 2;
  }, 0);
}

type Zone = { code: string; name: string; rings: Ring[]; edges: Edges; area: number; center: Point };
// Far above any projection, and low enough for every product to stay finite.
const FARTHEST = 1e12;
function zoneOf({ code, name, rings }: ZoneShapes['zones'][number]): Zone[] {
  const kept = rings
    .filter((ring) => ring.every((point) => point.every((n) => Math.abs(n) < FARTHEST)))
    // Down, as on a page. The last point is the first one again.
    .map((ring) => ring.map(([x, y]): Point => [x, -y]))
    .map((ring) => {
      const [first, last] = [ring[0], ring.at(-1)];
      return first && last && first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
    })
    .filter((ring) => ring.length > 2)
    .map((ring) => ({ ring, area: surface(ring), edges: edgesOf(ring) }))
    .filter(({ area }) => area !== 0)
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
  // A drawing fills by the nonzero rule: a hole needs the direction opposite to what is around it.
  const oriented = kept.map(({ ring, area, edges }, i) => {
    const y = middleOf(edges);
    const [from, to] = widest(spans([ring], y)) ?? [edges.left, edges.right];
    const x = (from + to) / 2;
    const around = kept
      .slice(0, i)
      .filter(
        (other) =>
          x > other.edges.left &&
          x < other.edges.right &&
          y > other.edges.top &&
          y < other.edges.bottom &&
          spans([other.ring], y).some(([a, b]) => a < x && x < b),
      );
    const hole = around.length % 2 === 1;
    return {
      ring: area > 0 === hole ? ring.toReversed() : ring,
      hole,
      area: hole ? -Math.abs(area) : Math.abs(area),
    };
  });
  const [largest] = oriented;
  if (!largest) return [];
  const y = middleOf(edgesOf(largest.ring));
  const inside = oriented.filter((one) => one === largest || one.hole).map(({ ring }) => ring);
  const edges = edgesOf(oriented.flatMap(({ ring }) => ring));
  const [from, to] = widest(spans(inside, y)) ?? [edges.left, edges.right];
  return [
    {
      code,
      name: clean(name, 80) || clean(code, 80) || '—',
      rings: oriented.map(({ ring }) => ring),
      edges,
      area: oriented.reduce((sum, { area }) => sum + area, 0),
      center: [(from + to) / 2, y],
    },
  ];
}
// Contours are never changed in place.
const known = new WeakMap<ZoneShapes, Zone[]>();
function zonesOf({ shapes }: ChartInput): Zone[] {
  if (!shapes) return [];
  const zones = known.get(shapes) ?? shapes.zones.flatMap(zoneOf);
  known.set(shapes, zones);
  return zones;
}

// From the coordinates of the contours to the page: the same scale both ways.
type Place = { scale: number; dx: number; dy: number };
function placeIn({ left, right, top, bottom }: Edges, box: Box): Place {
  const scale = Math.min(box.width / (right - left), box.height / (bottom - top));
  return {
    scale,
    dx: box.x + (box.width - (left + right) * scale) / 2,
    dy: box.y + (box.height - (top + bottom) * scale) / 2,
  };
}
// The larger rings stay, but for the points that could not be told from the one before.
const CLOSE = 0.03;
const LONGEST = 200_000;
function onPage(zone: Zone, { scale, dx, dy }: Place): Zone {
  const at = ([x, y]: Point): Point => [x * scale + dx, y * scale + dy];
  const rings = zone.rings.flatMap((ring, i) => {
    const moved = ring.map(at);
    let last = moved[0] as Point;
    const kept = moved.filter((point, n) => {
      const far = n === 0 || Math.hypot(point[0] - last[0], point[1] - last[1]) >= CLOSE;
      if (far) last = point;
      return far;
    });
    if (kept.length > 2) return [kept];
    // A zone too small to have a shape at this scale is a dot, as it would otherwise be missing.
    const [x, y] = moved[0] as Point;
    const [a, b] = [x + 0.1, y + 0.1];
    return i === 0
      ? [
          [
            [x, y],
            [a, y],
            [a, b],
            [x, b],
          ] as Point[],
        ]
      : [];
  });
  return {
    ...zone,
    rings,
    edges: edgesOf(rings.flat()),
    area: zone.area * scale ** 2,
    center: at(zone.center),
  };
}
const hundredths = (value: number) => Math.round(value * 100) / 100 + 0;
function pathOf(rings: readonly Ring[]): string {
  let d = '';
  for (const ring of rings) {
    let command = 'M';
    for (const [x, y] of ring) {
      d += `${command}${hundredths(x)},${hundredths(y)}`;
      command = 'L';
    }
    d += 'Z';
  }
  if (d.length <= LONGEST) return d;
  // One point in two; what is no longer a surface goes, except the largest ring, which comes first.
  const half = rings.flatMap((ring, i) => {
    const thin = ring.length > 5 ? ring.filter((_, n) => n % 2 === 0) : ring;
    return thin === ring && i > 0 ? [] : [thin];
  });
  return pathOf(half);
}

// ---- Data

type Panel = { title: string; marks: ReadonlyMap<string, Mark> };
const MISSING = 'Non disponible';
const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
const outsideOf = (panel: Panel, zones: readonly Zone[]) => {
  const drawn = new Set(zones.map(({ code }) => code));
  return [...panel.marks.keys()].filter((key) => !drawn.has(key)).length;
};
const isSplit = ({ options, result }: ChartInput) => options.multiples && (result.series?.length ?? 0) > 1;
function panelsOf(input: ChartInput): Panel[] {
  const { result } = input;
  const read = (title: string, points: typeof result.points): Panel => ({
    title,
    marks: new Map(
      // As they are written: two zones that read the same must look the same.
      marksOf({ ...result, points }).map((mark) => [
        mark.key,
        { ...mark, value: mark.value === null ? null : written(mark.value, result.decimals) },
      ]),
    ),
  });
  if (!isSplit(input)) return [read('', result.points)];
  return (result.series ?? []).map(({ key, label, points }) =>
    read(
      clean(result.split?.kind === 'time' ? formatPeriodKey(key) : label, 60) || clean(key, 60) || '—',
      points,
    ),
  );
}
const written = (value: number, decimals: number) =>
  (Math.sign(value) * Math.round(Math.abs(value) * 10 ** decimals)) / 10 ** decimals + 0;
const shownIn = (panels: readonly Panel[], zones: readonly Zone[]): number[] =>
  panels.flatMap(({ marks }) => zones.flatMap(({ code }) => marks.get(code)?.value ?? []));
// A count against the count of a larger territory would say nothing.
const referenceOf = ({ result, reference }: ChartInput): number | null =>
  result.additivity === 'sum' || reference?.total == null ? null : written(reference.total, result.decimals);

// ---- Legend

type Block = { width: number; height: number; nodes: SvgNode[] };
// `edges`: what is written under the limits of the classes, both ends included. `middle`: under a class.
type Colors = { of(value: number): string; fills: string[]; edges: string[]; middle: string[] };
function colorsOf(values: readonly number[], pivot: number | null, pen: Pen, reading: Reading): Colors {
  // Fewer, when nothing else makes their limits fit.
  const most = pen.cutMiddle ? 3 : 5;
  const { sequential, diverging } = pen.theme.palettes;
  // Up to a figure that can be written: no value is between the two.
  const limit = (value: number) => reading.format(Math.ceil(value / reading.unit - 1e-9) * reading.unit);
  if (pivot === null) {
    const { limits, classOf } = classesFor(values, most);
    const fills = [...limits, 0].map(
      (_, i) => sequential[limits.length === 0 ? 2 : Math.round((4 * i) / limits.length)] as string,
    );
    return {
      ...{ of: (value) => fills[classOf(value)] as string, fills },
      edges: ['', ...limits.map(limit), ''],
      middle: limits.length === 0 ? [reading.format(values[0] ?? 0)] : [],
    };
  }
  // The same distance has the same strength on both sides.
  const { limits, classOf } = classesFor(
    values.flatMap((value) => (value === pivot ? [] : Math.abs(value - pivot))),
    most >> 1,
  );
  const sideOf = (value: number) => Math.sign(value - pivot) * (1 + classOf(Math.abs(value - pivot)));
  const fillOf = (side: number) =>
    diverging[
      3 + (limits.length === 0 ? 2 * side : ([0, 1, 3][Math.abs(side)] as number) * Math.sign(side))
    ] as string;
  const sides = values.map(sideOf);
  const [low, high] = [-max(sides.map((side) => -side)), max(sides)];
  const used = [-2, -1, 0, 1, 2].filter(
    (side) => side >= low && side <= high && (side !== 0 || sides.includes(0)),
  );
  const far = limits[0] ?? 0;
  const equal = used.includes(0);
  // What is written on the left of a class.
  const before: Record<number, string> = {
    [-1]: limit(pivot - far),
    1: equal ? '' : reading.format(pivot),
    2: limit(pivot + far),
  };
  return {
    of: (value) => fillOf(sideOf(value)),
    fills: used.map(fillOf),
    edges: [
      ...used.map((side, i) => (i > 0 || side === 1 ? (before[side] ?? '') : '')),
      used.at(-1) === -1 ? reading.format(pivot) : '',
    ],
    middle: used.map((side) => (side === 0 ? reading.format(pivot) : '')),
  };
}
function colorKey(pen: Pen, { fills, edges, middle }: Colors, width: number): Block | null {
  const { em, line, theme } = pen;
  const widest = (texts: readonly string[]) => max(texts.map((text) => pen.measure(text)));
  const ends = [edges[0] as string, edges.at(-1) as string];
  // A text at an end starts there, and comes closer to the next one.
  const side = Math.max(2.4 * em, widest([...edges, ...middle]) + 0.6 * em, 1.5 * widest(ends) + 0.6 * em);
  const total = side * fills.length;
  if (total > width) return null;
  const place = (text: string, at: number): SvgNode[] => {
    const half = pen.measure(text) / 2;
    const x = Math.min(Math.max(at, half), total - half);
    const options = { anchor: 'middle', fill: theme.colors.muted } as const;
    return text === '' ? [] : [pen.write(x, 0.9 * em + ASCENT * em, text, options)];
  };
  return {
    width: total,
    height: 0.9 * em + 1.3 * line,
    nodes: [
      ...fills.map((fill, i) => bar({ x: i * side, y: 0, width: side, height: 0.8 * em }, fill)),
      ...edges.flatMap((text, i) => place(text, i * side)),
      ...middle.flatMap((text, i) => place(text, (i + 0.5) * side)),
    ],
  };
}
// Two circles of round values. `room`: the radius for which there must be room, `largest` that of `highest`.
function circleKey(pen: Pen, highest: number, largest: number, room: number, reading: Reading): Block {
  const { em, theme } = pen;
  const rounded = (value: number) => {
    const power = 10 ** Math.floor(Math.log10(value));
    return Number((Math.floor(value / power + 1e-9) * power).toPrecision(1));
  };
  const big = rounded(highest);
  const values = [big, rounded(big / 4)].filter((value) => value >= reading.unit);
  const height = Math.max(2 * room, pen.line);
  let x = 0;
  const nodes = values.flatMap((value) => {
    const r = largest * Math.sqrt(value / highest);
    const cx = x + r;
    x = cx + r + 0.4 * em;
    const label = reading.format(value);
    const text = pen.write(x, height / 2 + MIDDLE * em, label, { fill: theme.colors.muted });
    x += pen.measure(label) + 1.2 * em;
    const attributes = { cx: round(cx), cy: round(height / 2), r: round(r), fill: 'none' as const };
    return [element('circle', { ...attributes, stroke: theme.colors.muted, 'stroke-width': 0.2 }), text];
  });
  return { width: x - 1.2 * em, height: height + 0.4 * em, nodes };
}
function stack(blocks: readonly Block[]): Block {
  let top = 0;
  const nodes = blocks.map(({ height, nodes }) => {
    const group = moved(0, top, nodes);
    top += height;
    return group;
  });
  return { width: max(blocks.map(({ width }) => width)), height: top, nodes };
}
const moved = (x: number, y: number, nodes: SvgNode[]) =>
  element('g', { transform: `translate(${round(x)} ${round(y)})` }, nodes);
function itemsOf(input: ChartInput, panels: readonly Panel[], zones: readonly Zone[], reading: Reading) {
  const { result } = input;
  const found = panels.flatMap(({ marks }) => zones.map(({ code }) => marks.get(code)));
  const values = shownIn(panels, zones);
  const reference = referenceOf(input);
  const outside = outsideOf(panels[0] as Panel, zones);
  const items: LegendItem[] = [];
  if (reading.unitName) items.push({ mark: 'none', label: `Unité : ${reading.unitName}` });
  if (reference !== null) items.push({ mark: 'none', label: `Référence : ${reading.format(reference)}` });
  if (result.additivity === 'sum') {
    if (values.some((value) => value < 0))
      items.push({ mark: 'solid', label: 'Valeur positive' }, { mark: 'hollow', label: 'Valeur négative' });
    if (values.includes(0)) items.push({ mark: 'none', label: 'Sans cercle : 0' });
  }
  if (found.some((mark) => mark?.masked)) items.push({ mark: 'hatch', label: PROTECTED });
  // The smallest groups are inside "Autres": their zones have data, that are not known one by one.
  if (found.some((mark) => !mark?.masked && mark?.value == null)) {
    const among = panels.some(({ marks }) => marks.has(OTHERS));
    items.push({ mark: 'cross', label: among ? `${MISSING} ou dans « Autres »` : MISSING });
  }
  if (outside > 0) items.push({ mark: 'none', label: outsideText(outside) });
  return items;
}
const outsideText = (n: number) => count(n, 'valeur hors de la carte', 'valeurs hors de la carte');

// ---- Page

type Grid = { scale: number; width: number; height: number; cells: Box[]; titles: string[] };
// Maps of one size, as large as possible, and no more room than they take.
function gridOf(
  pen: Pen,
  titles: readonly string[],
  edges: Edges,
  width: number,
  height: number,
): Grid | null {
  const [gap, head] = [1.2 * pen.em, titles[0] === '' ? 0 : 1.2 * pen.line];
  const [across, down] = [edges.right - edges.left, edges.bottom - edges.top];
  let best: Grid | null = null;
  for (let columns = 1; columns <= titles.length; columns++) {
    const rows = Math.ceil(titles.length / columns);
    const room = (width - (columns - 1) * gap) / columns;
    const scale = Math.min(room / across, ((height - (rows - 1) * gap) / rows - head) / down);
    if (scale <= (best?.scale ?? 0)) continue;
    // The room of a title is that of its map, or more when the maps are narrow.
    const names = namesOf(titles, room, 1, pen);
    if (!names) continue;
    const written = names.map(([name = '']) => name);
    const cell = {
      width: Math.max(across * scale, ...written.map((name) => pen.measure(name))),
      height: down * scale,
    };
    best = {
      ...{ scale, titles: written },
      width: columns * cell.width + (columns - 1) * gap,
      height: rows * (head + cell.height) + (rows - 1) * gap,
      cells: titles.map((_, i) => ({
        x: (i % columns) * (cell.width + gap),
        y: Math.floor(i / columns) * (head + cell.height + gap) + head,
        ...cell,
      })),
    };
  }
  return best;
}
type Layout = {
  grid: Grid;
  x: number;
  y: number;
  key: { x: number; y: number; width: number };
  mention: { x: number; y: number };
};
const MENTION = 'Carte schématique';
// The legend under the maps or on their right, whichever leaves them larger.
function layoutOf(pen: Pen, titles: readonly string[], edges: Edges, keyIn: (width: number) => Block | null) {
  const { width, height, em, line } = pen;
  const foot = 1.2 * line;
  if (pen.measure(MENTION) > width) return null;
  const candidates: Layout[] = [];
  const under = keyIn(width);
  if (under) {
    const space = under.height > 0 ? 0.8 * em : 0;
    const grid = gridOf(pen, titles, edges, width, height - foot - under.height - space);
    if (grid) {
      const y = (height - foot - under.height - space - grid.height) / 2;
      const top = y + grid.height + space;
      const mention = { x: 0, y: top + under.height };
      candidates.push({ grid, x: (width - grid.width) / 2, y, key: { x: 0, y: top, width }, mention });
    }
  }
  // As narrow as its longest line.
  const narrow = (keyIn(0.4 * width)?.width ?? 0) + 0.01;
  const beside = keyIn(narrow);
  if (beside && beside.height > 0 && beside.height <= height) {
    const space = beside.width + 1.5 * em;
    const grid = gridOf(pen, titles, edges, width - space, height - foot);
    if (grid) {
      const [x, y] = [(width - space - grid.width) / 2, (height - foot - grid.height) / 2];
      const key = { x: x + grid.width + 1.5 * em, y: (height - beside.height) / 2, width: narrow };
      // Under the maps, unless they are too narrow for it.
      const mention = { x: Math.min(x, width - pen.measure(MENTION)), y: y + grid.height };
      const apart = key.x >= mention.x + pen.measure(MENTION) || key.y + beside.height <= mention.y;
      if (apart) candidates.push({ grid, x, y, key, mention });
    }
  }
  const [best] = candidates.sort((a, b) => b.grid.scale - a.grid.scale);
  const largest = (scale: number) => scale * Math.max(edges.right - edges.left, edges.bottom - edges.top);
  if (!best || largest(best.grid.scale) < (titles.length > 1 ? 3 : 5) * em) return null;
  // Smaller texts rather than a map lost under its legend.
  const whole = gridOf(pen, titles, edges, width, height);
  return pen.cutMiddle || best.grid.scale >= 0.5 * (whole?.scale ?? 0) ? best : null;
}

const INSET = 0.4;
const inside = ({ x, y, width, height }: Box, by: number): Box => ({
  ...{ x: x + by, y: y + by },
  ...{ width: Math.max(0.1, width - 2 * by), height: Math.max(0.1, height - 2 * by) },
});
const touches = (a: Edges, b: Edges) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const outlined = (zone: Zone, stroke: string, width: number) =>
  element('path', {
    d: pathOf(zone.rings),
    fill: 'none',
    stroke,
    'stroke-width': round(width),
    'stroke-linejoin': 'round',
  });
// The line of the background between two zones, thinner among small ones, which it would hide.
const separation = (pen: Pen, zones: readonly Zone[]) => {
  const side = Math.sqrt(zones.reduce((sum, { area }) => sum + area, 0) / zones.length);
  return round(Math.max(0.05, Math.min(pen.theme.strokes.line, 0.03 * side)));
};
const surfaces = (stroke: string, width: number, zones: readonly Zone[], fillOf: (zone: Zone) => string) =>
  zones.length === 0
    ? []
    : [
        element(
          'g',
          { stroke, 'stroke-width': width, 'stroke-linejoin': 'round' },
          zones.map((zone) => element('path', { d: pathOf(zone.rings), fill: fillOf(zone) })),
        ),
      ];

// Slanted lines, as in the other charts, cut at the borders of the zones.
function hatched(zones: readonly Zone[], color: string, wider = 1): SvgNode[] {
  if (zones.length === 0) return [];
  // Once turned by an eighth, each of these lines is horizontal.
  const turned = zones.map(({ rings, center: [x, y] }) => ({
    rings: rings.map((ring) => ring.map(([x, y]): Point => [x - y, x + y])),
    middle: x + y,
  }));
  const ranges = turned.map(({ rings }) => edgesOf(rings.flat()));
  const length = ranges.reduce((sum, { top, bottom }) => sum + bottom - top, 0);
  const spacing = wider * Math.max(1, length / 1500);
  const lineAt = (c: number, found: readonly Point[]) =>
    found
      .map(
        ([from, to]) =>
          `M${[from + c, c - from].map((n) => round(n / 2))}L${[to + c, c - to].map((n) => round(n / 2))}`,
      )
      .join('');
  const d = turned.map(({ rings, middle }, i) => {
    const { top, bottom } = ranges[i] as Edges;
    let lines = '';
    for (let c = (Math.floor(top / spacing) + 1) * spacing; c < bottom; c += spacing) {
      // Shorter pieces do not show, and a very jagged zone has thousands of them.
      lines += lineAt(
        c,
        spans(rings, c).filter(([from, to]) => to - from > 0.4),
      );
    }
    // A small zone between two lines still has one.
    const own = lines ? undefined : widest(spans(rings, middle));
    return own ? lineAt(middle, [own]) : lines;
  });
  const all = d.join('');
  if (all.length > LONGEST) return hatched(zones, color, 2 * wider);
  return [element('path', { d: all, fill: 'none', stroke: color, 'stroke-width': 0.15 })];
}

type Label = { zone: Zone; fill: string | null };
type Disc = { x: number; y: number; r: number };
// Names inside their zones, the largest first; that of the zone put forward is always written, beside it if needed.
// `fill`: what is under the name, null when nothing can be read there.
function namesIn(
  pen: Pen,
  labels: readonly Label[],
  discs: readonly Disc[],
  highlight: string | null,
  box: Box,
) {
  const { em, theme } = pen;
  const { background, text } = theme.colors;
  const taken: Edges[] = discs.map(({ x, y, r }) => ({
    left: x - r,
    right: x + r,
    top: y - r,
    bottom: y + r,
  }));
  const nodes: SvgNode[] = [];
  const add = (name: string, x: number, y: number, fill: string | null, weight: 400 | 700) => {
    const [half, tall] = [pen.measure(name, weight) / 2, 0.6 * em];
    taken.push({ left: x - half, right: x + half, top: y - tall, bottom: y + tall });
    if (fill === null)
      nodes.push(
        bar(
          { x: x - half - 0.2 * em, y: y - tall, width: 2 * half + 0.4 * em, height: 2 * tall },
          background,
        ),
      );
    const light = fill !== null && contrastRatio(background, fill) > contrastRatio(text, fill);
    nodes.push(
      pen.write(x, y + MIDDLE * em, name, {
        ...{
          anchor: 'middle',
          ...(weight === 700 ? { weight } : {}),
          ...(light ? { fill: background } : {}),
        },
      }),
    );
  };
  const forward = ({ zone }: Label) => Number(zone.code === highlight);
  const sorted = labels.toSorted((a, b) => forward(b) - forward(a) || b.zone.area - a.zone.area);
  for (const label of sorted) {
    const { zone, fill } = label;
    const { edges, rings } = zone;
    const weight = forward(label) ? 700 : 400;
    const half = pen.measure(zone.name, weight) / 2;
    const [w, h] = [half + 0.3 * em, 0.6 * em];
    const middle = zone.center[1];
    const fits = edges.right - edges.left > 2 * w && edges.bottom - edges.top > 2 * h;
    let found: Point | undefined;
    // From the middle of the zone, a little higher or lower each time.
    for (let i = 0; fits && !found && i < 33; i++) {
      const y = middle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.2 * em;
      // Where the zone is as wide as the name on the whole height of it.
      const room = [y, y - 0.5 * em, y + 0.5 * em].reduce<Point | undefined>(
        ([from, to] = [0, 0], line) =>
          widest(spans(rings, line).map(([a, b]) => [Math.max(a, from), Math.min(b, to)])),
        [edges.left, edges.right],
      );
      if (!room || room[1] - room[0] < 2 * w) continue;
      const x = (room[0] + room[1]) / 2;
      const area = { left: x - w, right: x + w, top: y - h, bottom: y + h };
      if (!taken.some((one) => touches(one, area))) found = [x, y];
    }
    if (found) add(zone.name, ...found, fill, weight);
    else if (weight === 700) {
      const name = shorten(zone.name, box.width - em, (one) => pen.measure(one, 700));
      const w = pen.measure(name, 700) / 2 + 0.3 * em;
      const keep = (x: number) => Math.min(Math.max(x, box.x + w), box.x + box.width - w);
      const places: Point[] = [edges.top - 0.8 * em, edges.bottom + 0.8 * em].map((y) => [
        keep(zone.center[0]),
        y,
      ]);
      const sides: Point[] = [edges.right + w, edges.left - w].map((x) => [keep(x), middle]);
      const hidden = ([x, y]: Point) => {
        const area = { left: x - w, right: x + w, top: y - 0.6 * em, bottom: y + 0.6 * em };
        const out = area.top < box.y || area.bottom > box.y + box.height;
        return (
          (out ? 1000 : 0) +
          taken.filter((one) => touches(one, area)).length +
          (touches(edges, area) ? 0.5 : 0)
        );
      };
      const [best] = [...places, ...sides].sort((a, b) => hidden(a) - hidden(b));
      const y = Math.min(Math.max((best as Point)[1], box.y + 0.6 * em), box.y + box.height - 0.6 * em);
      if (name) add(name, (best as Point)[0], y, null, 700);
    }
  }
  return nodes;
}

function drawMaps(input: ChartInput) {
  const { result, options } = input;
  const zones = zonesOf(input);
  const panels = panelsOf(input);
  const reading = readingOf(result);
  const values = shownIn(panels, zones);
  const flat = result.additivity !== 'sum';
  const reference = referenceOf(input);
  const pivot = reference ?? (values.some((value) => value < 0) ? 0 : null);
  const items = itemsOf(input, panels, zones, reading);
  const edges = edgesOf(zones.flatMap(({ edges }) => corners(edges)));
  const land = zones.reduce((sum, { area }) => sum + area, 0);
  const highest = max(values.map(Math.abs));
  // Together, the circles of a map cover a fifth of it at most.
  const sums = panels.map((panel) =>
    max([shownIn([panel], zones).reduce((sum, v) => sum + Math.abs(v) / highest, 0), 1]),
  );
  const radiusAt = (scale: number) =>
    Math.min(
      Math.sqrt((0.2 * land) / (Math.PI * max(sums))) * scale,
      0.11 * Math.min(edges.right - edges.left, edges.bottom - edges.top) * scale,
    );
  return (pen: Pen): Drawn | null => {
    const { em, theme } = pen;
    const { background, muted, line, accent } = theme.colors;
    const [none, some] = theme.neutrals as [string, string];
    const titles = panels.map(({ title }) => title);
    const whole = gridOf(pen, titles, edges, pen.width, pen.height);
    if (!whole) return null;
    const colors = flat ? colorsOf(values, pivot, pen, reading) : null;
    const room = radiusAt(whole.scale);
    const keyIn =
      (radius: number) =>
      (width: number): Block | null => {
        const notes = legend({ ...pen, width }, items);
        if (!notes) return null;
        const first = colors
          ? colorKey(pen, colors, width)
          : highest > 0
            ? circleKey(pen, highest, radius, room, reading)
            : null;
        if ((colors && !first) || (first && first.width > width)) return null;
        const natural = Math.min(
          width,
          max(items.map(({ mark, label }) => pen.measure(label) + (mark === 'none' ? 0 : 1.1 * em))),
        );
        return stack([
          ...(first ? [first] : []),
          { width: natural, height: notes.height, nodes: notes.nodes },
        ]);
      };
    const layout = layoutOf(pen, titles, edges, keyIn(room));
    if (!layout) return null;
    const { grid } = layout;
    const boxes = grid.cells.map((cell) => ({ ...cell, x: cell.x + layout.x, y: cell.y + layout.y }));

    const valueIn = (panel: Panel, zone: Zone) => panel.marks.get(zone.code)?.value ?? null;
    const placeAt = (by: number) => boxes.map((box) => placeIn(edges, inside(box, by)));
    let radius = colors ? 0 : radiusAt(grid.scale);
    const radiusOf = (value: number | null) =>
      value === null || highest === 0 ? 0 : radius * Math.sqrt(Math.abs(value) / highest);
    let maps = placeAt(INSET).map((place) => zones.map((zone) => onPage(zone, place)));
    if (radius > 0) {
      // Room for the circles that go over the edge of the map.
      const beyond = (check: (distance: number, r: number) => number) =>
        maps.flatMap((drawn, p) =>
          drawn.map((zone) => {
            const box = boxes[p] as Box;
            const [x, y] = zone.center;
            const distance = Math.min(x - box.x, y - box.y, box.x + box.width - x, box.y + box.height - y);
            return check(distance - 0.1, radiusOf(valueIn(panels[p] as Panel, zone)));
          }),
        );
      const over = max(beyond((distance, r) => r - distance));
      if (over > 0) maps = placeAt(INSET + over).map((place) => zones.map((zone) => onPage(zone, place)));
      radius *= Math.min(1, ...beyond((distance, r) => (r > 0 ? Math.max(0, distance) / r : 1)));
    }

    const anchors = new Map<string, { x: number; y: number }>();
    const nodes = maps.flatMap((drawn, p): SvgNode[] => {
      const [panel, box] = [panels[p] as Panel, boxes[p] as Box];
      const isMasked = ({ code }: Zone) => panel.marks.get(code)?.masked === true;
      const known = drawn.filter((zone) => valueIn(panel, zone) !== null);
      const masked = drawn.filter(isMasked);
      const missing = drawn.filter((zone) => valueIn(panel, zone) === null && !isMasked(zone));
      const fillOf = (zone: Zone) => (colors ? colors.of(valueIn(panel, zone) as number) : some);
      const border = separation(pen, drawn);
      const accented = Math.min(theme.strokes.accent, 0.15 * em);
      const discs = known
        .map((zone) => ({ x: zone.center[0], y: zone.center[1], value: valueIn(panel, zone) as number }))
        .map((disc) => ({ ...disc, r: radiusOf(disc.value) }))
        .filter(({ r }) => r > 0)
        .sort((a, b) => b.r - a.r);
      const crossed = missing.map(({ center: [x, y], edges }) => {
        const size = Math.min(em, 2 * (edges.right - edges.left), 2 * (edges.bottom - edges.top));
        return { x, y, r: 0.2 * size };
      });
      const forward = drawn.find(({ code }) => code === options.highlight);
      const labels = [
        ...known.map((zone) => ({ zone, fill: fillOf(zone) })),
        ...missing.map((zone) => ({ zone, fill: none })),
        ...masked.map((zone) => ({ zone, fill: null })),
      ];
      if (panels.length === 1)
        for (const { code, center } of drawn) anchors.set(code, { x: center[0], y: center[1] });
      const title = grid.titles[p] as string;
      return [
        ...(title ? [pen.write(box.x, box.y - 0.5 * em, title)] : []),
        ...surfaces(background, border, known, fillOf),
        // Pale: only their outline stands out.
        ...surfaces(line, border, [...missing, ...masked], () => none),
        ...hatched(masked, muted),
        ...(crossed.length > 0
          ? [crosses(crossed.map(({ x, y, r }) => cross(x, y, 5 * r)).join(''), muted)]
          : []),
        // Between two lines of the background, to stand out from a dark colour.
        ...(forward
          ? [outlined(forward, background, 3 * accented), outlined(forward, accent, accented)]
          : []),
        ...(discs.length > 0
          ? [
              element(
                'g',
                { 'stroke-width': 0.2 },
                discs.map((disc) => circle(disc, theme.series[0] as string, background)),
              ),
            ]
          : []),
        // Small maps side by side are compared, not read one by one.
        ...(panels.length > 1 ? [] : namesIn(pen, labels, [...discs, ...crossed], options.highlight, box)),
      ];
    });
    const key = keyIn(radius)(layout.key.width) as Block;
    return {
      nodes: [
        ...nodes,
        ...(key.height > 0 ? [moved(layout.key.x, layout.key.y, key.nodes)] : []),
        mention(pen, layout.mention),
      ],
      ...(panels.length === 1 ? { plot: boxes[0] as Box, anchors } : {}),
    };
  };
}
const circle = ({ x, y, r, value }: Disc & { value: number }, color: string, background: string) =>
  element('circle', {
    ...{ cx: round(x), cy: round(y), r: round(r) },
    ...(value < 0 ? { fill: background, stroke: color } : { fill: color, stroke: background }),
  });
const mention = (pen: Pen, { x, y }: { x: number; y: number }) =>
  pen.write(x, y + ASCENT * pen.em + 0.2 * pen.line, MENTION, { fill: pen.theme.colors.muted });

function describeMaps(input: ChartInput): string {
  const { result, options } = input;
  const [zones, panels] = [zonesOf(input), panelsOf(input)];
  const { format, unitName } = readingOf(result);
  const write = (value: number) => format(value) + (unitName && `\u00a0${unitName}`);
  const first = panels[0] as Panel;
  const marks = panels.flatMap((panel) =>
    zones.map((zone) => ({ panel, zone, mark: panel.marks.get(zone.code) })),
  );
  const shown = marks.flatMap(({ panel, zone, mark }) =>
    mark?.value == null ? [] : [{ value: mark.value, name: zone.name + (panel.title && `, ${panel.title}`) }],
  );
  const masked = panels.flatMap((panel) => [...panel.marks.values()]).filter((mark) => mark.masked).length;
  const missing = marks.filter(({ mark }) => !mark?.masked && mark?.value == null).length;
  const outside = outsideOf(first, zones);
  // The highest of all may be a protected value, or be outside of the map.
  const among = masked + outside > 0 ? ' affiché' : '';
  const extreme = (word: string, sign: 1 | -1) => {
    const value = sign * shown.reduce((best, one) => Math.max(best, sign * one.value), -Infinity) + 0;
    const [one, ...others] = shown.filter((other) => other.value === value);
    return `${word}${among} : ${one?.name}, ${write(value)}${others.length > 0 ? ' (à égalité)' : ''}.`;
  };
  const reference = referenceOf(input);
  const above = shown.filter(({ value }) => value > (reference ?? 0)).length;
  const below = shown.filter(({ value }) => value < (reference ?? 0)).length;
  const forward = zones.find(({ code }) => code === options.highlight);
  const own = forward && panels.length === 1 ? first.marks.get(forward.code) : undefined;
  const none = panels.length === 1 ? first.marks.get(NONE)?.value : null;
  const sentences = [
    panels.length > 1 && `${panels.length} cartes : ${panels.map(({ title }) => title).join(' ; ')}.`,
    `${count(shown.length, 'valeur', 'valeurs')}.`,
    extreme('Maximum', 1),
    extreme('Minimum', -1),
    own &&
      `${forward?.name} : ${own.masked ? PROTECTED.toLowerCase() : own.value === null ? MISSING.toLowerCase() : write(own.value)}.`,
    reference !== null && `Référence : ${write(reference)} ; ${above} au-dessus, ${below} en dessous.`,
    none != null && `Non renseigné : ${write(none)}.`,
    masked > 0 && `${count(masked, 'valeur protégée', 'valeurs protégées')}.`,
    missing > 0 && `${count(missing, 'zone non disponible', 'zones non disponibles')}.`,
    outside > 0 && `${outsideText(outside)}.`,
    // One protected value would be the total minus the others.
    masked === 0 &&
      result.total !== null &&
      `${result.additivity === 'sum' ? 'Total' : 'Ensemble'} : ${write(result.total)}.`,
  ];
  return sentences.filter(Boolean).join(' ');
}

// ---- Where the entity is

// The one put forward, or the only one of the data.
function entityOf(input: ChartInput): Zone | undefined {
  const { result, options } = input;
  const code = options.highlight ?? (result.points.length === 1 ? result.points[0]?.key : null);
  return zonesOf(input).find((zone) => zone.code === code);
}
const drawLocator = (input: ChartInput) => {
  const zones = zonesOf(input);
  const edges = edgesOf(zones.flatMap(({ edges }) => corners(edges)));
  const entity = entityOf(input) as Zone;
  return (pen: Pen): Drawn | null => {
    const layout = layoutOf(pen, [''], edges, () => ({ width: 0, height: 0, nodes: [] }));
    if (!layout) return null;
    const { accent, background } = pen.theme.colors;
    const box = { ...(layout.grid.cells[0] as Box), x: layout.x, y: layout.y };
    const place = placeIn(edges, inside(box, INSET));
    const drawn = zones.map((zone) => onPage(zone, place));
    const forward = drawn.find(({ code }) => code === entity.code) as Zone;
    const fillOf = ({ code }: Zone) => (code === entity.code ? accent : (pen.theme.neutrals[1] as string));
    // The name may go beyond the map, up to the edges of the frame.
    const frame = { x: 0, y: 0, width: pen.width, height: layout.mention.y };
    return {
      nodes: [
        ...surfaces(background, separation(pen, drawn), drawn, fillOf),
        ...namesIn(pen, [{ zone: forward, fill: accent }], [], entity.code, frame),
        mention(pen, layout.mention),
      ],
      ...{ plot: box, anchors: new Map([[entity.code, { x: forward.center[0], y: forward.center[1] }]]) },
    };
  };
};

// Of all the maps of a chart: more would take a large part of what a document can hold.
const MOST = 3000;
const contourProblems = (input: ChartInput, maps: number): ChartProblem[] => {
  const zones = zonesOf(input);
  if (zones.length === 0) return ['needs-zones'];
  return zones.length * maps > MOST ? ['too-many-points'] : [];
};
export const MAPS: Family = {
  'schematic-map': {
    ...{ name: 'Carte schématique', question: 'where' },
    problems: (input) => {
      const problems = contourProblems(input, isSplit(input) ? (input.result.series ?? []).length : 1);
      if (problems.length > 0) return problems;
      return shownIn(panelsOf(input), zonesOf(input)).length === 0 ? ['needs-zones'] : [];
    },
    score: ({ result }) => (result.additivity === 'sum' ? 0.8 : 1),
    draw: drawMaps,
    describe: describeMaps,
  },
  'locator-map': {
    ...{ name: 'Carte de localisation', question: 'where' },
    problems: (input) => {
      const problems = contourProblems(input, 1);
      return problems.length > 0 || entityOf(input) ? problems : ['needs-entity'];
    },
    score: () => 0.3,
    draw: drawLocator,
    describe: (input) => `${entityOf(input)?.name}, parmi ${count(zonesOf(input).length, 'zone', 'zones')}.`,
  },
};
