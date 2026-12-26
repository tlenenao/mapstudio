import { expect, test } from 'vitest';
import { DEFAULT_THEME, type Renderer, rendererSchema, type StyleSpec } from '../schema/index.ts';
import { neutralSpec, resolve, type Statistics } from '../style/index.ts';
import { type Legend, type LegendEntry, legendOf } from './legend.ts';
import { ramps } from './ramps.ts';
import {
  classes,
  colorInfo,
  fill,
  LIMITS_10_20_40,
  line,
  marker,
  randomOf,
  randomRenderer,
  sizeInfo,
  withRenderer,
  ZONES,
} from './testing/index.ts';

const read = (renderer: Renderer, ...rest: [Parameters<typeof withRenderer>[1]?, object?]) =>
  legendOf(
    { setting: withRenderer(renderer, ...rest), facts: ZONES, original: null },
    DEFAULT_THEME,
    null,
    null,
    ramps,
  );
const labels = (legend: Legend | null) =>
  legend?.entries.map((entry) => ('label' in entry ? entry.label : null));
const RED: [number, number, number, number] = [255, 0, 0, 255];
const GREEN: [number, number, number, number] = [0, 128, 0, 255];

test('the legend tells the limits that are drawn', () => {
  const legend = read(LIMITS_10_20_40);
  expect(labels(legend)).toEqual(['moins de 10', 'de 10 à 20', 'de 20 à 40', 'plus de 40']);
  expect(legend?.title).toBe('Taux de réparation');
});
test('limits that may not hold all the data are written whole', () => {
  const whole = ['de 1,5 à 10', 'de 10 à 20', 'de 20 à 40', 'de 40 à 81'];
  expect(labels(read(LIMITS_10_20_40, null))).toEqual(whole);
  expect(labels(read(LIMITS_10_20_40, { breaks: 'fixed' }))).toEqual(whole);
  expect(labels(read(classes(-9e15, 10, 9e15), null))).toEqual(['moins de 10', 'plus de 10']);
  expect(labels(read(classes(5, 5, 7.25), null))).toEqual(['5', 'de 5 à 7,25']);
});
test('a label that gives other numbers than the drawing is not believed, a word is kept', () => {
  const renderer = classes(0, 10, 20);
  for (const [i, label] of ['0 - 15', 'fort'].entries())
    Object.assign(renderer.classBreakInfos[i] as object, { label });
  expect(labels(read(renderer, null))).toEqual(['de 0 à 10', 'fort (de 10 à 20)']);
});
test('a class that starts after the one before leaves a hole, one that starts before does not overlap', () => {
  const renderer = classes(0, 10, 20, 30);
  Object.assign(renderer.classBreakInfos[1] as object, { classMinValue: 12 });
  Object.assign(renderer.classBreakInfos[2] as object, { classMinValue: 5 });
  expect(labels(read(renderer, null))).toEqual(['de 0 à 10', 'de 12 à 20', 'de 20 à 30']);
});
test('without the part that tells the variables and the densities, the legend says that they are not told', () => {
  const without = (renderer: Renderer) =>
    legendOf({ setting: withRenderer(renderer, null), facts: ZONES, original: null }, DEFAULT_THEME);
  const untold = [{ kind: 'note', label: expect.stringContaining('non repris') }];
  expect(without({ type: 'simple', symbol: fill(RED), visualVariables: [colorInfo] })?.entries).toEqual(
    untold,
  );
  expect(without(LIMITS_10_20_40)?.entries).toHaveLength(4);
});
test('the title says how the values were made', () => {
  const by = { normalizationType: 'esriNormalizeByField', normalizationField: 'people' } as const;
  const share = { normalizationType: 'esriNormalizeByPercentOfTotal', normalizationTotal: 9 } as const;
  const log = { normalizationType: 'esriNormalizeByLog' } as const;
  const title = (changes: object, spec: object | null = null) =>
    read({ ...LIMITS_10_20_40, ...changes }, spec)?.title;
  expect(title(by)).toBe('Taux de réparation / Habitants');
  expect(title(share, { title: 'Part' })).toBe('Part (% du total)');
  expect(title(log)).toBe('Taux de réparation (logarithme décimal)');
  expect(title({}, { type: 'classes', field: 'rate', title: 'Taux', unit: '%' })).toBe('Taux (%)');
  expect(title({ field: 'unknown' })).toBe('unknown');
});
test('categories: one entry for several values of a class, and no more than ten lines', () => {
  const info = (value: string, label: string | undefined, symbol = fill(RED)) => ({
    ...{ value, symbol },
    ...(label !== undefined && { label }),
  });
  const base = { type: 'uniqueValue', field1: 'kind', field2: 'people' } as const;
  const few = [info('a', 'Vélos'), info('b', 'Vélos'), info('c', ''), info('', undefined, fill(GREEN))];
  const legend = read({ ...base, uniqueValueInfos: few, defaultSymbol: fill(null) });
  expect(labels(legend)).toEqual(['Vélos', 'c', 'Non renseigné', 'Autres']);
  expect(legend?.title).toBe('Type d’atelier, Habitants');
  const many = Array.from({ length: 14 }, (_, i) => info(`v${i}`, undefined));
  const cut = read({ ...base, uniqueValueInfos: many });
  expect(cut?.entries).toHaveLength(10);
  expect(cut?.entries.at(-1)).toEqual({ kind: 'note', label: 'et 5 autres valeurs' });
  expect(read({ ...base, uniqueValueInfos: many.slice(0, 10) })?.entries).toHaveLength(10);
});
test('one symbol has the name of the layer', () => {
  const legend = read({ type: 'simple', symbol: marker(RED) });
  expect(legend).toMatchObject({ title: 'Zones', entries: [{ kind: 'swatch', label: '' }] });
  expect(labels(read({ type: 'simple', symbol: marker(RED), label: 'Ouverts' }))).toEqual(['Ouverts']);
});
test('what lets the ground through is mixed with the page', () => {
  const legend = read({ type: 'simple', symbol: fill([255, 0, 0, 128], RED) }, {}, { opacity: 0.5 });
  expect(legend?.entries[0]).toMatchObject({
    symbol: { color: [255, 191, 191, 255], outline: { color: [255, 128, 128, 255] } },
  });
});
test('a ramp gives its ends, its centre, and the colours in proportion to the values', () => {
  const stops = [
    { value: 0, color: RED },
    { value: 20, color: [255, 255, 255, 255] as typeof RED },
    { value: 100, color: GREEN },
  ];
  const renderer: Renderer = {
    ...{ type: 'simple', symbol: fill(RED) },
    visualVariables: [{ ...colorInfo, stops }],
  };
  const [ramp] = (read(renderer) as Legend).entries as [Extract<LegendEntry, { kind: 'ramp' }>];
  expect(ramp).toMatchObject({ from: '0', to: '100', marks: [{ at: 0.2, label: '20' }] });
  expect([ramp.colors[0], ramp.colors.at(-1)]).toEqual(['#ff0000', '#008000']);
  const lightest = ramp.colors.findIndex((color) => color.startsWith('#ff') && color > '#ffe');
  expect(lightest / ramp.colors.length).toBeCloseTo(0.2, 1);
  expect(read(renderer, null)?.entries[0]).toMatchObject({ from: '0 ou moins', to: '100 ou plus' });
});
test('sizes are those of the values that are written; nothing is written for no symbol', () => {
  const legend = read({ type: 'simple', symbol: marker(RED), visualVariables: [sizeInfo] });
  expect(legend?.title).toBe('Réparations');
  expect(legend?.entries).toMatchObject([
    {
      ...{ kind: 'sizes' },
      sizes: [
        { label: '30', size: 9 },
        { label: '60', size: 18 },
        { label: '100', size: 30 },
      ],
    },
  ]);
});
test('size and colour of two fields: each has its name, and neither borrows the other', () => {
  const legend = read(
    { type: 'simple', symbol: marker(RED), visualVariables: [colorInfo, sizeInfo] },
    { type: 'color-size', field: 'repairs', second: 'rate', unit: 'par an' },
  );
  expect(legend?.title).toBe('Zones');
  expect(legend?.entries.map(({ kind }) => kind)).toEqual(['heading', 'sizes', 'heading', 'ramp']);
  expect(labels(legend)).toEqual(['Réparations (par an)', null, 'Taux de réparation', null]);
  const sizes = legend?.entries[1] as Extract<LegendEntry, { kind: 'sizes' }>;
  expect(sizes.symbol.color).not.toEqual(RED);
});
test('one class of everything is no class: only the ramp', () => {
  const renderer = { ...classes(-9e15, 9e15), visualVariables: [colorInfo] };
  expect(read(renderer, null)?.entries.map(({ kind }) => kind)).toEqual(['ramp']);
});
test('a line and the edge of an area follow the sizes', () => {
  const of = (symbol: ReturnType<typeof line> | ReturnType<typeof fill>) =>
    read({ type: 'simple', symbol, visualVariables: [sizeInfo] })?.entries[0];
  expect(of(line(RED))).toMatchObject({ kind: 'sizes', symbol: { type: 'esriSLS', color: RED } });
  expect(of(fill(RED, GREEN))).toMatchObject({ kind: 'sizes', symbol: { type: 'esriSLS', color: GREEN } });
});
test('the value of a dot follows the scale of the map', () => {
  const renderer: Renderer = {
    ...{ type: 'dotDensity', dotValue: 100, referenceScale: 50_000 },
    attributes: [{ field: 'people', color: RED }],
    legendOptions: { unit: 'personnes' },
  };
  const at = (scale?: number, changes = {}) =>
    legendOf(
      { setting: withRenderer({ ...renderer, ...changes }, null), facts: ZONES, original: null },
      DEFAULT_THEME,
      scale,
      null,
      ramps,
    );
  expect(at(100_000)).toMatchObject({
    ...{ title: 'Habitants', entries: [{ kind: 'swatch', label: '1 point = 200 personnes' }] },
  });
  expect(labels(at())).toEqual(['1 point = 100 personnes au 1:50\u202f000']);
  expect(labels(at(100_000, { referenceScale: null }))).toEqual(['1 point = 100 personnes']);
  // As the SDK draws it: never less than one, for a value that follows the scale.
  expect(labels(at(100))).toEqual(['1 point = 1 personne']);
  const fixed = { dotValue: 0.25, referenceScale: null };
  expect(labels(at(100, fixed))).toEqual(['1 point = 0,25 personne']);
  const unit = (text: string) =>
    labels(at(100, { ...fixed, legendOptions: { unit: text } }))?.[0]?.replace('1 point = 0,25 ', '');
  expect(['personnes âgées', 'repas', 'tonnes de déchets', 'kg'].map(unit)).toEqual([
    ...['personne âgée', 'repas', 'tonne de déchets', 'kg'],
  ]);
});
test('a layer that is not drawn has no legend, one that cannot be read has its name', () => {
  const setting = withRenderer(LIMITS_10_20_40);
  const legend = (changes: object, facts = {}, original: unknown = null) =>
    legendOf(
      { setting: { ...setting, ...changes }, facts: { ...ZONES, ...facts }, original },
      DEFAULT_THEME,
      null,
      null,
      ramps,
    );
  expect(legend({ visible: false })).toBeNull();
  expect(legend({ opacity: 0 })).toBeNull();
  expect(legend({}, { problem: 'forbidden' })).toBeNull();
  // A symbol of our own would tell a colour that the map does not have.
  const drawings = [
    { type: 'simple', symbol: { type: 'esriPMS' } },
    {
      ...{ type: 'uniqueValue', field1: 'kind' },
      uniqueValueInfos: ['a', 'b'].map((value) => ({
        ...{ value, label: value },
        symbol: { type: 'CIMSymbolReference', symbol: { type: 'CIMPointSymbol', symbolLayers: [] } },
      })),
    },
    null,
  ];
  for (const drawing of drawings)
    expect(legend({ style: null }, { geometry: 'point' }, drawing)).toEqual({
      ...{ title: 'Zones', layer: 'Zones' },
      entries: [{ kind: 'note', label: 'symboles non repris dans cette légende' }],
    });
  // As the service writes it, with what draws nothing.
  const served = { ...LIMITS_10_20_40, defaultSymbol: null, authoringInfo: { type: 'classedColor' } };
  expect(legend({ style: null }, {}, served)?.entries).toHaveLength(4);
});

// A red dot, then nothing.
const PICTURE = { type: 'picture', columns: 2, rows: 1, pixels: '/wAA/wAAAAA=', outline: '' };
const readDrawing = (original: unknown, scale: number | null = null) =>
  legendOf(
    { setting: { ...withRenderer(LIMITS_10_20_40), style: null }, facts: ZONES, original },
    DEFAULT_THEME,
    scale,
    (_, opacity) => ({ width: 1, height: 1, href: `${opacity}` }),
    ramps,
  );
test('a symbol that only the SDK draws is told by its picture', () => {
  const infos = Array.from({ length: 12 }, (_, i) => ({ value: `${i}`, label: `${i}`, symbol: PICTURE }));
  const kinds = { type: 'uniqueValue', field1: 'kind', uniqueValueInfos: infos };
  const [first, ...rest] = readDrawing(kinds)?.entries ?? [];
  expect(first).toEqual({
    kind: 'swatch',
    label: '0',
    symbol: { type: 'picture', image: { width: 1, height: 1, href: '1' } },
  });
  expect(rest).toHaveLength(9);
  expect(rest.at(-1)).toEqual({ kind: 'note', label: 'et 3 autres valeurs' });
});
test('a picture that would not say the truth, or is not one, gives way to a note', () => {
  const note = [{ kind: 'note', label: 'symboles non repris dans cette légende' }];
  const simple = { type: 'simple', symbol: PICTURE };
  const kinds = {
    ...{ type: 'uniqueValue', field1: 'kind' },
    uniqueValueInfos: [{ value: 'a', symbol: PICTURE }],
  };
  expect(readDrawing({ ...simple, visualVariables: [sizeInfo] })?.entries).toEqual(note);
  expect(readDrawing({ ...kinds, visualVariables: [colorInfo] })?.entries).toEqual(note);
  for (const changes of [{ columns: 3 }, { pixels: 'x' }, { rows: 1000 }, { url: 'https://example.org' }])
    expect(readDrawing({ ...simple, symbol: { ...PICTURE, ...changes } })?.entries).toEqual(note);
  // The scale of colours says all of it.
  expect(readDrawing({ ...simple, visualVariables: [colorInfo] })?.entries).toMatchObject([{ kind: 'ramp' }]);
});
test('a picture that the map does not draw at its scale is not told', () => {
  const near = { ...PICTURE, scales: { min: null, max: 50_000 } };
  const far = { ...PICTURE, scales: { min: 50_000, max: null } };
  const simple = { type: 'simple', symbol: near };
  for (const original of [simple, { ...simple, visualVariables: [{ ...colorInfo }] }]) {
    expect(readDrawing(original, 50_001)).toBeNull();
    for (const scale of [50_000, 1000, null]) expect(readDrawing(original, scale)?.entries).toHaveLength(1);
  }
  const labels = (original: unknown, scale: number) =>
    readDrawing(original, scale)?.entries.map(({ kind, ...entry }) => 'label' in entry && entry.label);
  const uniqueValueInfos = ['a', 'b', 'c'].map((value) => ({ value, symbol: value === 'a' ? near : far }));
  const kinds = {
    type: 'uniqueValue',
    field1: 'kind',
    uniqueValueInfos,
    defaultSymbol: near,
    defaultLabel: 'z',
  };
  expect([1000, 400_000].map((scale) => labels(kinds, scale))).toEqual([
    ['a', 'z'],
    ['b', 'c'],
  ]);
  const classBreakInfos = [near, far].map((symbol, i) => ({ classMaxValue: i + 1, symbol }));
  const classes = {
    type: 'classBreaks',
    field: 'rate',
    minValue: 0,
    classBreakInfos,
    defaultSymbol: far,
    defaultLabel: 'z',
  };
  expect([1000, 400_000].map((scale) => labels(classes, scale))).toEqual([['de 0 à 1'], ['de 1 à 2', 'z']]);
});

// ---- The drawings that our own styles make.

const POINTS = { ...ZONES, geometry: 'point' as const };
const drawn = (changes: Partial<StyleSpec>, statistics: Statistics, facts = ZONES, scale?: number) => {
  const spec = { ...neutralSpec('classes'), field: 'rate', ...changes };
  const renderer = resolve(spec, statistics, facts, DEFAULT_THEME);
  expect(rendererSchema.safeParse(renderer).success).toBe(true);
  const setting = withRenderer(renderer, spec);
  const legend = legendOf({ setting, facts, original: null }, DEFAULT_THEME, scale, null, ramps);
  // Of the class that has no end.
  expect(JSON.stringify(legend)).not.toMatch(/9.007|10\^|E15/);
  const missing = 'defaultSymbol' in renderer ? renderer.defaultSymbol : null;
  return { legend, renderer, missing };
};
const RANGE = { kind: 'range', min: 0, max: 80 } as const;
const last = (legend: Legend | null) => legend?.entries.at(-1);

test('what is missing has the symbol that the map draws', () => {
  for (const [changes, facts] of [
    [{ type: 'gradient' }, ZONES],
    [{ type: 'gradient' }, POINTS],
    [{ type: 'size' }, ZONES],
    [{ type: 'size', normalise: { by: 'field', field: 'people' } }, POINTS],
  ] as const) {
    const { legend, missing } = drawn(changes, RANGE, facts);
    expect(last(legend)).toEqual({ kind: 'swatch', label: 'Non disponible', symbol: missing });
    expect(legend?.entries.map(({ kind }) => kind)).toEqual([
      ...[changes.type === 'size' ? 'sizes' : 'ramp', 'swatch'],
    ]);
  }
  // Another field paints it: its own colour is not the one of the map.
  const other: Renderer = {
    ...{ ...LIMITS_10_20_40, defaultSymbol: marker(RED, 4) },
    visualVariables: [{ ...colorInfo, field: 'people' }],
  };
  const swatch = read(other)?.entries.find(
    (entry) => labels({ entries: [entry] } as never)?.[0] === 'Autres valeurs',
  );
  expect(swatch).toMatchObject({ symbol: { size: 4 } });
  expect(swatch).not.toMatchObject({ symbol: { color: RED } });
});
test('limits are written as they are, when no width says what counts', () => {
  const two = (limit: number) =>
    labels(
      drawn(
        { classes: 2, method: 'manual', limits: [limit] },
        { kind: 'classes', limits: [], min: 0, max: 9e3 },
      ).legend,
    )?.slice(0, 2);
  expect(two(99.95)).toEqual(['moins de 99,95', 'plus de 99,95']);
  expect(two(2019.5)).toEqual(['moins de 2\u202f019,5', 'plus de 2\u202f019,5']);
  expect(two(0.123456789)).toEqual(['moins de 0,123456789', 'plus de 0,123456789']);
  // Beside a wide class too.
  expect(labels(read(classes(0, 99.95, 100_000), null))).toEqual(['de 0 à 99,95', 'de 99,95 à 100\u202f000']);
  // The noise of a computation is not written.
  expect(labels(read(classes(0, 33.333333333, 66.6666666), null))?.[0]).toBe('de 0 à 33,3');
});
test('a value on the centre is in the class below, and the legend says so', () => {
  const around = (center: number, limits: number[], min: number, max: number) =>
    labels(
      drawn(
        { palette: { kind: 'diverging', center, reversed: false }, classes: limits.length + 1 },
        { kind: 'classes', limits, min, max },
      ).legend,
    )?.slice(0, -1);
  expect(around(0, [-10, 0, 10], -30, 30)).toEqual([
    ...['moins de −10', 'de −10 à 0', 'plus de 0 à 10', 'plus de 10'],
  ]);
  expect(around(100, [80, 100, 120], 50, 150)).toEqual([
    ...['moins de 80', 'de 80 à 100', 'plus de 100 à 120', 'plus de 120'],
  ]);
  expect(around(0, [0], -30, 30)).toEqual(['0 ou moins', 'plus de 0']);
  expect(around(100, [100], 50, 150)).toEqual(['100 ou moins', 'plus de 100']);
});
test('no lowest value is no minimum', () => {
  const { minValue: _, ...renderer } = classes(0, 10, 20);
  expect(labels(read(renderer, null))).toEqual(['moins de 10', 'de 10 à 20']);
});
test('one value for all: its symbol has a name', () => {
  const equal = { kind: 'range', min: 5, max: 5 } as const;
  const names = ['Toutes les valeurs', 'Non disponible'];
  expect(labels(drawn({ type: 'gradient' }, equal).legend)).toEqual(names);
  expect(labels(drawn({}, { kind: 'classes', limits: [], min: 5, max: 5 }).legend)).toEqual(names);
});
test('outside the scales of the web map, an original drawing says nothing', () => {
  const facts = { ...ZONES, scales: { min: 10_000, max: 50_000 } };
  const at = (scale: number | null, style: Partial<StyleSpec> | null | undefined) =>
    legendOf({ setting: withRenderer(LIMITS_10_20_40, style), facts, original: null }, DEFAULT_THEME, scale);
  // The drawing of an expert has no range of its own.
  for (const scale of [9_999, 50_001]) expect(at(scale, null)).toBeNull();
  for (const scale of [10_000, 50_000, null]) expect(at(scale, null)).not.toBeNull();
  // That of the author replaces it.
  expect(at(9_999, {})).not.toBeNull();
});
test('outside its scales, a style draws nothing and says nothing', () => {
  const scales = { min: 10_000, max: 50_000 };
  const at = (scale?: number) => drawn({ type: 'gradient', scales }, RANGE, ZONES, scale).legend;
  expect([at(9_000), at(60_000)]).toEqual([null, null]);
  for (const scale of [undefined, 10_000, 50_000]) expect(at(scale)).not.toBeNull();
});
test('size and colour: the grey is said, and the colour that no feature has', () => {
  const spec = { type: 'color-size', field: 'repairs', second: 'rate' } as const;
  const size = { min: 0, max: 100 };
  const { legend, renderer } = drawn(spec, { kind: 'two-ranges', size, color: size }, POINTS);
  expect(labels(legend)).toEqual([
    ...['Réparations', null, 'Non disponible', 'Taux de réparation', null, 'Non disponible'],
  ]);
  const grey = renderer.type === 'classBreaks' && renderer.classBreakInfos[0]?.symbol.color;
  expect(last(legend)).toMatchObject({ symbol: { color: grey } });
  // Every colour is missing.
  const nothing = { min: Number.NaN, max: Number.NaN };
  const none = drawn(spec, { kind: 'two-ranges', size, color: nothing }, POINTS).legend;
  expect(labels(none)?.slice(-2)).toEqual(['Taux de réparation', 'Non disponible']);
  const one = drawn(spec, { kind: 'two-ranges', size, color: { min: 7, max: 7 } }, POINTS).legend;
  expect(labels(one)?.slice(-2)).toEqual(['Taux de réparation', 'Toutes les valeurs']);
});
test('the ninth stop is not drawn, so it is not told', () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ value: i, color: i < 8 ? RED : GREEN, size: 1 + i }));
  const with9 = (variable: object) =>
    read({ type: 'simple', symbol: marker(RED), visualVariables: [variable as never] })?.entries[0];
  const ramp = with9({ ...colorInfo, stops: nine.map(({ value, color }) => ({ value, color })) });
  expect(ramp).toMatchObject({ from: '0 ou moins', to: '7 ou plus' });
  expect((ramp as Extract<LegendEntry, { kind: 'ramp' }>).colors).not.toContain('#008000');
  const sizes = with9({
    type: 'sizeInfo',
    field: 'repairs',
    stops: nine.map(({ value, size }) => ({ value, size })),
  });
  expect((sizes as Extract<LegendEntry, { kind: 'sizes' }>).sizes.at(-1)).toEqual({
    size: 8,
    label: '7 ou plus',
  });
});

// ---- Against random drawings: the legend is read back and compared with the renderer.

const hex = (color: string) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
const over = ([r, g, b, a]: readonly number[], share = 1) =>
  [r, g, b].map((c) => Math.round(255 + ((c as number) - 255) * ((a as number) / 255) * share));
const numbersIn = (text: string) =>
  Array.from(text.replaceAll('\u202f', '').matchAll(/−?\d+(?:,\d+)?/g), ([found]) =>
    Number(found.replace('−', '-').replace(',', '.')),
  );
const near = (written: number, exact: number, width: number) =>
  expect(Math.abs(written - exact)).toBeLessThanOrEqual(width / 200 + 1e-9);

test('whatever is drawn, the legend says it', () => {
  const random = randomOf(36);
  for (let round = 0; round < 3000; round++) {
    const renderer = randomRenderer(random);
    expect(rendererSchema.safeParse(renderer).success).toBe(true);
    const legend = read(renderer, null);
    if (!legend) {
      expect(renderer).toMatchObject({ type: 'uniqueValue', uniqueValueInfos: [] });
      expect('defaultSymbol' in renderer).toBe(false);
      continue;
    }
    const { entries } = legend;
    const variables = 'visualVariables' in renderer ? (renderer.visualVariables ?? []) : [];
    const [color, size, fade] = (['colorInfo', 'sizeInfo', 'transparencyInfo'] as const).map((type) =>
      variables.find((variable) => variable.type === type),
    );
    const ramps = entries.filter((entry) => entry.kind === 'ramp');
    const heat = renderer.type === 'heatmap';
    expect(ramps).toHaveLength(heat ? 1 : Number(!!color) + Number(!!fade));
    if (color?.type === 'colorInfo') {
      const [first, last] = [color.stops[0], color.stops.at(-1)] as [
        (typeof color.stops)[0],
        (typeof color.stops)[0],
      ];
      expect(hex(ramps[0]?.colors[0] as string)).toEqual(over(first.color));
      expect(hex(ramps[0]?.colors.at(-1) as string)).toEqual(over(last.color));
      near(numbersIn(ramps[0]?.from as string)[0] as number, first.value, last.value - first.value);
      near(numbersIn(ramps[0]?.to as string)[0] as number, last.value, last.value - first.value);
    }
    const sizes = entries.filter((entry) => entry.kind === 'sizes');
    expect(sizes).toHaveLength(Number(!!size));
    if (size?.type === 'sizeInfo' && size.stops) {
      const stops = size.stops;
      for (const { size: drawn, label } of sizes[0]?.sizes ?? []) {
        const value = numbersIn(label)[0] as number;
        // By another way than the code: the sum of the parts of each segment that are passed.
        let expected = stops[0]?.size as number;
        stops.slice(1).forEach((stop, i) => {
          const before = stops[i] as typeof stop;
          const share = (value - before.value) / (stop.value - before.value);
          expected += Math.min(1, Math.max(0, share)) * (stop.size - before.size);
        });
        // A written number may be rounded by a thousandth of the whole.
        const width = (stops.at(-1)?.value as number) - (stops[0]?.value as number);
        const steepest = Math.max(
          ...stops.slice(1).map((stop, i) => {
            const before = stops[i] as typeof stop;
            return Math.abs(stop.size - before.size) / (stop.value - before.value);
          }),
        );
        expect(Math.abs(drawn - expected)).toBeLessThanOrEqual(steepest * width * 0.0011 + 1e-9);
      }
    }
    const swatches = entries.filter((entry) => entry.kind === 'swatch');
    if (renderer.type === 'uniqueValue') {
      const drawn = renderer.uniqueValueInfos.length + Number(!!renderer.defaultSymbol);
      const note = entries.find((entry) => entry.kind === 'note') as { label: string } | undefined;
      expect(swatches.length + (note ? (numbersIn(note.label)[0] as number) : 0)).toBe(drawn);
    }
    if (renderer.type === 'classBreaks') {
      expect(swatches).toHaveLength(renderer.classBreakInfos.length + Number(!!renderer.defaultSymbol));
      let end = renderer.minValue as number;
      renderer.classBreakInfos.forEach(({ classMinValue, classMaxValue, symbol }, i) => {
        const [from, to] = numbersIn(swatches[i]?.label as string) as [number, number];
        const start = classMinValue ?? end;
        near(from, start, classMaxValue - start);
        near(to, classMaxValue, classMaxValue - start);
        end = classMaxValue;
        if (!color && symbol.color)
          expect(swatches[i]?.symbol).toMatchObject({ color: [...over(symbol.color), 255] });
      });
    }
  }
});
