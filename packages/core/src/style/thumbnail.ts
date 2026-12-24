import { element, max, round } from '../charts/draw.ts';
import type { LayerFacts } from '../map/index.ts';
import {
  convert,
  type MapSymbol,
  type PageTheme,
  type Renderer,
  type SvgAttributes,
  type SvgNode,
  type VisualVariable,
} from '../schema/index.ts';
import { hexOf, mix } from './palette.ts';

// ---- What a renderer draws

/** A drawing has no transparency: the colour mixed with the page. */
export const opaque = (color: readonly number[], { colors }: PageTheme): string =>
  mix(colors.background, hexOf(color), (color[3] ?? 255) / 255);

type Stop = { value: number; draws: readonly number[] };
type Info<T extends VisualVariable['type']> = Extract<VisualVariable, { type: T }>;
/** Between two stops in proportion, and the ends beyond them. */
export function between(stops: readonly Stop[], value: number): number[] {
  const next = stops.findIndex((stop) => stop.value > value);
  const after = stops[next] ?? (stops.at(-1) as Stop);
  const before = next < 0 ? after : (stops[next - 1] ?? after);
  const share = after === before ? 0 : (value - before.value) / (after.value - before.value);
  return before.draws.map((from, i) => from + ((after.draws[i] as number) - from) * share);
}
export const colorStops = ({ stops }: Info<'colorInfo'>): Stop[] =>
  stops.map(({ value, color }) => ({ value, draws: color }));
const sizeStops = ({ stops, minDataValue, maxDataValue, minSize, maxSize }: Info<'sizeInfo'>): Stop[] =>
  stops?.map(({ value, size }) => ({ value, draws: [size] })) ?? [
    { value: minDataValue as number, draws: [minSize as number] },
    { value: maxDataValue as number, draws: [maxSize as number] },
  ];
const along = (stops: readonly Stop[], share: number) => {
  const [first, last] = [stops[0], stops.at(-1)] as [Stop, Stop];
  return between(stops, first.value + (last.value - first.value) * share);
};

type Drawn = Exclude<Renderer, { type: 'heatmap' | 'dotDensity' }>;
function symbolsOf(renderer: Drawn): MapSymbol[] {
  if (renderer.type === 'simple') return [renderer.symbol];
  if (renderer.type === 'classBreaks') return renderer.classBreakInfos.map(({ symbol }) => symbol);
  const { uniqueValueInfos, defaultSymbol } = renderer;
  return [...uniqueValueInfos.map(({ symbol }) => symbol), ...(defaultSymbol ? [defaultSymbol] : [])];
}

// ---- An invented place, always the same. Millimetres.

const [WIDTH, HEIGHT, COLUMNS, ROWS] = [40, 28, 4, 3];
type Point = readonly [number, number];
type Zone = readonly [Point, Point, Point, Point];
// From -1.5 to 1.5, without any order to be seen.
const shift = (i: number) => (((i * 37) % 11) / 10 - 0.5) * 3;
const corner = (column: number, row: number): Point => [
  (column * WIDTH) / COLUMNS + (column % COLUMNS === 0 ? 0 : shift(column + 5 * row)),
  (row * HEIGHT) / ROWS + (row % ROWS === 0 ? 0 : shift(3 * column + row + 2)),
];
const cells = (columns: number, rows: number) =>
  Array.from({ length: columns * rows }, (_, i) => [i % columns, Math.floor(i / columns)] as const);
const ZONES = cells(COLUMNS, ROWS).map(
  ([c, r]): Zone => [corner(c, r), corner(c + 1, r), corner(c + 1, r + 1), corner(c, r + 1)],
);
const toward = (a: Point, b: Point, share: number): Point => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
];
// Shares of the width and of the height of a zone.
const inside = ([a, b, c, d]: Zone, x: number, y: number) => toward(toward(a, b, x), toward(d, c, x), y);
const CENTERS = ZONES.map((zone) => inside(zone, 0.5, 0.5));
const POINTS = cells(5, 4).map(([c, r], i): Point => [c * 8 + 4 + shift(i), r * 7 + 3.5 + shift(i + 4)]);
const ROADS: Point[][] = [
  ...cells(COLUMNS, ROWS - 1).map(([c, r]) => [corner(c, r + 1), corner(c + 1, r + 1)]),
  ...cells(COLUMNS - 1, ROWS).map(([c, r]) => [corner(c + 1, r), corner(c + 1, r + 1)]),
];
const HEAT: readonly [Point, number][] = [
  [[12, 11], 10],
  [[29, 18], 9],
  [[31, 6], 5],
];
const pathOf = (points: readonly Point[], end = '') =>
  `M${points.map(([x, y]) => `${round(x)},${round(y)}`).join('L')}${end}`;

// Points. With a larger one, all are reduced together: it would hide its neighbours.
const LARGEST = { marker: 22, line: 8 };
const mm = (points: number) => convert(points, 'pt', 'mm');

/**
 * An example of this drawing, without any data: twelve zones, twenty points or a few roads. The type, the colours
 * and the outlines are the real ones; where they are is invented, and the page must say so.
 * Lines are solid, areas are full and markers are round, as `resolve` makes them.
 */
export function thumbnail(
  renderer: Renderer,
  { geometry }: Pick<LayerFacts, 'geometry'>,
  theme: PageTheme,
): SvgNode {
  const edgeOf = (
    line: { color?: readonly number[] | null | undefined; width?: number | undefined } | null | undefined,
  ): SvgAttributes =>
    line?.color && line.width
      ? { stroke: opaque(line.color, theme), 'stroke-width': round(mm(line.width)) }
      : {};
  const area = (i: number, fill: string, edge: SvgAttributes) =>
    element('path', { d: pathOf(ZONES[i] as Zone, 'Z'), fill, ...edge });
  const circle = ([x, y]: Point, r: number, fill: string, edge: SvgAttributes = {}) => {
    const reach = r + (edge['stroke-width'] ?? 0) / 2;
    const within = (at: number, length: number) => round(Math.min(Math.max(at, reach), length - reach));
    return element('circle', { cx: within(x, WIDTH), cy: within(y, HEIGHT), r: round(r), fill, ...edge });
  };
  const hairline = { stroke: theme.colors.line, 'stroke-width': theme.strokes.hairline };
  const drawing = (nodes: SvgNode[]) =>
    element('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}` }, [
      element('rect', { x: 0, y: 0, width: WIDTH, height: HEIGHT, fill: theme.colors.background }),
      ...nodes,
    ]);

  if (renderer.type === 'heatmap') {
    const rings = renderer.colorStops.filter(({ color }) => color[3] > 0);
    // Every spot at once, ring after ring: they melt into each other.
    return drawing(
      rings.flatMap(({ color }, i) =>
        HEAT.map(([at, r]) => circle(at, r * (1 - i / rings.length), opaque(color, theme))),
      ),
    );
  }
  if (renderer.type === 'dotDensity') {
    const { attributes, outline, dotSize = 1 } = renderer;
    const dots = ZONES.flatMap((zone, i) =>
      Array.from({ length: 2 + 3 * ((i * 7) % 12) }, (_, k) => {
        const [x, y] = [(k * 0.7549 + i * 0.3) % 1, (k * 0.5698 + i * 0.7) % 1];
        const { color } = attributes[k % attributes.length] as (typeof attributes)[number];
        return circle(inside(zone, 0.06 + 0.88 * x, 0.06 + 0.88 * y), mm(dotSize) / 2, opaque(color, theme));
      }),
    );
    return drawing([...ZONES.map((_, i) => area(i, 'none', edgeOf(outline))), ...dots]);
  }

  const symbols = symbolsOf(renderer);
  const colors = renderer.visualVariables?.find((one) => one.type === 'colorInfo');
  const sizes = renderer.visualVariables?.find((one) => one.type === 'sizeInfo');
  const [tints, widths] = [colors && colorStops(colors), sizes && sizeStops(sizes)];
  const places = { polygon: CENTERS, point: POINTS, line: ROADS }[geometry ?? 'polygon'];
  const drawn = places.flatMap((_, i) => {
    // Every rank once, in two orders: for two fields that say different things.
    const rank = (step: number) => ((i * step) % places.length) / (places.length - 1);
    const share = rank(7);
    const symbol = symbols[Math.min(Math.floor(share * symbols.length), symbols.length - 1)];
    if (!symbol) return [];
    const color = tints ? along(tints, share).map(Math.round) : symbol.color;
    const own = {
      esriSMS: 'size' in symbol ? symbol.size : 0,
      esriSLS: 'width' in symbol ? symbol.width : 0,
    };
    const size = widths
      ? (along(widths, colors && colors.field !== sizes?.field ? rank(29) : share)[0] as number)
      : symbol.type === 'esriSFS'
        ? 0
        : own[symbol.type];
    return [{ i, symbol, fill: color ? opaque(color, theme) : 'none', size }];
  });
  // The largest under the others.
  const sized = drawn.filter(({ size }) => size > 0).sort((a, b) => b.size - a.size);
  const scaleTo = (limit: number) => Math.min(1, limit / max(sized.map(({ size }) => size)));

  if (geometry === 'line') {
    const scale = scaleTo(LARGEST.line);
    return drawing(
      sized.map(({ i, fill, size }) =>
        element('path', {
          ...{ d: pathOf(ROADS[i] as Point[]), fill: 'none', stroke: fill },
          ...{ 'stroke-width': round(mm(size * scale)), 'stroke-linecap': 'round' },
        }),
      ),
    );
  }
  const markers = symbols[0]?.type === 'esriSMS';
  if (geometry !== 'point' && !markers)
    return drawing(
      ZONES.map((_, i) => {
        const { fill, symbol } = drawn[i] ?? {};
        return area(i, fill ?? 'none', symbol?.type === 'esriSFS' ? edgeOf(symbol.outline) : hairline);
      }),
    );
  const under =
    'backgroundFillSymbol' in renderer ? edgeOf(renderer.backgroundFillSymbol?.outline) : hairline;
  const scale = scaleTo(LARGEST.marker);
  return drawing([
    ...(geometry === 'point' ? [] : ZONES.map((_, i) => area(i, 'none', under))),
    ...sized.map(({ i, symbol, fill, size }) =>
      circle(
        places[i] as Point,
        mm(size * scale) / 2,
        fill,
        symbol.type === 'esriSMS' ? edgeOf(symbol.outline) : {},
      ),
    ),
  ]);
}
