import { expect, test, vi } from 'vitest';
import type { LayerFacts } from '../map/index.ts';
import {
  contrastRatio,
  DEFAULT_THEME,
  type LayerSetting,
  type MapSymbol,
  type PageTheme,
  rendererSchema,
  type StyleSpec,
  styleSpecSchema,
  styleTypeSchema,
} from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import {
  diagnose,
  type LayerPolicy,
  neutralLayer,
  neutralSpec,
  policyProblems,
  printableProblems,
  protectedLayers,
  resolve,
  type Statistics,
  type SuggestContext,
  sampleOf,
  suggest,
} from './index.ts';
import { isRatio, LINES, POINTS, randomOf, ZONES } from './testing.ts';
import { opaque } from './thumbnail.ts';

const THEMES = [DEFAULT_THEME, ...SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme)];
const CONTEXT: SuggestContext = {
  theme: DEFAULT_THEME,
  freeColors: false,
  isRatio,
  policies: [],
  protectedLayers: [],
};
const URL = ZONES.url as string;
// What the catalogue says of an indicator that reads this layer and hides what is under its threshold.
const hiding = (layerUrl: string, disclosureThreshold: number | null = 5) =>
  protectedLayers([
    {
      ...{ id: 'repairs', name: 'Réparations', references: [], disclosureThreshold },
      source: { layerUrl, label: 'Zones' },
    },
  ]);
const POLICY: LayerPolicy = {
  id: 'zones',
  version: 1,
  layer: URL,
  types: null,
  palettes: null,
  size: null,
  labelFields: null,
  filterFields: null,
  expert: false,
  showsProtected: [],
};
const typesOf = (specs: readonly StyleSpec[]) => specs.map(({ type }) => type);

test.each(THEMES)('three to six styles for every field that can be drawn: $ref', (theme) => {
  for (const layer of [ZONES, POINTS, LINES])
    for (const field of ['repairs', 'rate', 'name', null]) {
      const context = { ...CONTEXT, theme };
      const offered = suggest(layer, field, context);
      const name = `${layer.key} ${field}: ${typesOf(offered)}`;
      expect(offered.length, name).toBeGreaterThanOrEqual(3);
      expect(offered.length, name).toBeLessThanOrEqual(6);
      expect(new Set(offered.map((spec) => JSON.stringify(spec))).size, name).toBe(offered.length);
      for (const spec of offered) {
        expect(styleSpecSchema.parse(spec)).toEqual(spec);
        expect(diagnose(spec, layer, context)).toEqual([]);
        // One high value would leave classes empty, and all the others in one colour.
        expect(spec.method).not.toBe('equal-interval');
        expect(spec.field === field || spec.second === field).toBe(true);
      }
    }
});

test('a count is never a flat colour on areas, unless it is divided', () => {
  const flat = suggest(ZONES, 'repairs', CONTEXT).filter(({ type }) =>
    ['classes', 'gradient'].includes(type),
  );
  expect(flat.length).toBeGreaterThan(0);
  for (const { normalise } of flat) expect(normalise).toEqual({ by: 'field', field: 'people' });
  const alone = { ...ZONES, fields: ZONES.fields.filter(({ name }) => name === 'repairs') };
  const offered = suggest(alone, 'repairs', CONTEXT);
  expect(offered.length).toBeGreaterThanOrEqual(4);
  expect(typesOf(offered)).not.toContain('classes');
  expect(typesOf(offered)).not.toContain('gradient');
  // Nothing is known of it: it is taken for a count.
  expect(suggest(alone, 'repairs', { ...CONTEXT, isRatio: () => null })).toEqual(offered);
});

test('a ratio has no size: its colour goes with the size of what it divides', () => {
  const offered = suggest(ZONES, 'rate', CONTEXT);
  expect(typesOf(offered)).not.toContain('size');
  expect(typesOf(offered)).not.toContain('dot-density');
  expect(offered.find(({ type }) => type === 'color-size')).toMatchObject({
    field: 'people',
    second: 'rate',
  });
});

test('values below zero: two colours around it, and no size', () => {
  const offered = suggest(POINTS, 'repairs', { ...CONTEXT, negative: true });
  expect(offered[0]?.palette).toEqual({ kind: 'diverging', reversed: false, center: 0 });
  expect(offered.length).toBeGreaterThanOrEqual(3);
  for (const type of typesOf(offered)) expect(['classes', 'gradient']).toContain(type);
});

test.each(THEMES)('the other categories, almost white, are seen by their outline: $ref', (theme) => {
  for (const layer of [ZONES, POINTS])
    for (const spec of suggest(layer, 'name', { ...CONTEXT, theme })) {
      const renderer = resolve(spec, sampleOf(spec), layer, theme) as { defaultSymbol?: MapSymbol };
      const { outline } = renderer.defaultSymbol as Extract<MapSymbol, { type: 'esriSMS' }>;
      const line = opaque(outline?.color as number[], theme);
      expect(contrastRatio(line, theme.colors.background)).toBeGreaterThanOrEqual(3);
    }
});

test.each(THEMES)(
  'areas of one colour do not melt together, and dots are as dark as they can: $ref',
  (theme) => {
    for (const spec of suggest(ZONES, null, { ...CONTEXT, theme })) {
      const { symbol } = resolve(spec, sampleOf(spec), ZONES, theme) as { symbol: MapSymbol };
      const { color, outline } = symbol as Extract<MapSymbol, { type: 'esriSFS' }>;
      const [fill, line] = [color, outline?.color].map((one) => opaque(one as number[], theme)) as [
        string,
        string,
      ];
      expect(contrastRatio(fill, line), JSON.stringify(spec)).toBeGreaterThan(1.5);
    }
    const dots = suggest(ZONES, 'repairs', { ...CONTEXT, theme }).find(({ type }) => type === 'dot-density');
    expect(dots?.palette).toEqual({ kind: 'series' });
  },
);

test('what cannot be drawn has no style', () => {
  expect(suggest({ ...ZONES, geometry: null }, 'rate', CONTEXT)).toEqual([]);
  for (const field of ['opened', 'unknown']) expect(suggest(ZONES, field, CONTEXT)).toEqual([]);
  const odd = { ...ZONES, fields: [{ name: 'taux é', alias: '', kind: 'number' as const }] };
  expect(suggest(odd, 'taux é', CONTEXT)).toEqual([]);
  // More values than colours that can be told apart.
  expect(suggest(ZONES, 'name', { ...CONTEXT, categories: 40 })).toEqual([]);
});

test('the policy of the layer limits the styles', () => {
  const offer = (change: Partial<LayerPolicy>, layer: LayerFacts = ZONES, field: string | null = 'rate') =>
    suggest(layer, field, { ...CONTEXT, policies: [{ ...POLICY, ...change }] });
  expect(new Set(typesOf(offer({ types: ['classes'] })))).toEqual(new Set(['classes']));
  expect(offer({ types: ['heatmap'] })).toEqual([]);
  expect(offer({ palettes: ['diverging'] })).toEqual([]);
  // The sizes go into those that are allowed, rather than no style at all.
  const sized = offer({ size: { min: 0, max: 3 } }, POINTS, null);
  expect(sized.length).toBeGreaterThan(0);
  for (const { size } of sized) expect(size.max).toBeLessThanOrEqual(3);
  // That of another layer says nothing here.
  const other = 'https://gis.example/server/rest/services/other/FeatureServer/0';
  expect(offer({ layer: other, types: [] })).toEqual(suggest(ZONES, 'rate', CONTEXT));
});

test('a smallest size leaves proportional symbols among the styles', () => {
  const policies = [{ ...POLICY, size: { min: 5, max: 20 } }];
  const offered = typesOf(suggest(POINTS, 'repairs', { ...CONTEXT, policies }));
  for (const type of ['size', 'color-size']) expect(offered).toContain(type);
});

test('a protected layer has no style to offer, by any of its doors, unless its policy is signed', () => {
  const doors = [
    URL,
    URL.replace('FeatureServer', 'MapServer'),
    URL.replace('https', 'http').toUpperCase(),
    `${URL}/`,
  ];
  for (const door of doors)
    for (const layer of [ZONES, POINTS, LINES])
      for (const field of ['repairs', 'rate', 'name', null])
        expect(suggest(layer, field, { ...CONTEXT, protectedLayers: hiding(door) }), door).toEqual([]);
  const open = suggest(ZONES, 'rate', CONTEXT);
  expect(suggest(ZONES, 'rate', { ...CONTEXT, protectedLayers: hiding(URL, null) })).toEqual(open);
  const signed = (threshold: number) =>
    suggest(ZONES, 'rate', {
      ...{ ...CONTEXT, protectedLayers: hiding(URL) },
      policies: [{ ...POLICY, showsProtected: [{ indicator: 'repairs', threshold }] }],
    });
  expect(signed(5)).toEqual(open);
  // Signed for less than what is hidden now.
  expect(signed(4)).toEqual([]);
});

test('what is known of the values of a protected layer is not read', () => {
  const read = vi.fn();
  const context: SuggestContext = {
    ...{ ...CONTEXT, protectedLayers: hiding(URL) },
    get negative() {
      read('negative');
      return true;
    },
    get categories() {
      read('categories');
      return 3;
    },
  };
  for (const field of ['repairs', 'rate', 'name', null]) expect(suggest(ZONES, field, context)).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

test('the example values draw every type, on both sides of a centre', () => {
  for (const type of styleTypeSchema.options) {
    const spec: StyleSpec = {
      ...neutralSpec(type),
      field: type === 'single' || type === 'heatmap' ? null : 'rate',
      second: type === 'color-size' ? 'cost' : null,
    };
    const renderer = resolve(spec, sampleOf(spec), type === 'heatmap' ? POINTS : ZONES, DEFAULT_THEME);
    expect(rendererSchema.parse(renderer)).toEqual(renderer);
    // Not the drawing of a layer without values.
    expect('label' in renderer).toBe(false);
  }
  const [around] = suggest(POINTS, 'rate', { ...CONTEXT, negative: true }) as [StyleSpec];
  const { limits, min, max } = sampleOf(around) as Extract<Statistics, { kind: 'classes' }>;
  expect(min).toBeLessThan(0);
  expect(max).toBeGreaterThan(0);
  expect(limits).toHaveLength(around.classes - 1);
});

// ---- Everything together

type Row = Record<string, number>;
/** What the SDK would answer for these rows. */
function statisticsOf(
  { type, field, second, normalise, classes }: StyleSpec,
  rows: readonly Row[],
): Statistics {
  const read = (name: string | null, by: string | null) =>
    rows
      .map((row) => (row[name as string] as number) / (by ? (row[by] as number) : 1))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
  const ends = (all: readonly number[]) => ({ min: all[0] ?? Number.NaN, max: all.at(-1) ?? Number.NaN });
  const by = normalise?.field ?? null;
  switch (type) {
    case 'single':
      return { kind: 'none' };
    case 'categories':
      return { kind: 'values', values: read(field, null).map((value) => ({ value, count: 1 })) };
    case 'classes': {
      const all = read(field, by);
      const limits = Array.from(
        { length: classes - 1 },
        (_, i) => all[Math.floor(((i + 1) * all.length) / classes)] ?? Number.NaN,
      );
      return { kind: 'classes', limits, ...ends(all) };
    }
    case 'color-size':
      return { kind: 'two-ranges', size: ends(read(field, null)), color: ends(read(second, by)) };
    case 'dot-density':
      return { kind: 'dots', perDot: (ends(read(field, null)).max || 1) / 100 };
    case 'heatmap':
      return { kind: 'heat', radius: 20, maxDensity: 1 };
    default:
      return { kind: 'range', ...ends(read(field, by)) };
  }
}

test('whatever the field, the policy and the values: what is offered has no fault', {
  timeout: 120_000,
}, () => {
  const random = randomOf(34);
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)] as T;
  const some = <T>(all: readonly T[]) => all.filter(() => random() < 0.6);
  const maybe = <T>(value: T) => (random() < 0.7 ? null : value);
  const names = ['repairs', 'rate', 'people', 'area', 'cost', 'change'];
  const seen = new Map<string, number>();
  for (let run = 0; run < 3000; run++) {
    const layer: LayerFacts = {
      ...pick([ZONES, POINTS, LINES]),
      fields: some(names).map((name) => ({ name, alias: name, kind: pick(['number', 'number', 'text']) })),
      url: random() < 0.1 ? null : URL,
      sublayers: random() < 0.1 ? null : [],
    };
    const field = random() < 0.15 ? null : pick(names);
    const negative = random() < 0.2;
    const scale = 10 ** Math.floor(random() * 16 - 6);
    const same = random() < 0.1;
    const rows = Array.from({ length: Math.floor(random() * 40) }, () =>
      Object.fromEntries(
        names.map((name) => {
          const share = same ? 0.5 : random();
          const value = scale * (negative && name === field ? share * 2 - 1.2 : share);
          return [name, random() < 0.1 ? Number.NaN : value];
        }),
      ),
    );
    const [a, b] = [random() * 40, random() * 40];
    const policies = maybe([
      {
        ...POLICY,
        types: maybe(some(styleTypeSchema.options)),
        palettes: maybe(some(['sequential', 'diverging', 'series', 'custom'] as const)),
        size: maybe({ min: random() < 0.5 ? 0 : Math.min(a, b), max: Math.max(a, b) }),
        showsProtected: random() < 0.5 ? [{ indicator: 'repairs', threshold: 5 }] : [],
      },
    ]);
    const known = Object.fromEntries(names.map((name) => [name, pick([true, false, null])]));
    const context: SuggestContext = {
      theme: pick(THEMES),
      freeColors: random() < 0.5,
      isRatio: (name) => known[name] ?? null,
      policies: policies ?? [],
      protectedLayers: random() < 0.2 ? hiding(URL) : [],
      negative,
      ...(random() < 0.5 && { categories: Math.floor(random() * 15) }),
    };
    const offered = suggest(layer, field, context);
    expect(offered.length).toBeLessThanOrEqual(6);
    for (const spec of offered) {
      seen.set(spec.type, (seen.get(spec.type) ?? 0) + 1);
      const renderer = resolve(spec, statisticsOf(spec, rows), layer, context.theme);
      const setting: LayerSetting = {
        ...neutralLayer(layer.key, layer.url),
        style: { from: null, spec, renderer, edited: false },
      };
      const found = [
        ...(styleSpecSchema.safeParse(spec).error?.issues ?? []),
        ...(rendererSchema.safeParse(renderer).error?.issues ?? []),
        ...diagnose(spec, layer, context),
        ...policyProblems({ setting, facts: layer }, context.policies, {
          freeColors: context.freeColors,
          labelFonts: [],
          protectedLayers: context.protectedLayers,
        }),
        ...printableProblems({
          rotation: 0,
          layers: [
            {
              ...{
                key: layer.key,
                kind: 'feature',
                renderer: renderer.type,
                themes: [],
                blendMode: 'normal',
              },
              ...{ effect: false, reduction: null, pixelFilter: false, tracks: false, turned: false },
            },
          ],
          basemap: { raster: false, grey: false },
        }),
      ];
      if (found.length > 0) expect(found, JSON.stringify({ spec, layer, renderer })).toEqual([]);
    }
  }
  // Each type was met often enough to be judged. A heat map is printed as an image: it is not offered.
  for (const type of styleTypeSchema.options)
    if (type === 'heatmap') expect(seen.get(type)).toBeUndefined();
    else expect(seen.get(type), type).toBeGreaterThan(50);
});
