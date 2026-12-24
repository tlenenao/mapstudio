import { expect, test } from 'vitest';
import {
  contrastRatio,
  DEFAULT_THEME,
  luminance,
  type MapSymbol,
  type PageTheme,
  type Renderer,
  rendererSchema,
  type StyleSpec,
  styleSpecSchema,
  styleTypeSchema,
} from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { needsOf, neutralSpec, resolve, type Statistics, StyleRefusal } from './index.ts';
import { difference } from './palette.ts';
import { LINES, POINTS, randomOf, ZONES } from './testing.ts';

const THEMES = [DEFAULT_THEME, ...SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme)];
// The end of a class that has none.
const OPEN = Number.MAX_SAFE_INTEGER;
const CLASSES: StyleSpec = { ...neutralSpec('classes'), field: 'rate' };
const CATEGORIES: StyleSpec = { ...neutralSpec('categories'), field: 'name' };
const FIVE: Statistics = { kind: 'classes', limits: [10, 20, 30, 40], min: 1, max: 50 };
const around = (center: number, change: Partial<StyleSpec> = {}): StyleSpec => ({
  ...CLASSES,
  palette: { kind: 'diverging', reversed: false, center },
  ...change,
});
type Of<T extends Renderer['type']> = Extract<Renderer, { type: T }>;
/** The drawing, which must be the wanted kind and pass its schema as it is. */
function draw<T extends Renderer['type']>(
  type: T,
  spec: StyleSpec,
  statistics: Statistics,
  layer = ZONES,
  theme = DEFAULT_THEME,
): Of<T> {
  expect(styleSpecSchema.parse(spec)).toEqual(spec);
  const renderer = resolve(spec, statistics, layer, theme);
  expect(rendererSchema.parse(renderer)).toEqual(renderer);
  expect(renderer.type).toBe(type);
  return renderer as Of<T>;
}
const hexOf = (color: readonly number[] | null) =>
  `#${(color ?? [])
    .slice(0, 3)
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
const ends = (renderer: Of<'classBreaks'>) => renderer.classBreakInfos.map((info) => info.classMaxValue);
const fills = (renderer: Of<'classBreaks'>) =>
  renderer.classBreakInfos.map(({ symbol }) => hexOf(symbol.color));
// As the SDK reads it: the first class whose end is not passed.
const classOf = (renderer: Of<'classBreaks'>, value: number) =>
  value < (renderer.minValue ?? 0) ? -1 : ends(renderer).findIndex((end) => value <= end);
const alphas = (value: unknown): number[] =>
  Array.isArray(value) && value.length === 4 && value.every((item) => typeof item === 'number')
    ? [value[3] as number]
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(alphas)
      : [];
const values = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ value: `v${i}`, count: 100 - i }));

test('classes keep their limits, and the colours of the theme from light to dark', () => {
  const renderer = draw(
    'classBreaks',
    { ...CLASSES, classes: 4 },
    { kind: 'classes', limits: [10.02, 19.97, 40.4], min: 1.5, max: 81 },
  );
  expect(ends(renderer)).toEqual([10.1, 20, 40.4, OPEN]);
  const shades = fills(renderer).map(luminance);
  expect(shades).toEqual(shades.toSorted((a, b) => b - a));
});

test('a value that is missing is drawn apart, and named', () => {
  const renderer = draw('classBreaks', CLASSES, FIVE);
  expect(renderer.defaultLabel).toBe('Non disponible');
  expect(fills(renderer)).not.toContain(hexOf(renderer.defaultSymbol?.color ?? null));
});

test('all values are missing: no class, one neutral symbol', () => {
  const empty: Statistics[] = [
    { kind: 'none' },
    { kind: 'classes', limits: [], min: Number.NaN, max: Number.NaN },
  ];
  for (const statistics of empty) expect(draw('simple', CLASSES, statistics).label).toBe('Non disponible');
  expect(draw('uniqueValue', CATEGORIES, { kind: 'values', values: [] }).uniqueValueInfos).toEqual([]);
});

test('limits that say the same make fewer classes, never an empty one', () => {
  const same = draw('classBreaks', CLASSES, { kind: 'classes', limits: [0, 0, 3, 9], min: 0, max: 9 });
  // The first holds the zeros alone.
  expect(ends(same)).toEqual([0, 3, OPEN]);
  const one = draw('classBreaks', CLASSES, { kind: 'classes', limits: [7, 7, 7, 7], min: 7, max: 7 });
  expect(ends(one)).toEqual([OPEN]);
});

test('limits by hand are never rounded', () => {
  const spec: StyleSpec = { ...CLASSES, method: 'manual', classes: 3, limits: [10.123_456, 20.5] };
  expect(ends(draw('classBreaks', spec, FIVE))).toEqual([10.123_456, 20.5, OPEN]);
  // Out of the values: an empty class, unless two editions must stay comparable.
  const low: Statistics = { kind: 'classes', limits: [], min: 1, max: 15 };
  expect(ends(draw('classBreaks', spec, low))).toEqual([10.123_456, OPEN]);
  expect(ends(draw('classBreaks', { ...spec, breaks: 'fixed' }, low)).slice(0, 2)).toEqual([
    10.123_456, 20.5,
  ]);
});

test('a value beyond those that were read has a class: it is never said to be missing', () => {
  const normalise = { by: 'field', field: 'people' } as const;
  for (const change of [{}, { breaks: 'fixed' as const }, { normalise }]) {
    const renderer = draw('classBreaks', { ...CLASSES, ...change }, FIVE);
    expect([-500, 0.99, 50.000_001, 5000].map((value) => classOf(renderer, value))).toEqual([0, 0, 4, 4]);
  }
  expect(draw('classBreaks', { ...CLASSES, normalise }, FIVE)).toMatchObject({
    normalizationType: 'esriNormalizeByField',
    normalizationField: 'people',
  });
});

test('a method that ignores the count of classes cannot give more than seven', () => {
  const limits = [10, 20, 30, 40, 50, 60, 70, 80];
  const spec: StyleSpec = { ...CLASSES, method: 'standard-deviation' };
  expect(ends(draw('classBreaks', spec, { kind: 'classes', limits, min: 0, max: 100 }))).toEqual([
    20,
    30,
    40,
    50,
    60,
    70,
    OPEN,
  ]);
});

test('the centre of a diverging palette becomes a limit', () => {
  const statistics: Statistics = { kind: 'classes', limits: [-20, -4, 11, 30], min: -50, max: 50 };
  const renderer = draw('classBreaks', around(0), statistics);
  expect(ends(renderer)).toEqual([-20, 0, 11, 30, OPEN]);
  const levels = fills(renderer).map(luminance);
  // The lightest are on each side of the centre.
  expect(
    levels
      .toSorted((a, b) => b - a)
      .slice(0, 2)
      .sort(),
  ).toEqual([levels[1], levels[2]].sort());
  // Limits by hand all stay.
  const manual = around(0, { method: 'manual', classes: 3, limits: [-7, 8] });
  expect(ends(draw('classBreaks', manual, statistics))).toEqual([-7, 0, 8, OPEN]);
  // One class only, on both sides of the centre.
  const single: Statistics = { ...statistics, limits: [] };
  expect(ends(draw('classBreaks', around(0), single))).toEqual([0, OPEN]);
});

test('all the values on one side of the centre take one half of the palette', () => {
  const warm = (hex: string) => Number.parseInt(hex.slice(1, 3), 16) > Number.parseInt(hex.slice(5), 16);
  expect(fills(draw('classBreaks', around(100), FIVE)).filter(warm).length).toBeGreaterThanOrEqual(4);
  const above = fills(draw('classBreaks', around(-100), FIVE));
  expect(above.filter(warm)).toEqual([]);
  expect(above.map(luminance)).toEqual(above.map(luminance).toSorted((a, b) => b - a));
});

test('one value only, on the centre: the same colour in classes and in a gradient, that of the side below', () => {
  const one: Statistics = { kind: 'classes', limits: [5, 5], min: 5, max: 5 };
  const classes = draw('classBreaks', around(5), one);
  expect(ends(classes)).toEqual([OPEN]);
  const gradient = around(5, { type: 'gradient' });
  expect(fills(draw('classBreaks', gradient, { kind: 'range', min: 5, max: 5 }))).toEqual(fills(classes));
  expect(fills(draw('classBreaks', around(6), one))).toEqual(fills(classes));
  expect(fills(draw('classBreaks', around(4), one))).not.toEqual(fills(classes));
});

test('nine categories, then the others, by count and by name', () => {
  const nine = draw('uniqueValue', CATEGORIES, { kind: 'values', values: values(9) }, POINTS);
  expect(nine.uniqueValueInfos).toHaveLength(9);
  expect(nine.defaultLabel).not.toBe('Autres');
  expect(nine.defaultSymbol).toBeTruthy();
  for (const count of [10, 14]) {
    const more = draw('uniqueValue', CATEGORIES, { kind: 'values', values: values(count) }, POINTS);
    expect(more.uniqueValueInfos.map(({ value }) => value)).toEqual(values(9).map(({ value }) => value));
    expect(more.defaultLabel).toBe('Autres');
    const colors = more.uniqueValueInfos.map(({ symbol }) => hexOf(symbol.color));
    expect(new Set([...colors, hexOf(more.defaultSymbol?.color ?? null)]).size).toBe(10);
  }
  const equal = ['é', 'z', 'a', 'e'].map((value) => ({ value, count: 1 }));
  const read = (all: typeof equal) =>
    draw('uniqueValue', CATEGORIES, { kind: 'values', values: all }).uniqueValueInfos.map(
      ({ value }) => value,
    );
  expect(read(equal)).toEqual(['a', 'e', 'é', 'z']);
  expect(read(equal.toReversed())).toEqual(read(equal));
});

test('strange categories: the same as text, empty, too long', () => {
  const statistics: Statistics = {
    kind: 'values',
    values: [
      { value: 1, count: 2 },
      { value: '1', count: 3 },
      { value: '', count: 50 },
      { value: ' ', count: 50 },
      { value: Number.NaN, count: 50 },
      { value: 'x'.repeat(300), count: 4 },
      { value: 'y'.repeat(501), count: 40 },
    ],
  };
  const renderer = draw('uniqueValue', CATEGORIES, statistics);
  expect(renderer.uniqueValueInfos.map(({ value }) => value.length)).toEqual([1, 300]);
  // One value is not in the list, and others are missing.
  expect(renderer.defaultLabel).toBe('Autres ou non disponible');
});

test('« no value », as a server writes it, is no category', () => {
  const missing = ['<Null>', 'null', ' NULL ', ''].map((value) => ({ value, count: 90 }));
  const read = (all: { value: string; count: number }[]) =>
    draw('uniqueValue', CATEGORIES, { kind: 'values', values: all });
  const few = read([...missing, ...values(3)]);
  expect(few.uniqueValueInfos.map(({ value }) => value)).toEqual(['v0', 'v1', 'v2']);
  expect(few.defaultLabel).toBe('Autre ou non disponible');
  expect(read([...missing, ...values(10)]).defaultLabel).toBe('Autres ou non disponible');
  expect(read(values(10)).defaultLabel).toBe('Autres');
  expect(read(missing).defaultLabel).toBe('Non disponible');
  // A word that only holds it is a value.
  expect(read([{ value: 'nullement', count: 1 }]).uniqueValueInfos).toHaveLength(1);
});

test('40 % of opacity is in every colour, outline included', () => {
  for (const type of styleTypeSchema.options) {
    const [layer, statistics] = CASES[type];
    const spec = { ...specOf(type), opacity: 0.4 };
    const found = alphas(resolve(spec, statistics, layer, DEFAULT_THEME));
    expect(found.length).toBeGreaterThan(0);
    // A heat map starts from nothing.
    expect(new Set(found)).toEqual(new Set(type === 'heatmap' ? [0, 102] : [102]));
  }
});

const RANGE: Statistics = { kind: 'range', min: 2, max: 400 };
const CASES: Record<StyleSpec['type'], [typeof ZONES, Statistics]> = {
  single: [ZONES, { kind: 'none' }],
  categories: [ZONES, { kind: 'values', values: values(4) }],
  classes: [ZONES, FIVE],
  gradient: [ZONES, RANGE],
  size: [ZONES, RANGE],
  'color-size': [ZONES, { kind: 'two-ranges', size: { min: 0, max: 400 }, color: { min: 1, max: 9 } }],
  'dot-density': [ZONES, { kind: 'dots', perDot: 137.4 }],
  heatmap: [POINTS, { kind: 'heat', radius: 12, maxDensity: 3.2 }],
};
const specOf = (type: StyleSpec['type']): StyleSpec => ({
  ...neutralSpec(type),
  field: type === 'single' || type === 'heatmap' ? null : type === 'categories' ? 'name' : 'repairs',
  second: type === 'color-size' ? 'rate' : null,
});
test.each(
  styleTypeSchema.options.flatMap((type) => [POINTS, LINES, ZONES].map((layer) => [type, layer] as const)),
)('%s on %o: a valid drawing with the symbols of its geometry, or a refusal', (type, layer) => {
  const refused = (type === 'dot-density' && layer !== ZONES) || (type === 'heatmap' && layer !== POINTS);
  const sized = type === 'size' || type === 'color-size';
  const kind = { point: 'esriSMS', line: 'esriSLS', polygon: sized ? 'esriSMS' : 'esriSFS' };
  for (const theme of THEMES) {
    const make = () => resolve(specOf(type), CASES[type][1], layer, theme);
    if (refused) {
      expect(make).toThrow(expect.objectContaining({ reason: 'geometry' }));
      continue;
    }
    const renderer = make();
    expect(rendererSchema.parse(renderer)).toEqual(renderer);
    expect(resolve(specOf(type), CASES[type][1], layer, theme)).toEqual(renderer);
    const symbols: MapSymbol[] =
      renderer.type === 'simple'
        ? [renderer.symbol]
        : renderer.type === 'classBreaks'
          ? renderer.classBreakInfos.map(({ symbol }) => symbol)
          : renderer.type === 'uniqueValue'
            ? renderer.uniqueValueInfos.map(({ symbol }) => symbol)
            : [];
    for (const symbol of symbols) expect(symbol.type).toBe(kind[layer.geometry as 'point']);
  }
});

test.each<[string, StyleSpec, Statistics, typeof ZONES, StyleRefusal['reason']]>([
  ['a layer without geometry', CLASSES, FIVE, { ...ZONES, geometry: null }, 'geometry'],
  ['classes of a text', { ...CLASSES, field: 'name' }, FIVE, ZONES, 'field'],
  ['a size for a date', { ...specOf('size'), field: 'opened' }, RANGE, ZONES, 'field'],
  ['a size for a loss', specOf('size'), { kind: 'range', min: -1, max: 5 }, ZONES, 'negative'],
  [
    'two variables, with a loss',
    specOf('color-size'),
    { kind: 'two-ranges', size: { min: -1, max: 5 }, color: { min: 0, max: 1 } },
    ZONES,
    'negative',
  ],
  ['the statistics of another style', CLASSES, RANGE, ZONES, 'statistics'],
  ['the mark of an old format for « no value »', CLASSES, { ...FIVE, min: -1.797e308 }, ZONES, 'statistics'],
  ['bounds the wrong way round', CLASSES, { ...FIVE, min: 60 }, ZONES, 'statistics'],
])('%s is refused by its name', (_, spec, statistics, layer, reason) => {
  expect(() => resolve(spec, statistics, layer, DEFAULT_THEME)).toThrow(StyleRefusal);
  expect(() => resolve(spec, statistics, layer, DEFAULT_THEME)).toThrow(expect.objectContaining({ reason }));
});

const variableOf = (renderer: Of<'classBreaks'>, type: 'sizeInfo' | 'colorInfo') => {
  const found = renderer.visualVariables?.find((variable) => variable.type === type);
  if (!found?.stops) throw new Error(`no ${type}`);
  return found;
};
// As the SDK reads it: straight lines between the stops.
const sizeOf = (stops: readonly { value: number; size: number }[], value: number) => {
  const next = stops.findIndex((stop) => stop.value >= value);
  const [a, b] = [stops[next - 1], stops[next]];
  if (!b) return stops.at(-1)?.size as number;
  return a ? a.size + ((value - a.value) / (b.value - a.value)) * (b.size - a.size) : b.size;
};
test('the area of a symbol follows its value, and zero draws nothing', () => {
  const renderer = draw('classBreaks', specOf('size'), RANGE);
  const { stops } = variableOf(renderer, 'sizeInfo') as { stops: { value: number; size: number }[] };
  // The SDK keeps eight.
  expect(stops.length).toBeLessThanOrEqual(8);
  expect(stops[0]).toEqual({ value: 0, size: 0 });
  expect(stops.at(-1)).toEqual({ value: 400, size: 30 });
  for (let value = 0.4; value <= 400; value += 0.1) {
    const exact = 30 * Math.sqrt(value / 400);
    expect(Math.abs(sizeOf(stops, value) / exact - 1)).toBeLessThan(0.045);
  }
  expect(renderer.backgroundFillSymbol).toMatchObject({ color: null, outline: { type: 'esriSLS' } });
});
test('the width of a line follows its value', () => {
  const renderer = draw('classBreaks', specOf('size'), RANGE, LINES);
  expect(variableOf(renderer, 'sizeInfo').stops).toEqual([
    { value: 0, size: 0 },
    { value: 400, size: 30 },
  ]);
  expect(renderer.backgroundFillSymbol).toBeUndefined();
});
test('nothing but zeros draws nothing, and does not fail', () => {
  const { stops } = variableOf(
    draw('classBreaks', specOf('size'), { kind: 'range', min: 0, max: 0 }),
    'sizeInfo',
  ) as { stops: { value: number; size: number }[] };
  expect(sizeOf(stops, 0)).toBe(0);
});

test('a gradient goes from the lowest to the highest value, its centre in the middle colour', () => {
  const plain = variableOf(draw('classBreaks', specOf('gradient'), RANGE), 'colorInfo').stops ?? [];
  expect([plain[0]?.value, plain.at(-1)?.value]).toEqual([2, 400]);
  const spec = { ...specOf('gradient'), palette: around(0).palette };
  const both = draw('classBreaks', spec, { kind: 'range', min: -10, max: 40 });
  const stops = (variableOf(both, 'colorInfo').stops ?? []) as { value: number; color: number[] }[];
  // Two values as far from the centre have colours as strong.
  expect(stops.map(({ value }) => Math.round(value))).toEqual([-40, -27, -13, 0, 13, 27, 40]);
  expect(hexOf(stops[3]?.color ?? null)).toBe(DEFAULT_THEME.palettes.diverging[3]);
  const half = draw('classBreaks', spec, { kind: 'range', min: 10, max: 40 });
  expect(variableOf(half, 'colorInfo').stops?.length).toBe(4);
  const one = draw('classBreaks', spec, { kind: 'range', min: 5, max: 5 });
  expect([ends(one).length, one.visualVariables]).toEqual([1, undefined]);
});

test('two variables: the amount in the size, the ratio in the colour', () => {
  const spec: StyleSpec = {
    ...specOf('color-size'),
    second: 'repairs',
    normalise: { by: 'field', field: 'people' },
  };
  const renderer = draw('classBreaks', spec, CASES['color-size'][1]);
  expect(variableOf(renderer, 'sizeInfo').normalizationField).toBeUndefined();
  expect(variableOf(renderer, 'colorInfo').normalizationField).toBe('people');
  const plain = draw('classBreaks', specOf('color-size'), CASES['color-size'][1]);
  expect(variableOf(plain, 'sizeInfo').field).toBe('repairs');
  expect(variableOf(plain, 'colorInfo').field).toBe('rate');
  expect(renderer.normalizationField).toBeUndefined();
  // No colour to give: that of no value.
  expect(renderer.classBreakInfos[0]?.symbol.color).toEqual(renderer.defaultSymbol?.color);
});

test('two variables, and no value at all for the colour: sizes in the neutral colour', () => {
  const none = { min: Number.NaN, max: Number.NaN };
  const renderer = draw('classBreaks', specOf('color-size'), {
    kind: 'two-ranges',
    size: { min: 0, max: 400 },
    color: none,
  });
  expect(renderer.visualVariables?.map(({ type }) => type)).toEqual(['sizeInfo']);
  expect(renderer.classBreakInfos[0]?.symbol.color).toEqual(renderer.defaultSymbol?.color);
});

test('the wrong palette for the data gives way to the right one', () => {
  const ordered = draw('classBreaks', { ...CLASSES, palette: { kind: 'series' } }, FIVE);
  expect(fills(ordered)).toEqual(DEFAULT_THEME.palettes.sequential);
  const kinds = { kind: 'values', values: values(3) } as const;
  const spec: StyleSpec = { ...CATEGORIES, palette: { kind: 'sequential', reversed: false } };
  expect(draw('uniqueValue', spec, kinds)).toEqual(draw('uniqueValue', CATEGORIES, kinds));
});

test('a heat map without any density, and one that cannot be', () => {
  const heat = (radius: number, maxDensity: number): Statistics => ({ kind: 'heat', radius, maxDensity });
  expect(draw('simple', specOf('heatmap'), heat(10, 0), POINTS).label).toBe('Non disponible');
  expect(() => resolve(specOf('heatmap'), heat(0, 3), POINTS, DEFAULT_THEME)).toThrow(StyleRefusal);
  const weighted = draw('heatmap', { ...specOf('heatmap'), field: 'repairs' }, heat(10, 3), POINTS);
  expect(weighted.field).toBe('repairs');
});

test('dots are worth a round number, at the same places each time', () => {
  const renderer = draw('dotDensity', specOf('dot-density'), { kind: 'dots', perDot: 137.4 });
  expect(renderer).toMatchObject({ dotValue: 140, seed: 1, attributes: [{ field: 'repairs' }] });
});

test('lines stay visible: what is neutral reaches 3:1 on the page', () => {
  for (const theme of THEMES) {
    const renderer = draw('classBreaks', CLASSES, FIVE, LINES, theme);
    const color = hexOf(renderer.defaultSymbol?.color ?? null);
    expect(contrastRatio(color, theme.colors.background)).toBeGreaterThanOrEqual(3);
    expect(fills(renderer)).not.toContain(color);
  }
});

test('an ordered scale on lines starts where it is seen on the page, and keeps its order', () => {
  const range = { min: 0, max: 100 };
  const palettes: StyleSpec['palette'][] = [
    { kind: 'sequential', reversed: false },
    { kind: 'sequential', reversed: true },
    ...[-1, 50, 101].map((center) => ({ kind: 'diverging' as const, reversed: false, center })),
  ];
  for (const theme of THEMES)
    for (const palette of palettes) {
      const check = (colors: string[], neutral: string) => {
        for (const color of colors)
          expect(contrastRatio(color, theme.colors.background), color).toBeGreaterThanOrEqual(3);
        expect(new Set([...colors, neutral]).size).toBe(colors.length + 1);
        const levels = colors.map(luminance);
        const lightest = levels.indexOf(Math.max(...levels));
        const [left, right] = [levels.slice(0, lightest), levels.slice(lightest)];
        expect(left).toEqual(left.toSorted((a, b) => a - b));
        expect(right).toEqual(right.toSorted((a, b) => b - a));
        // Up to five steps, each one is told from the next, for every sight.
        if (colors.length <= 5)
          for (const [i, color] of colors.slice(1).entries())
            expect(difference(color, colors[i] as string)).toBeGreaterThanOrEqual(0.04);
      };
      for (let classes = 2; classes <= 7; classes += 1) {
        const limits = Array.from({ length: classes - 1 }, (_, i) => ((i + 1) * 100) / classes);
        const spec = { ...CLASSES, classes, palette };
        const renderer = draw('classBreaks', spec, { kind: 'classes', limits, ...range }, LINES, theme);
        check(fills(renderer), hexOf(renderer.defaultSymbol?.color ?? null));
      }
      for (const type of ['gradient', 'color-size'] as const) {
        const statistics: Statistics =
          type === 'gradient'
            ? { kind: 'range', ...range }
            : { kind: 'two-ranges', size: range, color: range };
        const renderer = draw('classBreaks', { ...specOf(type), palette }, statistics, LINES, theme);
        const stops = (variableOf(renderer, 'colorInfo').stops ?? []) as { color: number[] }[];
        check(
          stops.map(({ color }) => hexOf(color)),
          hexOf(renderer.defaultSymbol?.color ?? null),
        );
      }
    }
  // Colours by hand stay as they are.
  const spec: StyleSpec = {
    ...CLASSES,
    classes: 2,
    palette: { kind: 'custom', colors: ['#eeeeee', '#000000'] },
  };
  const two: Statistics = { kind: 'classes', limits: [50], ...range };
  expect(fills(draw('classBreaks', spec, two, LINES))).toEqual(['#eeeeee', '#000000']);
});

test('what a style asks for is only what it reads', () => {
  const normalise = { by: 'field', field: 'people' } as const;
  expect(needsOf({ ...CLASSES, normalise })).toEqual({
    type: 'classes',
    field: 'rate',
    second: null,
    normalise,
    method: 'natural-breaks',
    classes: 5,
  });
  expect(needsOf({ ...specOf('dot-density'), normalise }).normalise).toBeNull();
});

test('random fields: every value has its class, no class is out of the values, no colour comes twice', () => {
  const random = randomOf(7);
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)] as T;
  for (let run = 0; run < 3000; run += 1) {
    const size = 10 ** (random() * 14 - 5);
    const start = (random() - 0.5) * size * pick([0, 1, 100]);
    const whole = pick([true, false]);
    const field = Array.from({ length: 1 + Math.floor(random() * 60) }, () => {
      const value = start + (random() < 0.2 ? 0 : random() ** pick([1, 4]) * size);
      return whole ? Math.round(value) : value;
    }).sort((a, b) => a - b);
    const [min, max] = [field[0] as number, field.at(-1) as number];
    const classes = pick([2, 3, 4, 5, 6, 7]);
    const at = (share: number) => field[Math.floor(share * (field.length - 1))] as number;
    const limits = Array.from({ length: classes - 1 }, (_, i) =>
      random() < 0.5 ? at((i + 1) / classes) : min + ((i + 1) * (max - min)) / classes,
    ).sort((a, b) => a - b);
    const center = pick([0, min, max, (min + max) / 2, min - 1, limits[0] as number]);
    const spec: StyleSpec = {
      ...CLASSES,
      classes,
      breaks: pick(['fixed', 'recompute']),
      palette: pick([
        CLASSES.palette,
        { kind: 'sequential', reversed: true },
        { kind: 'diverging', reversed: random() < 0.5, center: center + 0 },
        { kind: 'custom', colors: ['#ff0000', '#0000ff'] },
      ]),
    };
    const theme = pick(THEMES);
    const renderer = resolve(spec, { kind: 'classes', limits, min, max }, ZONES, theme);
    if (run % 10 === 0) expect(rendererSchema.parse(renderer)).toEqual(renderer);
    if (renderer.type !== 'classBreaks') throw new Error(renderer.type);
    const found = field.map((value) => classOf(renderer, value));
    expect(Math.min(...found)).toBeGreaterThanOrEqual(0);
    expect(ends(renderer).length).toBeLessThanOrEqual(7);
    // The first and the last class hold the lowest and the highest value.
    expect([found[0], found.at(-1)]).toEqual([0, ends(renderer).length - 1]);
    const colors = [...fills(renderer), hexOf(renderer.defaultSymbol?.color ?? null)];
    expect(new Set(colors).size).toBe(colors.length);
    if (spec.palette.kind === 'diverging' && min < spec.palette.center && spec.palette.center < max)
      expect(ends(renderer)).toContain(spec.palette.center);
  }
});
