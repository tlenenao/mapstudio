import { expect, test } from 'vitest';
import { DEFAULT_THEME, type Renderer, rendererSchema } from '../schema/index.ts';
import { type Legend, type LegendEntry, legendOf } from './legend.ts';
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
  legendOf({ setting: withRenderer(renderer, ...rest), facts: ZONES, original: null }, DEFAULT_THEME);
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
    );
  expect(at(100_000)).toMatchObject({
    ...{ title: 'Habitants', entries: [{ kind: 'swatch', label: '1 point = 200 personnes' }] },
  });
  expect(labels(at())).toEqual(['1 point = 100 personnes au 1:50\u202f000']);
  expect(labels(at(100_000, { referenceScale: null }))).toEqual(['1 point = 100 personnes']);
  // As the SDK draws it: never less than one.
  expect(labels(at(100))).toEqual(['1 point = 1 personnes']);
});
test('a layer that is not drawn has no legend, one that cannot be read has its name', () => {
  const setting = withRenderer(LIMITS_10_20_40);
  const legend = (changes: object, facts = {}, original: unknown = null) =>
    legendOf({ setting: { ...setting, ...changes }, facts: { ...ZONES, ...facts }, original }, DEFAULT_THEME);
  expect(legend({ visible: false })).toBeNull();
  expect(legend({ opacity: 0 })).toBeNull();
  expect(legend({}, { problem: 'forbidden' })).toBeNull();
  const picture = { type: 'simple', symbol: { type: 'esriPMS' } };
  for (const geometry of ['point', 'line', 'polygon', null])
    expect(legend({ style: null }, { geometry }, picture)).toMatchObject({
      ...{ title: 'Zones', entries: [{ kind: 'swatch', label: '' }] },
    });
  // As the service writes it, with what draws nothing.
  const served = { ...LIMITS_10_20_40, defaultSymbol: null, authoringInfo: { type: 'classedColor' } };
  expect(legend({ style: null }, {}, served)?.entries).toHaveLength(4);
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
        if (!color && symbol.color) expect(swatches[i]?.symbol.color).toEqual([...over(symbol.color), 255]);
      });
    }
  }
});
