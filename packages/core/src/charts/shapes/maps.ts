// Small maps drawn like any other chart, from contours that are already projected and simplified.
import { contrastRatio, MAX_SHAPES, type SvgNode } from '../../schema/index.ts';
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

type Zone = {
  code: string;
  name: string;
  rings: Ring[];
  edges: Edges;
  area: number;
  center: Point;
  // On the page, and one of the rings: what shows where a zone is, when its own shape is too small for that.
  dot?: Ring;
};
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
// `partial`: how many zones are drawn without one of their entries.
type Contours = { zones: Zone[]; unreadable: Set<string>; partial: number };
const known = new WeakMap<ZoneShapes, Contours>();
function readContours(shapes: ZoneShapes): Contours {
  const before = known.get(shapes);
  if (before) return before;
  // A zone may come in several entries: it has one value.
  const entries = new Map<string, ZoneShapes['zones'][number][]>();
  for (const zone of shapes.zones) {
    const code = zone.code.trim();
    entries.set(code, [...(entries.get(code) ?? []), { ...zone, code }]);
  }
  const zones: Zone[] = [];
  const unreadable = new Set<string>();
  let partial = 0;
  for (const [code, all] of entries) {
    const [zone] = zoneOf({ ...(all[0] as (typeof all)[number]), rings: all.flatMap(({ rings }) => rings) });
    if (!zone) unreadable.add(code);
    else {
      zones.push(zone);
      if (all.length > 1 && all.some((entry) => zoneOf(entry).length === 0)) partial += 1;
    }
  }
  const contours = { zones, unreadable, partial };
  known.set(shapes, contours);
  return contours;
}
const pointsOf = ({ result }: ChartInput) => [
  ...result.points,
  ...(result.series ?? []).flatMap(({ points }) => points),
];
// The spaces around a code do not count: a zone takes the code as the data write it, exact if it is there.
function contoursOf(input: ChartInput): Contours {
  if (!input.shapes) return { zones: [], unreadable: new Set(), partial: 0 };
  const contours = readContours(input.shapes);
  const keys = new Set(pointsOf(input).map(({ key }) => key));
  const spaced = new Map([...keys].flatMap((key) => (keys.has(key.trim()) ? [] : [[key.trim(), key]])));
  if (spaced.size === 0) return contours;
  const asWritten = (code: string) => spaced.get(code) ?? code;
  return {
    ...contours,
    zones: contours.zones.map((zone) => ({ ...zone, code: asWritten(zone.code) })),
    unreadable: new Set([...contours.unreadable].map(asWritten)),
  };
}
const zonesOf = (input: ChartInput) => contoursOf(input).zones;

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
// The radius of the smallest dot that is seen, for a value as for a zone, and of one that has something to show.
const DOT = 0.45;
const READABLE = 0.95;
// From the edges of the frame to the centre of any zone, at least.
const INSET = 0.6;
function dotAt(x: number, y: number, r: number): Point[] {
  return Array.from({ length: 16 }, (_, i) => {
    const at = (Math.PI * i) / 8;
    return [x + r * Math.cos(at), y + r * Math.sin(at)];
  });
}
// The points that could not be told from the one before are left out.
const CLOSE = 0.03;
// `line`: the width of what is drawn over the borders. `radius`: of its dot, if it needs one.
function onPage(zone: Zone, { scale, dx, dy }: Place, box: Box, line: number, radius: number): Zone {
  const at = ([x, y]: Point): Point => [x * scale + dx, y * scale + dy];
  const rings = zone.rings.flatMap((ring) => {
    const moved = ring.map(at);
    let last = moved[0] as Point;
    const kept = moved.filter((point, n) => {
      const far = n === 0 || Math.hypot(point[0] - last[0], point[1] - last[1]) >= CLOSE;
      if (far) last = point;
      return far;
    });
    return kept.length > 2 ? [kept] : [];
  });
  const [largest] = rings;
  const around = largest?.reduce((sum, [x, y], i) => {
    const [nx, ny] = largest[(i + 1) % largest.length] as Point;
    return sum + Math.hypot(nx - x, ny - y);
  }, 0);
  const visible = largest ? surface(largest) - ((around ?? 0) * line) / 2 : 0;
  let center = at(zone.center);
  let dot: Point[] | undefined;
  if (visible < Math.PI * radius ** 2) {
    const keep = (value: number, from: number, length: number) =>
      Math.min(Math.max(value, from + radius + 0.3), from + length - radius - 0.3);
    center = [keep(center[0], box.x, box.width), keep(center[1], box.y, box.height)];
    dot = dotAt(...center, radius);
    rings.unshift(dot);
  }
  const area = zone.area * scale ** 2;
  return { ...zone, rings, edges: edgesOf(rings.flat()), area, center, ...(dot ? { dot } : {}) };
}
const hundredths = (value: number) => Math.round(value * 100) / 100 + 0;
const LONGEST = 200_000;
// The largest ring comes first. Beyond what a document accepts, the smallest go first, up to a square millimetre,
// then one point in two of the others.
function pathOf(rings: readonly Ring[]): string {
  let kept = [...rings];
  for (;;) {
    const parts = kept.map((ring) => {
      let d = '';
      for (const [x, y] of ring) d += `${d ? 'L' : 'M'}${hundredths(x)},${hundredths(y)}`;
      return `${d}Z`;
    });
    let length = parts.reduce((sum, part) => sum + part.length, 0);
    const smallest = () => Math.abs(surface(kept.at(-1) as Ring));
    while (length > LONGEST && kept.length > 1 && smallest() < 1) {
      length -= (parts.pop() as string).length;
      kept.pop();
    }
    if (length <= LONGEST) return parts.join('');
    const long = kept.some((ring) => ring.length > 5);
    kept = long
      ? kept.map((ring) => (ring.length > 5 ? ring.filter((_, n) => n % 2 === 0) : ring))
      : kept.slice(0, -1);
  }
}

// ---- Data

type Panel = { title: string; marks: ReadonlyMap<string, Mark> };
const MISSING = 'Non disponible';
const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
// What is not on the map, in words.
function absentOf(input: ChartInput, panel: Panel): string[] {
  const { zones, unreadable, partial } = contoursOf(input);
  const drawn = new Set(zones.map(({ code }) => code)).union(unreadable);
  // Nothing that is out of the list is not a figure.
  const isOutside = ({ key, value }: Mark) => !drawn.has(key) && !(key === NONE && value === 0);
  const outside = [...panel.marks.values()].filter(isOutside).length;
  const shared = [...panel.marks.values()].filter(({ key, members }) => members && drawn.has(key)).length;
  return [
    ...(shared > 0 ? [`${count(shared, 'zone regroupée', 'zones regroupées')}, une valeur par groupe`] : []),
    ...(outside > 0 ? [count(outside, 'donnée hors de la carte', 'données hors de la carte')] : []),
    ...(unreadable.size > 0 ? [count(unreadable.size, 'contour illisible', 'contours illisibles')] : []),
    ...(partial > 0 ? [count(partial, 'zone dessinée en partie', 'zones dessinées en partie')] : []),
  ];
}
const isSplit = ({ options, result }: ChartInput) => options.multiples && (result.series?.length ?? 0) > 1;
function panelsOf(input: ChartInput): Panel[] {
  const { result } = input;
  const read = (title: string, points: typeof result.points): Panel => ({
    title,
    marks: new Map(
      // As they are written: two zones that read the same must look the same.
      marksOf({ ...result, points }).flatMap((mark) => {
        const value = mark.value === null ? null : written(mark.value, result.decimals);
        // Each zone of a group, with the value that they share.
        const keys = mark.members?.filter((key) => key !== NONE) ?? [mark.key];
        return keys.map((key) => [key, { ...mark, key, value }] as const);
      }),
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
const highestOf = (values: readonly number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);
const shownIn = (panels: readonly Panel[], zones: readonly Zone[]): number[] =>
  panels.flatMap(({ marks }) => zones.flatMap(({ code }) => marks.get(code)?.value ?? []));
// Any other value, on a flat colour, would first say how large the zones are.
const isRate = ({ result }: ChartInput) => result.additivity === 'ratio';
// A count against the count of a larger territory would say nothing.
const referenceOf = (input: ChartInput): number | null =>
  !isRate(input) || input.reference?.total == null
    ? null
    : written(input.reference.total, input.result.decimals);

// ---- Legend

type Block = { width: number; height: number; nodes: SvgNode[] };
// `edges`: what is written under the limits of the classes, both ends included. `middle`: under a class.
// `below`: the classes under the reference, or under zero.
type Colors = {
  of(value: number): string;
  fills: string[];
  edges: string[];
  middle: string[];
  below: boolean[];
};
function colorsOf(
  values: readonly number[],
  pivot: number | null,
  pen: Pen,
  reading: Reading,
  decimals: number,
): Colors {
  // Fewer, when nothing else makes their limits fit.
  const most = pen.cutMiddle ? 3 : 5;
  const { sequential, diverging } = pen.theme.palettes;
  // Up to a figure that can be written: no value is between the two. Down, under the reference.
  const limit = (value: number, side: 1 | -1 = 1) =>
    reading.format(side * Math.ceil((side * value) / reading.unit - 1e-9) * reading.unit);
  if (pivot === null) {
    const { limits, classOf } = classesFor(values, most);
    const fills = [...limits, 0].map(
      (_, i) => sequential[limits.length === 0 ? 2 : Math.round((4 * i) / limits.length)] as string,
    );
    return {
      ...{ of: (value) => fills[classOf(value)] as string, fills, below: fills.map(() => false) },
      edges: ['', ...limits.map((value) => limit(value)), ''],
      middle: limits.length === 0 ? [reading.format(values[0] ?? 0)] : [],
    };
  }
  // The same distance has the same strength on both sides.
  // As they are written: 0,6 − 0,2 is a little less than 0,4.
  const distanceOf = (value: number) => written(Math.abs(value - pivot), decimals);
  const { limits, classOf } = classesFor(
    values.flatMap((value) => (value === pivot ? [] : distanceOf(value))),
    most >> 1,
  );
  const sideOf = (value: number) => Math.sign(value - pivot) * (1 + classOf(distanceOf(value)));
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
  // Alone on its side of the reference, whose figure would be read as the value.
  const alone = used.filter((side) => side !== 0).length === 1;
  const middleOf = (side: number) => {
    if (side === 0) return reading.format(pivot);
    return alone ? `${side < 0 ? 'moins' : 'plus'} de ${reading.format(pivot)}` : '';
  };
  // What is written on the left of a class.
  const before: Record<number, string> = {
    [-1]: limit(pivot - far, -1),
    1: equal ? '' : reading.format(pivot),
    2: limit(pivot + far),
  };
  return {
    of: (value) => fillOf(sideOf(value)),
    fills: used.map(fillOf),
    below: used.map((side) => side < 0),
    edges: alone
      ? ['', ...used.map(() => '')]
      : [
          ...used.map((side, i) => (i > 0 || side === 1 ? (before[side] ?? '') : '')),
          used.at(-1) === -1 ? reading.format(pivot) : '',
        ],
    middle: used.map(middleOf),
  };
}
// What can be read on this colour.
const over = ({ theme: { colors } }: Pen, fill: string) =>
  contrastRatio(colors.background, fill) > contrastRatio(colors.text, fill) ? colors.background : colors.text;
// Printed in grey, the two sides of the reference look alike: this tells the lower one.
type Minus = { x: number; y: number; length: number; fill: string };
function minuses(pen: Pen, signs: readonly Minus[]): SvgNode[] {
  return [...Map.groupBy(signs, ({ fill }) => over(pen, fill))].map(([stroke, some]) =>
    element('path', {
      d: some
        .map(({ x, y, length }) => `M${round(x - length / 2)},${round(y)}H${round(x + length / 2)}`)
        .join(''),
      ...{ fill: 'none', stroke, 'stroke-width': round(0.1 * pen.em) },
    }),
  );
}
function colorKey(pen: Pen, { fills, edges, middle, below }: Colors, width: number): Block | null {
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
      ...minuses(
        pen,
        fills.flatMap((fill, i) =>
          below[i] ? [{ x: (i + 0.5) * side, y: 0.4 * em, length: 0.5 * em, fill }] : [],
        ),
      ),
      ...edges.flatMap((text, i) => place(text, i * side)),
      ...middle.flatMap((text, i) => place(text, (i + 0.5) * side)),
    ],
  };
}
// The radius of a value, from that of the highest one. Under `dots`, all have the smallest that can be seen.
type Sizes = { dots: number; of(value: number): number };
function sizesOf(highest: number, largest: number, { unit }: Reading): Sizes {
  const least = highest * (DOT / largest) ** 2;
  // Up to two significant digits that can be written.
  const step = Math.max(10 ** (Math.floor(Math.log10(least)) - 1), unit);
  const dots = Number((Math.ceil(least / step - 1e-9) * step).toPrecision(12));
  const of = (value: number) =>
    Math.abs(value) < dots ? DOT : largest * Math.sqrt(Math.abs(value) / highest);
  return { dots, of: (value) => (value === 0 ? 0 : of(value)) };
}
// One or two circles of round values. `room`: the radius for which there must be room.
function circleKey(pen: Pen, highest: number, sizes: Sizes, room: number, reading: Reading): Block {
  const { em, theme } = pen;
  const rounded = (value: number) => {
    const power = 10 ** Math.floor(Math.log10(value));
    return Number((Math.floor(value / power + 1e-9) * power).toPrecision(1));
  };
  const big = rounded(highest);
  const figures = [big, rounded(big / 4)].filter((value) => value >= Math.max(reading.unit, sizes.dots));
  const values = figures.length > 0 ? figures : [highest];
  const height = Math.max(2 * room, pen.line);
  let x = 0;
  const nodes = values.flatMap((value) => {
    const r = sizes.of(value);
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
const nearText = (n: number) =>
  count(n, 'zone trop proche d’une autre pour être distinguée', 'zones trop proches pour être distinguées');
// `dots`: under this value, circles all have the same size. `hidden`: zones that are under another one.
function itemsOf(
  input: ChartInput,
  panels: readonly Panel[],
  values: readonly number[],
  reading: Reading,
  dots: number,
  hidden: number,
): LegendItem[] {
  const { zones } = contoursOf(input);
  const found = panels.flatMap(({ marks }) => zones.map(({ code }) => marks.get(code)));
  const reference = referenceOf(input);
  const texts: string[] = [];
  const items: LegendItem[] = [];
  if (reading.unitName) texts.push(`Unité : ${reading.unitName}`);
  const [low, high] = [-highestOf(values.map((value) => -value)), highestOf(values)].map((value) =>
    reading.format(value + 0),
  );
  if (low !== high) texts.push(`De ${low} à ${high}`);
  // The only colour already says it.
  else if (!isRate(input)) texts.push(`Valeur : ${low}`);
  if (reference !== null) texts.push(`Référence : ${reading.format(reference)}`);
  if (!isRate(input)) {
    if (values.some((value) => value !== 0 && Math.abs(value) < dots))
      texts.push(`Point : moins de ${reading.format(dots)}`);
    if (values.includes(0)) texts.push('Sans cercle : 0');
    if (values.some((value) => value < 0))
      items.push({ mark: 'solid', label: 'Valeur positive' }, { mark: 'hollow', label: 'Valeur négative' });
  }
  if (found.some((mark) => mark?.masked)) items.push({ mark: 'hatch', label: PROTECTED });
  // The smallest groups are inside "Autres": their zones have data, that are not known one by one.
  if (found.some((mark) => !mark?.masked && mark?.value == null)) {
    const among = panels.some(({ marks }) => marks.has(OTHERS));
    items.push({ mark: 'cross', label: among ? `${MISSING} ou dans « Autres »` : MISSING });
  }
  const plain = (label: string): LegendItem => ({ mark: 'none', label });
  const near = hidden > 0 ? [nearText(hidden)] : [];
  const beside = [...protectedIn(input), ...absentOf(input, panels[0] as Panel), ...near];
  return [...texts.map(plain), ...items, ...beside.map(plain)];
}
// One map for each series was asked for. Neither their number nor their names.
const protectedIn = ({ result, options }: ChartInput) =>
  options.multiples && result.seriesMasked ? ['Séries protégées : carte de l’ensemble'] : [];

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
  key: Box;
  // Where a name may go, around the maps.
  free: Box;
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
      const key = { x: 0, y: top, width, height: under.height };
      const free = { x: 0, y: 0, width, height: top };
      candidates.push({ grid, x: (width - grid.width) / 2, y, key, free, mention });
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
      const free = { x: 0, y: 0, width: key.x - 0.5 * em, height: y + grid.height };
      // Under the maps, unless they are too narrow for it.
      const mention = { x: Math.min(x, width - pen.measure(MENTION)), y: y + grid.height };
      const apart = key.x >= mention.x + pen.measure(MENTION) || key.y + beside.height <= mention.y;
      if (apart) candidates.push({ grid, x, y, key: { ...key, height: beside.height }, free, mention });
    }
  }
  const [best] = candidates.sort((a, b) => b.grid.scale - a.grid.scale);
  const largest = (scale: number) => scale * Math.max(edges.right - edges.left, edges.bottom - edges.top);
  if (!best || largest(best.grid.scale) < (titles.length > 1 ? 3 : 5) * em) return null;
  // Smaller texts rather than a map lost under its legend.
  const whole = gridOf(pen, titles, edges, width, height);
  return pen.cutMiddle || best.grid.scale >= 0.5 * (whole?.scale ?? 0) ? best : null;
}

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
const separation = (pen: Pen, zones: readonly Zone[], scale: number) => {
  const side = Math.sqrt(landOf(zones) / zones.length) * scale;
  return round(Math.max(0.05, Math.min(pen.theme.strokes.line, 0.03 * side)));
};
const landOf = (zones: readonly Zone[]) => zones.reduce((sum, { area }) => sum + area, 0);
// Dots over most of the map would hide one another.
const isCrowded = (zones: readonly Zone[], scale: number) =>
  landOf(zones) * scale ** 2 < zones.length * Math.PI * DOT ** 2;
// Without a line when `stroke` is null: it would cover a dot.
const surfaces = (
  stroke: string | null,
  width: number,
  zones: readonly Zone[],
  fillOf: (zone: Zone) => string,
) =>
  zones.length === 0
    ? []
    : [
        element(
          'g',
          stroke === null ? {} : { stroke, 'stroke-width': width, 'stroke-linejoin': 'round' },
          zones.map((zone) => element('path', { d: pathOf(zone.rings), fill: fillOf(zone) })),
        ),
      ];

// Slanted lines, as in the other charts, cut at the borders of the zones.
function hatched(zones: readonly Zone[], color: string, wider = 1): SvgNode[] {
  if (zones.length === 0) return [];
  // Once turned by an eighth, each of these lines is horizontal.
  const turned = zones.map(({ rings, dot, center: [x, y] }) => ({
    rings: (dot ? [dot] : rings).map((ring) => ring.map(([x, y]): Point => [x - y, x + y])),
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

type Disc = { x: number; y: number; r: number };
// `fill`: what is under the name, null when nothing can be read there. `below`: under the reference.
type Label = { zone: Zone; fill: string | null; below?: boolean };
const around = (x: number, y: number, w: number, h: number): Edges => ({
  ...{ left: x - w, right: x + w, top: y - h, bottom: y + h },
});
const isIn = ({ rings, edges }: Zone, area: Edges) =>
  touches(edges, area) &&
  (rings.some((ring) =>
    ring.some(([x, y]) => x > area.left && x < area.right && y > area.top && y < area.bottom),
  ) ||
    [area.top, middleOf(area), area.bottom].some((y) =>
      spans(rings, y).some(([from, to]) => from < area.right && to > area.left),
    ));
// The middle of a place of this size inside the zone, as near as possible to its centre.
function roomIn({ edges, rings, center }: Zone, w: number, h: number, taken: readonly Edges[]) {
  if (edges.right - edges.left <= 2 * w || edges.bottom - edges.top <= 2 * h) return undefined;
  // A little higher or lower each time.
  for (let i = 0; i < 33; i++) {
    const y = center[1] + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.33 * h;
    // Where the zone is wide enough on the whole height of it.
    const room = [y, y - 0.8 * h, y + 0.8 * h].reduce<Point | undefined>(
      ([from, to] = [0, 0], line) =>
        widest(spans(rings, line).map(([a, b]) => [Math.max(a, from), Math.min(b, to)])),
      [edges.left, edges.right],
    );
    if (!room || room[1] - room[0] < 2 * w) continue;
    const x = (room[0] + room[1]) / 2;
    if (!taken.some((one) => touches(one, around(x, y, w, h)))) return [x, y] as const;
  }
  return undefined;
}
// Beside its zone: outside every zone if there is room nearby, or else over others.
function roomBeside(
  { zone, em, w, h }: { zone: Zone; em: number; w: number; h: number },
  zones: readonly Zone[],
  taken: readonly Edges[],
  box: Box,
): { at: Point; gap: number } {
  const { edges, center } = zone;
  const gapOf = ([x, y]: Point) =>
    Math.hypot(
      Math.max(0, edges.left - x - w, x - w - edges.right),
      Math.max(0, edges.top - y - h, y - h - edges.bottom),
    );
  const steps = (from: number, length: number, half: number, own: readonly number[]) => {
    const [first, last] = [from + half, from + length - half];
    const count = Math.min(80, Math.ceil((last - first) / em));
    return [
      ...own.map((value) => Math.min(Math.max(value, first), last)),
      ...Array.from({ length: Math.max(0, count) }, (_, i) => first + ((last - first) * i) / count),
    ];
  };
  const near = 0.3 * em;
  const xs = steps(box.x, box.width, w, [center[0], edges.right + w + near, edges.left - w - near]);
  const ys = steps(box.y, box.height, h, [center[1], edges.top - h - near, edges.bottom + h + near]);
  const places = xs
    .flatMap((x) => ys.map((y): Point => [x, y]))
    .map((at) => ({ at, gap: gapOf(at), far: Math.hypot(at[0] - center[0], at[1] - center[1]) }))
    .sort((a, b) => a.gap + 0.1 * a.far - b.gap - 0.1 * b.far);
  const areaOf = ({ at }: { at: Point }) => around(...at, w, h);
  const open = places.filter((place) => !taken.some((one) => touches(one, areaOf(place))));
  const nearby = open.filter(({ gap }) => gap <= 5 * em);
  const hiddenBy = (place: { at: Point }) => zones.filter((one) => isIn(one, areaOf(place))).length;
  const free = nearby.find((place) => hiddenBy(place) === 0);
  if (free) return free;
  // The nearest of those that cover the fewest zones, but not its own.
  const [best] = nearby
    .filter((place) => !isIn(zone, areaOf(place)))
    .slice(0, 100)
    .map((place) => ({ place, hidden: hiddenBy(place) }))
    .sort((a, b) => a.hidden - b.hidden);
  return best?.place ?? open[0] ?? (places[0] as (typeof places)[number]);
}
// Names inside their zones, the largest first; that of the zone put forward is always written, beside it if needed.
// None on the small maps, which are compared, not read one by one: `free` is null.
function namesIn(
  pen: Pen,
  labels: readonly Label[],
  zones: readonly Zone[],
  discs: readonly Disc[],
  highlight: string | null,
  free: Box | null,
) {
  const { em, theme } = pen;
  const { background, text } = theme.colors;
  const dots = zones.flatMap(({ dot }) => (dot ? [edgesOf(dot)] : []));
  const taken: Edges[] = [...discs.map(({ x, y, r }) => around(x, y, r, r)), ...dots];
  const nodes: SvgNode[] = [];
  const signs: Minus[] = [];
  const add = (name: string, [x, y]: Point, fill: string | null, weight: 400 | 700) => {
    const [half, tall] = [pen.measure(name, weight) / 2, 0.6 * em];
    const back = { x: x - half - 0.2 * em, y: y - tall, width: 2 * half + 0.4 * em, height: 2 * tall };
    if (fill === null) nodes.push(bar(back, background));
    const color = fill === null ? text : over(pen, fill);
    const options = { ...(weight === 700 ? { weight } : {}), ...(color === text ? {} : { fill: color }) };
    nodes.push(pen.write(x, y + MIDDLE * em, name, { anchor: 'middle', ...options }));
  };
  const beside = (zone: Zone, box: Box) => {
    const name = shorten(zone.name, box.width - em, (one) => pen.measure(one, 700));
    if (!name) return;
    const [w, h] = [pen.measure(name, 700) / 2 + 0.3 * em, 0.6 * em];
    const { at, gap } = roomBeside({ zone, em, w, h }, zones, taken, box);
    const area = around(...at, w, h);
    taken.push(area);
    if (gap > 0.5 * em || zones.some((one) => isIn(one, area))) {
      // From the edge of what is in the middle of the zone, up to the name.
      const [x, y] = zone.center;
      const end = [
        Math.min(Math.max(x, area.left), area.right),
        Math.min(Math.max(y, area.top), area.bottom),
      ] as const;
      const length = Math.hypot(end[0] - x, end[1] - y);
      const own = Math.max(
        discs.find((disc) => disc.x === x && disc.y === y)?.r ?? 0,
        zone.dot ? READABLE : 0,
      );
      const from = Math.min(1, own / (length || 1));
      const pointAt = (t: number): Point => [x + (end[0] - x) * t, y + (end[1] - y) * t];
      const d = [pointAt(from), end].map((point, i) => `${'ML'[i]}${point.map(round)}`).join('');
      for (const [stroke, width] of [
        [background, 0.6],
        [text, 0.2],
      ] as const)
        nodes.push(element('path', { d, fill: 'none', stroke, 'stroke-width': width }));
      for (let t = from; t <= 1; t += em / (2 * length + em)) taken.push(around(...pointAt(t), 0.3, 0.3));
    }
    add(name, at, null, 700);
  };
  const forward = ({ zone }: Label) => Number(zone.code === highlight);
  const sorted = labels.toSorted((a, b) => forward(b) - forward(a) || b.zone.area - a.zone.area);
  for (const label of sorted) {
    const { zone, fill, below } = label;
    const weight = forward(label) ? 700 : 400;
    const [w, h] = [pen.measure(zone.name, weight) / 2 + 0.3 * em, 0.6 * em];
    let found = free && roomIn(zone, w, h, taken);
    if (below && fill !== null) {
      const minus = (others: readonly Edges[]) => {
        for (const length of [0.5 * em, 0.3 * em]) {
          const at = roomIn(zone, 0.7 * length, 0.4 * length, others);
          if (at) return { x: at[0], y: at[1], length, fill };
        }
        return undefined;
      };
      const both = found ? [...taken, around(...found, w, h)] : taken;
      // The side of the reference is worth more than a name.
      let sign = minus(both);
      if (!sign && found && weight === 400) {
        sign = minus(taken);
        if (sign) found = undefined;
      }
      if (sign) {
        signs.push(sign);
        taken.push(around(sign.x, sign.y, 0.7 * sign.length, 0.4 * sign.length));
      }
    }
    if (found) {
      add(zone.name, found, fill, weight);
      taken.push(around(...found, w, h));
    } else if (free && weight === 700) beside(zone, free);
  }
  return [...minuses(pen, signs), ...nodes];
}

const valueIn = (panel: Panel, { code }: Zone) => panel.marks.get(code)?.value ?? null;
// The radius of the highest value, at a scale.
function radiiOf(zones: readonly Zone[], panels: readonly Panel[], highest: number) {
  const edges = edgesOf(zones.flatMap(({ edges }) => corners(edges)));
  const land = landOf(zones);
  // Together, the circles of a map cover a fifth of it at most.
  const sums = panels.map((panel) =>
    max([shownIn([panel], zones).reduce((sum, v) => sum + Math.abs(v) / highest, 0), 1]),
  );
  // Unless they are so many that the highest would be no more than a dot.
  return (scale: number) =>
    Math.max(
      2 * DOT,
      Math.min(
        Math.sqrt((0.2 * land) / (Math.PI * max(sums))) * scale,
        0.11 * Math.min(edges.right - edges.left, edges.bottom - edges.top) * scale,
      ),
    );
}
const dotRadius = (panel: Panel, zone: Zone, highlight: string | null) =>
  valueIn(panel, zone) !== null && zone.code !== highlight ? DOT : READABLE;
type Marks = {
  // Those that are a dot, then the circles: in the order they are drawn.
  small: Zone[];
  discs: (Disc & { code: string; value: number })[];
  // Under the dot or the circle of another one.
  hidden: Set<string>;
};
function marksIn(panel: Panel, drawn: readonly Zone[], sizes: Sizes | null, highlight: string | null): Marks {
  const rank = (zone: Zone) => (zone.code === highlight ? 2 : Number(valueIn(panel, zone) === null));
  const small = drawn.filter(({ dot }) => dot).sort((a, b) => rank(a) - rank(b));
  const discs = drawn
    .map((zone) => {
      const value = valueIn(panel, zone) ?? 0;
      return { code: zone.code, x: zone.center[0], y: zone.center[1], value, r: sizes?.of(value) ?? 0 };
    })
    .filter(({ r }) => r > 0)
    .sort((a, b) => b.r - a.r);
  const covers = [
    ...small.map((zone) => ({
      ...{ code: zone.code, x: zone.center[0], y: zone.center[1] },
      r: dotRadius(panel, zone, highlight),
    })),
    ...discs,
  ];
  // The part of these points that is under what is drawn after them.
  // Over a shape, the outline of the zone put forward counts too.
  const isUnder = (
    code: string,
    x: number,
    y: number,
    r: number,
    points: readonly Point[],
    after: number,
  ) => {
    const reach = (one: (typeof covers)[number]) => one.r + (after < 0 && one.code === highlight ? 0.75 : 0);
    const near = covers.filter(
      (one, i) => i > after && one.code !== code && Math.hypot(one.x - x, one.y - y) < reach(one) + r,
    );
    const lost = points.filter(([px, py]) =>
      near.some((one) => Math.hypot(one.x - px, one.y - py) < reach(one)),
    );
    // A large circle is still told by its edge.
    return lost.length > (r > READABLE ? 0.75 : 0.4) * points.length;
  };
  const own = new Map(covers.map((cover, i) => [cover.code, { ...cover, i }]));
  const hidden = drawn.filter((zone) => {
    const mark = own.get(zone.code);
    if (mark) {
      const { x, y, r, i } = mark;
      const points = [[x, y] as const, ...dotAt(x, y, 0.5 * r), ...dotAt(x, y, 0.85 * r)];
      return isUnder(zone.code, x, y, r, points, i);
    }
    // Large enough to have a shape, and no more than twice as large as a dot.
    const [outline] = zone.rings;
    if (!outline || zone.area > 2 * Math.PI * READABLE ** 2) return false;
    const { left, right, top, bottom } = zone.edges;
    const r = Math.hypot(right - left, bottom - top);
    return isUnder(zone.code, ...zone.center, r, [zone.center, ...outline], -1);
  });
  return { small, discs, hidden: new Set(hidden.map(({ code }) => code)) };
}
const hiddenIn = (marks: readonly Marks[]) =>
  marks.reduce((all, { hidden }) => all.union(hidden), new Set<string>()).size;

function drawMaps(input: ChartInput) {
  const { result, options } = input;
  const zones = zonesOf(input);
  const panels = panelsOf(input);
  const reading = readingOf(result);
  const values = shownIn(panels, zones);
  const flat = isRate(input);
  const reference = referenceOf(input);
  const pivot = reference ?? (values.some((value) => value < 0) ? 0 : null);
  const edges = edgesOf(zones.flatMap(({ edges }) => corners(edges)));
  const highest = max(values.map(Math.abs));
  const radiusAt = radiiOf(zones, panels, highest);
  return (pen: Pen): Drawn | null => {
    const { em, theme } = pen;
    const { background, muted, line, accent } = theme.colors;
    const [none, some] = theme.neutrals as [string, string];
    const titles = panels.map(({ title }) => title);
    const whole = gridOf(pen, titles, edges, pen.width, pen.height);
    if (!whole || isCrowded(zones, whole.scale)) return null;
    const colors = flat ? colorsOf(values, pivot, pen, reading, result.decimals) : null;
    const circled = !colors && highest > 0;
    const room = radiusAt(whole.scale);
    const keyOf = (radius: number, hidden: number, width: number): Block | null => {
      const sizes = circled ? sizesOf(highest, radius, reading) : null;
      const items = itemsOf(input, panels, values, reading, sizes?.dots ?? 0, hidden);
      const notes = legend({ ...pen, width }, items);
      if (!notes) return null;
      const first = colors
        ? colorKey(pen, colors, width)
        : sizes && circleKey(pen, highest, sizes, room, reading);
      if ((colors && !first) || (first && first.width > width)) return null;
      const natural = Math.min(
        width,
        max(items.map(({ mark, label }) => pen.measure(label) + (mark === 'none' ? 0 : 1.1 * em))),
      );
      return stack([...(first ? [first] : []), { width: natural, height: notes.height, nodes: notes.nodes }]);
    };
    // With room for a legend where the highest value has the radius `guess`, and that counts these zones.
    const place = (guess: number, near: number) => {
      const layout = layoutOf(pen, titles, edges, (width) => keyOf(guess, near, width));
      if (!layout) return null;
      const { grid } = layout;
      const boxes = grid.cells.map((cell) => ({ ...cell, x: cell.x + layout.x, y: cell.y + layout.y }));
      let border = 0;
      const mapsAt = (by: number) =>
        boxes.map((box, p) => {
          const place = placeIn(edges, inside(box, by));
          border = separation(pen, zones, place.scale);
          return zones.map((zone) =>
            onPage(zone, place, box, border, dotRadius(panels[p] as Panel, zone, options.highlight)),
          );
        });
      let radius = circled ? radiusAt(grid.scale) : 0;
      let maps = mapsAt(INSET);
      if (circled) {
        // Room for the circles that go over the edge of the map.
        const beyond = (check: (distance: number, r: number) => number) => {
          const sizes = sizesOf(highest, radius, reading);
          return maps.flatMap((drawn, p) =>
            drawn.map((zone) => {
              const box = boxes[p] as Box;
              const [x, y] = zone.center;
              const distance = Math.min(x - box.x, y - box.y, box.x + box.width - x, box.y + box.height - y);
              return check(distance - 0.1, sizes.of(valueIn(panels[p] as Panel, zone) ?? 0));
            }),
          );
        };
        const over = max(beyond((distance, r) => r - distance));
        if (over > 0) maps = mapsAt(INSET + over);
        radius *= Math.min(1, ...beyond((distance, r) => (r > DOT ? Math.max(0, distance) / r : 1)));
        // Nothing but dots would say nothing.
        if (radius <= DOT) return null;
      }
      const sizes = circled ? sizesOf(highest, radius, reading) : null;
      const marks = maps.map((drawn, p) => marksIn(panels[p] as Panel, drawn, sizes, options.highlight));
      const hidden = hiddenIn(marks);
      return {
        layout,
        boxes,
        border,
        radius,
        maps,
        marks,
        hidden,
        key: keyOf(radius, hidden, layout.key.width),
      };
    };
    let placed = place(room, 0);
    // What is only known once drawn may need one more line in the legend.
    for (let i = 0; placed && (placed.key?.height ?? Infinity) > placed.layout.key.height + 1e-6; i++) {
      if (i === 3) return null;
      placed = place(placed.radius, placed.hidden);
    }
    if (!placed) return null;
    const { layout, boxes, border, maps, marks } = placed;
    const key = placed.key as Block;

    const anchors = new Map<string, { x: number; y: number }>();
    const nodes = maps.flatMap((drawn, p): SvgNode[] => {
      const [panel, box] = [panels[p] as Panel, boxes[p] as Box];
      const isMasked = ({ code }: Zone) => panel.marks.get(code)?.masked === true;
      const isKnown = (zone: Zone) => valueIn(panel, zone) !== null;
      const isMissing = (zone: Zone) => !isKnown(zone) && !isMasked(zone);
      const fillOf = (zone: Zone) => (colors ? colors.of(valueIn(panel, zone) as number) : some);
      const accented = Math.min(theme.strokes.accent, 0.15 * em);
      const { small, discs, hidden } = marks[p] as Marks;
      const crossOf = (zone: Zone) => {
        const { center, edges, dot } = zone;
        const side = Math.min(edges.right - edges.left, edges.bottom - edges.top);
        const r = dot ? 0.6 * READABLE : 0.2 * Math.min(em, 2 * side);
        // Beside the dot of another zone, in the middle of this one.
        const others = small.filter((one) => one !== zone).map(({ dot }) => edgesOf(dot as Ring));
        const free = dot || !others.some((one) => touches(one, around(...center, r, r)));
        const [x, y] = free ? center : (roomIn(zone, r + 0.2, r + 0.2, others) ?? center);
        return { x, y, r };
      };
      const layer = (own: readonly Zone[], stroke: string | null) => {
        // Not over the one that hides it.
        const shown = own.filter(({ code }) => !hidden.has(code));
        const crossed = shown.filter(isMissing).map(crossOf);
        return [
          ...surfaces(stroke, border, own.filter(isKnown), fillOf),
          // Pale: only their outline stands out.
          ...surfaces(
            line,
            border,
            own.filter((zone) => !isKnown(zone)),
            () => none,
          ),
          ...hatched(shown.filter(isMasked), muted),
          ...(crossed.length > 0
            ? [crosses(crossed.map(({ x, y, r }) => cross(x, y, 5 * r)).join(''), muted)]
            : []),
        ];
      };
      const forward = drawn.find(({ code }) => code === options.highlight);
      const labels = drawn.map((zone): Label => {
        if (!isKnown(zone)) return { zone, fill: isMasked(zone) ? null : none };
        const below = flat && pivot !== null && (valueIn(panel, zone) as number) < pivot;
        return { zone, fill: fillOf(zone), below };
      });
      const single = panels.length === 1;
      if (single) for (const { code, center } of drawn) anchors.set(code, { x: center[0], y: center[1] });
      const title = layout.grid.titles[p] as string;
      return [
        ...(title ? [pen.write(box.x, box.y - 0.5 * em, title)] : []),
        ...layer(
          drawn.filter(({ dot }) => !dot),
          background,
        ),
        // Between two lines of the background, to stand out from a dark colour.
        ...(forward
          ? [outlined(forward, background, 3 * accented), outlined(forward, accent, accented)]
          : []),
        // Over their neighbours, and over the inner half of the outline.
        ...layer(
          small.filter((zone) => zone !== forward),
          null,
        ),
        ...layer(
          small.filter((zone) => zone === forward),
          null,
        ),
        ...(discs.length > 0
          ? [
              element(
                'g',
                { 'stroke-width': LINE },
                discs.map((disc) => circle(disc, theme.series[0] as string, background)),
              ),
            ]
          : []),
        ...namesIn(
          pen,
          labels,
          drawn,
          [...discs, ...drawn.filter(isMissing).map(crossOf)],
          options.highlight,
          single ? layout.free : null,
        ),
      ];
    });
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
const LINE = 0.2;
const circle = ({ x, y, r, value }: Disc & { value: number }, color: string, background: string) =>
  element('circle', {
    ...{ cx: round(x), cy: round(y), r: round(r) },
    ...(value < 0 ? { fill: background, stroke: color } : { fill: color, stroke: background }),
    // Thinner around a small one, which it would cover.
    ...(r < 3 * LINE ? { 'stroke-width': round(r / 3) } : {}),
  });
const mention = (pen: Pen, { x, y }: { x: number; y: number }) =>
  pen.write(x, y + ASCENT * pen.em + 0.2 * pen.line, MENTION, { fill: pen.theme.colors.muted });

// A text does not know the size of the drawing: the zones that are hidden even on a whole page are the fewest.
const PAGE: Box = { x: 0, y: 0, width: 180, height: 120 };
function nearOf(input: ChartInput, zones: readonly Zone[], panels: readonly Panel[]): number {
  const place = placeIn(edgesOf(zones.flatMap(({ edges }) => corners(edges))), inside(PAGE, INSET));
  const highest = max(shownIn(panels, zones).map(Math.abs));
  const sizes =
    isRate(input) || highest === 0
      ? null
      : sizesOf(highest, radiiOf(zones, panels, highest)(place.scale), readingOf(input.result));
  const { highlight } = input.options;
  return hiddenIn(
    panels.map((panel) => {
      const drawn = zones.map((zone) => onPage(zone, place, PAGE, 0.1, dotRadius(panel, zone, highlight)));
      return marksIn(panel, drawn, sizes, highlight);
    }),
  );
}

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
  const absent = absentOf(input, first);
  const near = nearOf(input, zones, panels);
  // The highest of all may be a protected value, or be outside of the map.
  const among = masked + absent.length > 0 ? ' affiché' : '';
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
  const none = panels.length === 1 ? first.marks.get(NONE) : null;
  const sentences = [
    panels.length > 1 && `${panels.length} cartes : ${panels.map(({ title }) => title).join(' ; ')}.`,
    `${count(shown.length, 'valeur', 'valeurs')}.`,
    extreme('Maximum', 1),
    extreme('Minimum', -1),
    own &&
      `${forward?.name} : ${own.masked ? PROTECTED.toLowerCase() : own.value === null ? MISSING.toLowerCase() : write(own.value)}.`,
    reference !== null && `Référence : ${write(reference)} ; ${above} au-dessus, ${below} en dessous.`,
    none?.value != null && `${none.label} : ${write(none.value)}.`,
    masked > 0 && `${count(masked, 'valeur protégée', 'valeurs protégées')}.`,
    missing > 0 && `${count(missing, 'zone non disponible', 'zones non disponibles')}.`,
    ...[...protectedIn(input), ...absent].map((text) => `${text}.`),
    near > 0 && `Au moins ${nearText(near)}.`,
    // One protected value would be the total minus the others.
    masked === 0 &&
      result.total !== null &&
      `${result.additivity === 'sum' ? 'Total' : 'Ensemble'} : ${write(result.total)}.`,
  ];
  return sentences.filter(Boolean).join(' ');
}

// ---- Where the entity is

// Nothing that is out of the list is not an entity.
const namedIn = ({ result }: ChartInput) =>
  result.points.filter(({ key, value }) => key !== NONE || value !== 0);
// The one put forward, or the only one of the data.
function entityOf(input: ChartInput): Zone | undefined {
  const [one, ...others] = namedIn(input);
  const code = input.options.highlight ?? (one && !one.members && others.length === 0 ? one.key : null);
  return zonesOf(input).find((zone) => zone.code.trim() === code?.trim());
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
    if (isCrowded(zones, place.scale)) return null;
    const border = separation(pen, zones, place.scale);
    const drawn = zones.map((zone) =>
      onPage(zone, place, box, border, zone.code === entity.code ? READABLE : DOT),
    );
    const forward = drawn.find(({ code }) => code === entity.code) as Zone;
    const fillOf = ({ code }: Zone) => (code === entity.code ? accent : (pen.theme.neutrals[1] as string));
    const dots = drawn.filter(({ dot }) => dot);
    const small = [...dots.filter((zone) => zone !== forward), ...dots.filter((zone) => zone === forward)];
    return {
      nodes: [
        ...surfaces(
          background,
          border,
          drawn.filter(({ dot }) => !dot),
          fillOf,
        ),
        ...surfaces(null, 0, small, fillOf),
        ...namesIn(pen, [{ zone: forward, fill: accent }], drawn, [], entity.code, layout.free),
        mention(pen, layout.mention),
      ],
      ...{ plot: box, anchors: new Map([[entity.code, { x: forward.center[0], y: forward.center[1] }]]) },
    };
  };
};

const contourProblems = (input: ChartInput, maps: number): ChartProblem[] => {
  const zones = zonesOf(input);
  if (zones.length === 0) return ['needs-zones'];
  if (zones.length > MAX_SHAPES) return ['too-many-zones'];
  return zones.length * maps > MAX_SHAPES ? ['too-many-maps'] : [];
};
const isHidden = (point: ReturnType<typeof pointsOf>[number]) => 'masked' in point && point.masked === true;
// Why no zone has a value to show, when some groups have one.
function lackIn(input: ChartInput): ChartProblem {
  const { zones, unreadable } = contoursOf(input);
  const drawn = new Set(zones.map(({ code }) => code));
  const found = pointsOf(input).filter(({ key }) => drawn.has(key));
  if (found.some(isHidden)) return 'all-masked';
  // With a threshold every zone has a point, and none of them has a value when all of it is out of the list.
  const isElsewhere = pointsOf(input).some(({ key, value }) => key === NONE && value !== null);
  if (found.length > 0) return isElsewhere ? 'codes-differ' : 'no-data';
  return pointsOf(input).some(({ key }) => unreadable.has(key)) ? 'needs-zones' : 'codes-differ';
}
// Never the code of a protected group, even if it is protected in one map only, nor a code that no layer has.
function codesIn(input: ChartInput): string {
  const points = pointsOf(input);
  const hidden = new Set(points.filter(isHidden).map(({ key }) => key));
  // A zone that has a point of its own has the right code.
  const drawn = new Set(zonesOf(input).map(({ code }) => code));
  const isTold = ({ key }: { key: string }) =>
    key !== NONE && key !== OTHERS && !hidden.has(key) && !drawn.has(key);
  const ours = clean(points.find(isTold)?.key ?? '', 20);
  const theirs = clean(zonesOf(input).find(({ code }) => !code.startsWith('__zone '))?.code ?? '', 20);
  return ours && theirs && `. Données : « ${ours} ». Carte : « ${theirs} »`;
}
export const MAPS: Family = {
  'schematic-map': {
    ...{ name: 'Carte schématique', question: 'where' },
    problems: (input) => {
      const problems = contourProblems(input, isSplit(input) ? (input.result.series ?? []).length : 1);
      if (problems.length > 0) return problems;
      return shownIn(panelsOf(input), zonesOf(input)).length === 0 ? [lackIn(input)] : [];
    },
    example: codesIn,
    score: (input) => (isRate(input) ? 1 : 0.8),
    draw: drawMaps,
    describe: describeMaps,
  },
  'locator-map': {
    ...{ name: 'Carte de localisation', question: 'where' },
    problems: (input) => {
      const problems = contourProblems(input, 1);
      if (problems.length > 0 || entityOf(input)) return problems;
      // An entity without any row: nothing in the data names it.
      const { length } = namedIn(input);
      if (input.options.highlight !== null || length > 1) return ['needs-entity'];
      return [length === 0 ? 'no-data' : lackIn(input)];
    },
    example: codesIn,
    score: () => 0.3,
    draw: drawLocator,
    describe: (input) => `${entityOf(input)?.name}, parmi ${count(zonesOf(input).length, 'zone', 'zones')}.`,
  },
};
