import { contrastRatio, luminance, type PageTheme, type Palette } from '../schema/index.ts';
import { readable } from '../theme/index.ts';

export type Rgb = [number, number, number];
export const rgbOf = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
export const hexOf = (color: readonly number[]): string =>
  `#${color
    .slice(0, 3)
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`;
/** From the first colour, at 0, to the second one, at 1. */
export const mix = (from: string, to: string, share: number): string => {
  const end = rgbOf(to);
  return hexOf(rgbOf(from).map((start, i) => Math.round(start + ((end[i] as number) - start) * share)));
};

// Full protanopia and deuteranopia, on linear RGB (Machado, Oliveira and Fernandes, 2009).
const SIGHTS = [
  [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
];
const times = (m: readonly number[], v: readonly number[]) =>
  [0, 3, 6].map((row) => v.reduce((sum, value, i) => sum + value * (m[row + i] as number), 0));
// OKLab: equal distances look equal.
const CONES = [
  0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619,
  0.2817188376, 0.6299787005,
];
const LAB = [
  0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371,
  0.7827717662, -0.808675766,
];
const sightsOf = (hex: string) => {
  const linear = rgbOf(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return SIGHTS.map((sight) => {
    const light = times(sight, linear).map((c) => Math.min(Math.max(c, 0), 1));
    return times(LAB, times(CONES, light).map(Math.cbrt));
  });
};
// The same few colours are compared thousands of times.
const known = new Map<string, number[][]>();
function seen(hex: string): number[][] {
  let sights = known.get(hex);
  if (!sights) {
    // Someone may try colours for hours.
    if (known.size >= 1000) known.clear();
    sights = sightsOf(hex);
    known.set(hex, sights);
  }
  return sights;
}
type Seen = ReturnType<typeof seen>;
const far = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((c, i) => c - (b[i] as number)));
const apart = (x: Seen, y: Seen) => Math.min(...x.map((color, i) => far(color, y[i] as number[])));
/** How far two colours look, for the sight that tells them apart the least. */
export const difference = (a: string, b: string): number => apart(seen(a), seen(b));
// The steps of a palette of seven classes are at 0.07; the eye hardly sees 0.02 side by side.
export const DISTINCT = 0.04;
// Categories are far from each other on a map, and their order says nothing.
const CATEGORY = 0.075;
const closest = (color: string, others: readonly string[]) =>
  Math.min(...others.map((other) => difference(color, other)));

// Between the colour before this place and the one after.
function along(colors: readonly string[], place: number): string {
  const at = Math.floor(place);
  const from = colors[at] as string;
  return mix(from, colors[at + 1] ?? from, place - at);
}
// Regular places along the colours, both ends included. For one, the middle.
const spread = (colors: readonly string[], count: number, last = colors.length - 1): string[] =>
  Array.from({ length: count }, (_, i) =>
    along(colors, count === 1 ? Math.floor(last / 2) : (i * last) / (count - 1)),
  );

// The colours, then others: those of the series, the other hues of the theme, their shades, and greys at last.
function completed(first: readonly string[], count: number, theme: PageTheme): string[] {
  const { accent, primary, good, bad, text, background } = theme.colors;
  const own = [...theme.series, accent, primary, good, bad];
  const shades = [...own, ...theme.palettes.diverging].flatMap((color) => [
    color,
    ...[0.25, 0.5].flatMap((share) => [mix(color, '#000000', share), mix(color, '#ffffff', share * 0.9)]),
  ]);
  const legible = (all: readonly string[]) => [
    ...new Set(all.map((color) => readable(color, background, 3))),
  ];
  const candidates = legible([...own, ...shades, text]).map((color) => {
    const sights = seen(color);
    const [, a, b] = sights[0] as [number, number, number];
    return { color, sights, grey: Math.hypot(a, b) < 0.04, distance: 1, eye: 1 };
  });
  const colors: string[] = [];
  const add = (color: string) => {
    colors.push(color);
    const sights = seen(color);
    for (const other of candidates) {
      other.distance = Math.min(other.distance, apart(other.sights, sights));
      // The first sight is the ordinary one.
      other.eye = Math.min(other.eye, far(other.sights[0] as number[], sights[0] as number[]));
    }
  };
  for (const color of first.slice(0, count)) add(color);
  // In their order.
  for (const mine of candidates.slice(0, legible(own).length))
    if (colors.length < count && !mine.grey && mine.distance >= CATEGORY) add(mine.color);
  while (colors.length < count) {
    const clear = candidates.filter(({ distance }) => distance >= CATEGORY);
    const hues = clear.filter(({ grey }) => !grey);
    // Among those that nobody confuses, the most different for most people. Without any, the least confused.
    const best =
      clear.length > 0
        ? (hues.length > 0 ? hues : clear).reduce((a, b) => (b.eye > a.eye ? b : a))
        : candidates.reduce((a, b) => (b.distance > a.distance ? b : a));
    add(best.color);
  }
  return colors;
}

/** The same theme, its ordered palettes without what is too pale for a line: they are spread over the rest. */
export function themeOfLines(theme: PageTheme): PageTheme {
  const { background } = theme.colors;
  const { sequential, diverging } = theme.palettes;
  const middle = readable(diverging[3] as string, background, 3);
  // From the dark end to the last place that is seen, and that is not taken for the colour that follows.
  const cut = (dark: readonly string[], count: number, next?: string) => {
    const places = Array.from({ length: (dark.length - 1) * 20 + 1 }, (_, i) => i / 20);
    const hidden = places.findIndex((at) => {
      const color = along(dark, at);
      return contrastRatio(color, background) < 3 || (next && difference(color, next) < DISTINCT);
    });
    return spread(dark, count, hidden < 0 ? dark.length - 1 : Math.max(0, hidden - 1) / 20);
  };
  return {
    ...theme,
    palettes: {
      sequential: cut(sequential.toReversed(), 5).reverse(),
      diverging: [
        ...cut(diverging.slice(0, 4), 3, middle),
        middle,
        ...cut(diverging.slice(3).reverse(), 3, middle).reverse(),
      ],
    },
  };
}

/** The colours of ordered classes. Around a centre, `below` of them are under it. */
export function classColors(palette: Palette, below: number, above: number, theme: PageTheme): string[] {
  if (palette.kind !== 'diverging') return colorsOf(palette, below + above, theme);
  const { diverging } = theme.palettes;
  const all = palette.reversed ? diverging.toReversed() : diverging;
  // Each from its end to the centre.
  const [left, right] = [all.slice(0, 4), all.slice(3).reverse()];
  // To the centre, unless it is hardly lighter than the colour before it, as on lines.
  const end = (side: readonly string[]) =>
    luminance(side[3] as string) > luminance(side[2] as string) * 1.3 ? 3 : 2;
  if (above === 0) return spread(left, below, end(left));
  if (below === 0) return spread(right, above, end(right)).reverse();
  // Both stop as near to the centre as they can and still look different: 3 is the centre itself.
  const last = [2, 1.75, 1.5].find((at) => difference(along(left, at), along(right, at)) >= DISTINCT) ?? 2;
  // The same rank from the centre has the same strength on both sides.
  const count = Math.max(below, above);
  return [
    ...spread(left, count, last).slice(-below),
    ...spread(right, count, last).reverse().slice(0, above),
  ];
}

/** Colours that differ, from the lowest value to the highest, or from the first category to the last. */
export function colorsOf(palette: Palette, count: number, theme: PageTheme): string[] {
  if (palette.kind === 'series') return completed(theme.series.slice(0, 1), count, theme);
  if (palette.kind === 'sequential') {
    const { sequential } = theme.palettes;
    return spread(palette.reversed ? sequential.toReversed() : sequential, count);
  }
  if (palette.kind === 'custom') {
    const [only] = palette.colors as [string];
    if (palette.colors.length > 1 || count === 1) return spread(palette.colors, count);
    // From a tint to the colour, or from the colour to a shade: whichever is longer.
    return contrastRatio(only, '#ffffff') > contrastRatio(only, '#000000')
      ? spread([mix(only, '#ffffff', 0.85), only], count)
      : spread([only, mix(only, '#000000', 0.85)], count);
  }
  const half = Math.floor(count / 2);
  const middle = theme.palettes.diverging[3] as string;
  const colors = half === 0 ? [] : classColors(palette, half, half, theme);
  return count % 2 === 0 ? colors : colors.toSpliced(half, 0, middle);
}

/** Those of categories: by hand as they are, without the same twice, then others. */
export const categoryColors = (palette: Palette, count: number, theme: PageTheme): string[] =>
  palette.kind === 'custom'
    ? completed([...new Set(palette.colors.map((color) => color.toLowerCase()))], count, theme)
    : colorsOf({ kind: 'series' }, count, theme);

/** A grey of the theme that looks like none of these colours: the lightest, or for a line one that can be seen. */
export function neutralOf(colors: readonly string[], theme: PageTheme, line: boolean): string {
  const greys = [...theme.neutrals, '#ffffff', '#808080', '#000000'].map((grey) =>
    line ? readable(grey, theme.colors.background, 3) : grey,
  );
  const distances = greys.map((grey) => (colors.length ? closest(grey, colors) : 1));
  const first = distances.findIndex((distance) => distance >= DISTINCT);
  return greys[first < 0 ? distances.indexOf(Math.max(...distances)) : first] as string;
}
