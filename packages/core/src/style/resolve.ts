import type { LayerFacts } from '../map/index.ts';
import {
  contrastRatio,
  MAX_CATEGORIES,
  MAX_CLASSES,
  type MapSymbol,
  type PageTheme,
  type Palette,
  type Renderer,
  type StyleSpec,
  type VisualVariable,
} from '../schema/index.ts';
import {
  categoryColors,
  classColors,
  colorsOf,
  hexOf,
  mix,
  neutralOf,
  rgbOf,
  themeOfLines,
} from './palette.ts';
import { roundLimits } from './round.ts';

export type StatisticsRequest = Pick<
  StyleSpec,
  'type' | 'field' | 'second' | 'normalise' | 'method' | 'classes'
>;
export type Statistics =
  // Nothing was asked, or every value is missing.
  | { kind: 'none' }
  // `limits`: between the classes only.
  | { kind: 'classes'; limits: readonly number[]; min: number; max: number }
  | { kind: 'range'; min: number; max: number }
  | { kind: 'two-ranges'; size: { min: number; max: number }; color: { min: number; max: number } }
  // The missing ones may be there, as a server writes them: nothing, spaces, `<Null>` or `null`.
  | { kind: 'values'; values: readonly { value: string | number; count: number }[] }
  | { kind: 'dots'; perDot: number }
  | { kind: 'heat'; radius: number; maxDensity: number };

/** Why this style cannot draw this layer. */
export class StyleRefusal extends Error {
  readonly reason: 'geometry' | 'field' | 'negative' | 'statistics';
  constructor(reason: StyleRefusal['reason']) {
    super(`this style cannot be drawn: ${reason}`);
    this.name = 'StyleRefusal';
    this.reason = reason;
  }
}

const NORMALISED = ['classes', 'gradient', 'size', 'color-size'];
/** For `color-size`, `normalise` divides the colour, `second`: the size stays the amount. */
export const needsOf = (spec: StyleSpec): StatisticsRequest => ({
  type: spec.type,
  field: spec.field,
  second: spec.second,
  normalise: NORMALISED.includes(spec.type) ? spec.normalise : null,
  method: spec.method,
  classes: spec.classes,
});

/** What is ordered never takes the colours of categories. */
export const orderedPalette = (palette: Palette): Palette =>
  palette.kind === 'series' ? { kind: 'sequential', reversed: false } : palette;

/** The theme that gives the colours of this style. An ordered scale on lines leaves its pale end. */
export const themeFor = (
  { type }: StyleSpec,
  geometry: LayerFacts['geometry'],
  theme: PageTheme,
): PageTheme =>
  geometry === 'line' && (type === 'classes' || type === 'gradient' || type === 'color-size')
    ? themeOfLines(theme)
    : theme;

const MISSING = 'Non disponible';
const OTHERS = 'Autres';
// The widest integer that a double holds: the end of a class that has none.
const OPEN = Number.MAX_SAFE_INTEGER;
const DOT_SIZE = 1;

type Pen = { spec: StyleSpec; theme: PageTheme; geometry: NonNullable<LayerFacts['geometry']> };
type Rgba = [number, number, number, number];
const inked = ({ spec }: Pen, hex: string): Rgba => [...rgbOf(hex), Math.round(spec.opacity * 255)];

/** The colour of the outlines: that of the author, or the lightest of the theme that can be seen on the page. */
export function outlineColor({ outline, opacity }: StyleSpec, { colors }: PageTheme): string {
  const visible = (color: string) =>
    contrastRatio(mix(colors.background, color, opacity), colors.background) >= 3;
  return outline?.color ?? [colors.line, colors.muted].find(visible) ?? colors.text;
}
const lineOf = (pen: Pen, hex: string, width: number) =>
  ({ type: 'esriSLS', style: 'esriSLSSolid', color: inked(pen, hex), width }) as const;
const outlineOf = (pen: Pen) =>
  pen.spec.outline && {
    outline: lineOf(pen, outlineColor(pen.spec, pen.theme), pen.spec.outline.width),
  };
const markerOf = (pen: Pen, hex: string, size: number): MapSymbol => ({
  type: 'esriSMS',
  style: 'esriSMSCircle',
  color: inked(pen, hex),
  size,
  ...outlineOf(pen),
});
const fillOf = (pen: Pen, hex: string | null): Extract<MapSymbol, { type: 'esriSFS' }> => ({
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color: hex === null ? null : inked(pen, hex),
  ...outlineOf(pen),
});
// Of one size, the smallest of the style.
function symbolOf(pen: Pen, hex: string): MapSymbol {
  if (pen.geometry === 'polygon') return fillOf(pen, hex);
  const { min } = pen.spec.size;
  return pen.geometry === 'line' ? lineOf(pen, hex, min) : markerOf(pen, hex, min);
}

// What no class holds. The colours are those that it must not look like.
const neutral = (pen: Pen, colors: readonly string[]) =>
  neutralOf(colors, pen.theme, pen.geometry === 'line');
const missing = (pen: Pen, colors: readonly string[]) => ({
  defaultSymbol: symbolOf(pen, neutral(pen, colors)),
  defaultLabel: MISSING,
});
const nothing = (pen: Pen): Renderer => ({
  type: 'simple',
  symbol: symbolOf(pen, neutral(pen, [])),
  label: MISSING,
});

// Null: every value is missing. A database may write « no value » as the lowest number that it has.
function rangeOf({ min, max }: { min: number; max: number }) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min > max || Math.max(Math.abs(min), Math.abs(max)) > 1e30) throw new StyleRefusal('statistics');
  return { min: tidy(min), max: tidy(max) };
}
// The noise of a computation is zero, and there is one zero only.
const tidy = (value: number) => (Math.abs(value) < 1e-20 ? 0 : value);

const byField = ({ normalise }: StyleSpec) => normalise && { normalizationField: normalise.field };
const ratio = (spec: StyleSpec) =>
  spec.normalise && ({ normalizationType: 'esriNormalizeByField', ...byField(spec) } as const);

function classLimits(spec: StyleSpec, read: readonly number[], min: number, max: number) {
  const manual = spec.method === 'manual';
  // Two editions with the same limits: one of them may leave a class empty.
  const [low, high] = manual && spec.breaks === 'fixed' ? [-OPEN, OPEN] : [min, max];
  const inside = (limit: number) => limit >= low && limit < high;
  let limits = [...new Set((manual ? (spec.limits ?? []) : read).map(tidy))]
    .filter(inside)
    .sort((a, b) => a - b);
  if (!manual) {
    // The standard deviation decides alone how many classes there are. Those of the ends are merged.
    const extra = Math.max(0, limits.length - (MAX_CLASSES - 1));
    limits = limits.slice(Math.ceil(extra / 2), limits.length - Math.floor(extra / 2));
    limits = roundLimits(limits, min, max);
  }
  if (spec.palette.kind !== 'diverging') return { limits, below: limits.length + 1 };
  const center = tidy(spec.palette.center);
  if (!limits.includes(center)) {
    // A value on a limit is below it: the only value, on the centre, too.
    if (center >= high) return { limits, below: limits.length + 1 };
    if (center <= low) return { limits, below: 0 };
    // It takes the place of the nearest limit, for as many classes. Those written by hand stay, if there is room.
    if (!manual || limits.length === MAX_CLASSES - 1) {
      const far = limits.map((limit) => Math.abs(limit - center));
      limits = limits.toSpliced(far.indexOf(Math.min(...far)), 1);
    }
    limits = [...limits, center].sort((a, b) => a - b);
  }
  return { limits, below: limits.indexOf(center) + 1 };
}

function drawClasses(pen: Pen, field: string, statistics: Statistics): Renderer {
  if (statistics.kind !== 'classes') throw new StyleRefusal('statistics');
  const range = rangeOf(statistics);
  if (!range) return nothing(pen);
  const { spec, theme } = pen;
  const { limits, below } = classLimits(
    spec,
    statistics.limits.filter(Number.isFinite),
    range.min,
    range.max,
  );
  const colors = classColors(orderedPalette(spec.palette), below, limits.length + 1 - below, theme);
  // Open on both sides: a feature that comes after the statistics has a value, and is not drawn as missing.
  const ends = [...limits, Math.max(OPEN, range.max)];
  return {
    ...{ type: 'classBreaks', field, ...ratio(spec), minValue: Math.min(-OPEN, range.min) },
    classBreakInfos: ends.map((classMaxValue, i) => ({
      classMaxValue,
      symbol: symbolOf(pen, colors[i] as string),
    })),
    ...missing(pen, colors),
  };
}

type Range = { min: number; max: number };
type Variable<T extends VisualVariable['type']> = Extract<VisualVariable, { type: T }>;
// Null: one value only, which has one colour.
function colorStops(pen: Pen, { min, max }: Range): Variable<'colorInfo'>['stops'] | null {
  if (min === max) return null;
  const palette = orderedPalette(pen.spec.palette);
  const between = (from: number, to: number, colors: readonly string[]) =>
    colors.map((hex, i) => ({
      value: tidy(from + ((to - from) * i) / (colors.length - 1)),
      color: inked(pen, hex),
    }));
  if (palette.kind !== 'diverging') {
    // The SDK reads eight stops, and no more.
    const count = palette.kind === 'custom' && palette.colors.length > 1 ? palette.colors.length : 5;
    return between(min, max, colorsOf(palette, Math.min(count, 8), pen.theme));
  }
  const { center } = palette;
  if (center <= min) return between(min, max, classColors(palette, 0, 4, pen.theme));
  if (center >= max) return between(min, max, classColors(palette, 4, 0, pen.theme));
  // As far on both sides: two values at the same distance from the centre have colours as strong.
  const far = Math.max(center - min, max - center);
  return between(center - far, center + far, colorsOf(palette, 7, pen.theme));
}
// Shares of the largest size. Between two of them the SDK draws a straight line: the width is then 4.1 % too small
// at most, above 0.1 % of the highest value. It keeps eight stops, and no more.
const SIZES = [0, 0.0316, 0.0562, 0.1, 0.178, 0.316, 0.562, 1];
function sizeStops({ spec, geometry }: Pen, { min, max }: Range): Variable<'sizeInfo'>['stops'] {
  if (min < 0) throw new StyleRefusal('negative');
  const highest = max || 1;
  // Of a line, the width: its length does not come from the value.
  if (geometry === 'line')
    return [
      { value: 0, size: 0 },
      { value: highest, size: spec.size.max },
    ];
  return SIZES.map((share) => ({ value: tidy(highest * share ** 2), size: share * spec.size.max }));
}

// One class that holds every value, so that a missing one is drawn apart. The variables do the rest.
function drawVariables(pen: Pen, field: string, statistics: Statistics): Renderer {
  const { spec, theme, geometry } = pen;
  const read = spec.type === 'color-size' && statistics.kind === 'two-ranges' ? statistics : null;
  if (!read && (spec.type === 'color-size' || statistics.kind !== 'range'))
    throw new StyleRefusal('statistics');
  const main = rangeOf(read ? read.size : (statistics as Range));
  if (!main) return nothing(pen);
  const tint = read ? rangeOf(read.color) : spec.type === 'gradient' ? main : null;
  const sizes = spec.type === 'gradient' ? null : sizeStops(pen, main);
  const stops = tint && colorStops(pen, tint);
  const single = tint ? colorOfOne(spec.palette, tint.min, theme) : plain(spec.palette, theme);
  const grey = neutral(pen, stops ? stops.map(({ color }) => hexOf(color)) : [single]);
  // Under the variable of colour, that of the features that have no value for it.
  const color = stops || (read && !tint) ? grey : single;
  const { max } = spec.size;
  const sized = geometry === 'line' ? lineOf(pen, color, max) : markerOf(pen, color, max);
  const visualVariables: VisualVariable[] = [
    ...(stops ? [{ type: 'colorInfo' as const, field: spec.second ?? field, ...byField(spec), stops }] : []),
    ...(sizes ? [{ type: 'sizeInfo' as const, field, ...(read ? null : byField(spec)), stops: sizes }] : []),
  ];
  return {
    ...{ type: 'classBreaks', field, ...(read ? null : ratio(spec)), minValue: Math.min(-OPEN, main.min) },
    classBreakInfos: [
      { classMaxValue: Math.max(OPEN, main.max), symbol: sizes ? sized : symbolOf(pen, color) },
    ],
    ...{ defaultSymbol: symbolOf(pen, grey), defaultLabel: MISSING },
    ...(sizes && geometry === 'polygon' && { backgroundFillSymbol: fillOf(pen, null) }),
    ...(visualVariables.length > 0 && { visualVariables }),
  };
}
const oneWay = (palette: Palette): Palette =>
  palette.kind === 'diverging' ? { kind: 'sequential', reversed: palette.reversed } : palette;
/** The only colour of a style. */
export const plain = (palette: Palette, theme: PageTheme): string =>
  colorsOf(oneWay(palette), 1, theme)[0] as string;
function colorOfOne(palette: Palette, value: number, theme: PageTheme): string {
  const below = palette.kind === 'diverging' && value <= palette.center ? 1 : 0;
  return classColors(orderedPalette(palette), below, 1 - below, theme)[0] as string;
}

const NO_VALUE = /^(<null>|null|)$/i;
const alphabet = new Intl.Collator('fr');
function drawCategories(pen: Pen, field: string, statistics: Statistics): Renderer {
  if (statistics.kind !== 'values' && statistics.kind !== 'none') throw new StyleRefusal('statistics');
  const counts = new Map<string, number>();
  let some = false;
  for (const { value, count } of statistics.kind === 'none' ? [] : statistics.values) {
    const text = String(value);
    if (Number.isNaN(value) || NO_VALUE.test(text.trim())) some ||= count > 0;
    else counts.set(text, (counts.get(text) ?? 0) + count);
  }
  const all = [...counts].sort(
    ([a, many], [b, less]) => less - many || alphabet.compare(a, b) || (a < b ? -1 : 1),
  );
  // One entry is for the others. The schema takes no longer value.
  const kept = all.filter(([value]) => value.length <= 500).slice(0, MAX_CATEGORIES - 1);
  const colors = categoryColors(pen.spec.palette, kept.length, pen.theme);
  return {
    type: 'uniqueValue',
    field1: field,
    uniqueValueInfos: kept.map(([value], i) => ({
      value,
      label: value.slice(0, 200),
      symbol: symbolOf(pen, colors[i] as string),
    })),
    ...missing(pen, colors),
    // A value that appears later takes this symbol too.
    ...(all.length > 0 && {
      defaultLabel:
        kept.length === all.length ? 'Autre ou non disponible' : some ? 'Autres ou non disponible' : OTHERS,
    }),
  };
}

function drawDots(pen: Pen, field: string, statistics: Statistics): Renderer {
  if (statistics.kind !== 'dots' || !(statistics.perDot > 1e-20 && statistics.perDot < 1e30))
    throw new StyleRefusal('statistics');
  return {
    type: 'dotDensity',
    attributes: [{ field, color: inked(pen, plain(pen.spec.palette, pen.theme)) }],
    ...outlineOf(pen),
    dotValue: Number(statistics.perDot.toPrecision(2)),
    dotSize: DOT_SIZE,
    // The dots are at the same places on the screen and on paper.
    seed: 1,
  };
}

/** From few to many: a density has no centre. */
export const heatColors = (palette: Palette, theme: PageTheme): string[] =>
  colorsOf(orderedPalette(oneWay(palette)), 5, theme);
function drawHeat(pen: Pen, statistics: Statistics): Renderer {
  if (statistics.kind !== 'heat') throw new StyleRefusal('statistics');
  const { radius, maxDensity } = statistics;
  if (maxDensity === 0) return nothing(pen);
  if (!(radius > 0 && radius <= 500 && maxDensity > 1e-20 && maxDensity < 1e30))
    throw new StyleRefusal('statistics');
  const colors = heatColors(pen.spec.palette, pen.theme);
  return {
    type: 'heatmap',
    ...(pen.spec.field && { field: pen.spec.field }),
    ...{ radius, minDensity: 0, maxDensity },
    colorStops: [
      { ratio: 0, color: [...rgbOf(colors[0] as string), 0] },
      ...colors.map((hex, i) => ({ ratio: (i + 1) / colors.length, color: inked(pen, hex) })),
    ],
  };
}

/**
 * The drawing of this style. The same input always gives the same one. Throws a `StyleRefusal`.
 * It never sees the features: a centre, or limits by hand, can leave a class without any. Who has them counts them,
 * with the limits of the drawing and not those of the statistics.
 */
export function resolve(
  spec: StyleSpec,
  statistics: Statistics,
  layer: Pick<LayerFacts, 'geometry' | 'fields'>,
  theme: PageTheme,
): Renderer {
  const { type, field } = spec;
  const { geometry } = layer;
  const only = { 'dot-density': 'polygon', heatmap: 'point' }[type as string] ?? geometry;
  if (!geometry || geometry !== only) throw new StyleRefusal('geometry');
  const pen: Pen = { spec, theme: themeFor(spec, geometry, theme), geometry };
  if (type === 'single') return { type: 'simple', symbol: symbolOf(pen, plain(spec.palette, theme)) };
  if (!field && type !== 'heatmap') throw new StyleRefusal('field');
  if (field && type === 'categories') return drawCategories(pen, field, statistics);
  const numbers = [field, spec.second, needsOf(spec).normalise?.field];
  if (layer.fields.some(({ name, kind }) => kind !== 'number' && numbers.includes(name)))
    throw new StyleRefusal('field');
  if (statistics.kind === 'none') return nothing(pen);
  if (!field || type === 'heatmap') return drawHeat(pen, statistics);
  if (type === 'dot-density') return drawDots(pen, field, statistics);
  return type === 'classes' ? drawClasses(pen, field, statistics) : drawVariables(pen, field, statistics);
}
