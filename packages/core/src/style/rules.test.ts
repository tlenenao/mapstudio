import { expect, test } from 'vitest';
import {
  DEFAULT_THEME,
  type PageTheme,
  type StyleSpec,
  styleSpecSchema,
  styleTypeSchema,
} from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { HARD_CHARTERS } from '../theme/testing/index.ts';
import { diagnose, neutralSpec } from './index.ts';
import { isRatio, LINES, POINTS, ZONES } from './testing.ts';

const CONTEXT = { theme: DEFAULT_THEME, freeColors: false, isRatio };
const COUNT: StyleSpec = { ...neutralSpec('classes'), field: 'repairs' };
const RATE: StyleSpec = { ...COUNT, field: 'rate' };
const kindsOf = (...found: Parameters<typeof diagnose>) => diagnose(...found).map(({ kind }) => kind);
const free = (change: Partial<StyleSpec>) =>
  diagnose({ ...RATE, ...change }, ZONES, { ...CONTEXT, freeColors: true });
const custom = (...colors: string[]) => ({ palette: { kind: 'custom' as const, colors } });

test('a raw count in areas proposes two ways out, and both are clean', () => {
  const [finding, ...others] = diagnose(
    { ...COUNT, title: 'Réparations', unit: 'réparations' },
    ZONES,
    CONTEXT,
  );
  expect(others).toEqual([]);
  expect(finding?.kind).toBe('raw-count');
  expect(finding?.fixes.map(({ label }) => label)).toEqual(['normalise', 'use-sizes']);
  for (const { spec } of finding?.fixes ?? []) {
    expect(styleSpecSchema.parse(spec)).toEqual(spec);
    expect(diagnose(spec, ZONES, CONTEXT)).toEqual([]);
  }
  // The title and the unit of the count would lie about the ratio.
  expect(finding?.fixes[0]?.spec).toMatchObject({
    normalise: { by: 'field', field: 'people' },
    title: null,
    unit: null,
  });
});
test('limits and a centre that were chosen for the count do not survive the ratio', () => {
  const spec: StyleSpec = {
    ...{ ...COUNT, method: 'manual', classes: 3, limits: [100, 200] },
    palette: { kind: 'diverging', reversed: true, center: 100 },
  };
  for (const fix of diagnose(spec, ZONES, CONTEXT)[0]?.fixes ?? []) {
    expect(styleSpecSchema.parse(fix.spec)).toEqual(fix.spec);
    expect(fix.spec).toMatchObject({ limits: null, palette: { kind: 'sequential', reversed: true } });
  }
});

test.each<[string, Partial<StyleSpec>, typeof ZONES, boolean]>([
  ['a gradient of a count', { type: 'gradient' }, ZONES, true],
  ['a field that nobody described', { field: 'unknown' }, ZONES, true],
  ['a ratio', { field: 'rate' }, ZONES, false],
  ['a count for each person', { normalise: { by: 'field', field: 'people' } }, ZONES, false],
  ['a count in sizes', { type: 'size' }, ZONES, false],
  ['a count in dots', { type: 'dot-density' }, ZONES, false],
  ['a date', { field: 'opened' }, ZONES, false],
  ['points', {}, POINTS, false],
])('%s: is it a raw count in areas?', (_, change, layer, expected) => {
  const kinds = diagnose({ ...COUNT, ...change }, layer, CONTEXT).map(({ kind }) => kind);
  expect(kinds).toEqual(expected ? ['raw-count'] : []);
});

const withFields = (...fields: [string, string][]) => ({
  ...ZONES,
  fields: [['repairs', 'Réparations'], ...fields].map(([name = '', alias = '']) => ({
    ...{ name, alias, kind: 'number' as const },
  })),
});
test.each<[string, [string, string][], string | null]>([
  ['no other field', [], null],
  [
    'fields that divide nothing',
    [
      ['objectid', 'OBJECTID'],
      ['year', 'Année'],
      ['cost2', 'Coût'],
    ],
    null,
  ],
  ['a change of the population', [['population_change', 'Évolution de la population']], null],
  ['a ratio of the population', [['people', 'x']], 'people'],
  ['a name in capitals, with its year', [['POP_2020', 'x']], 'POP_2020'],
  ['an alias only', [['f1', 'Population totale (2020)']], 'f1'],
  ['an area', [['area_km2', 'x']], 'area_km2'],
  [
    'people before an area',
    [
      ['Surface', 'Surface (ha)'],
      ['nbHabitants', 'x'],
    ],
    'nbHabitants',
  ],
  ['a name that is not one', [['pop;drop', 'Population']], null],
])('a denominator among %s', (_, fields, expected) => {
  const [finding] = diagnose(COUNT, withFields(...fields), { ...CONTEXT, isRatio: () => null });
  const fix = finding?.fixes.find(({ label }) => label === 'normalise');
  expect(fix?.spec.normalise ?? null).toEqual(expected && { by: 'field', field: expected });
});

test('people are not divided by people', () => {
  const layer = withFields(['people', 'Population'], ['nbMenages', 'Ménages'], ['surface', 'Surface']);
  const read = (fields: typeof layer) =>
    diagnose({ ...COUNT, field: 'people' }, fields, CONTEXT)[0]?.fixes.map(({ label, spec }) => [
      label,
      spec.normalise?.field,
    ]);
  expect(read(layer)).toEqual([
    ['normalise', 'surface'],
    ['use-sizes', undefined],
  ]);
  expect(read(withFields(['people', 'Population'], ['nbMenages', 'Ménages']))).toEqual([
    ['use-sizes', undefined],
  ]);
});

test('a line of a pale colour by hand is found: its width can say the value', () => {
  const context = { ...CONTEXT, freeColors: true };
  const [finding, ...others] = diagnose(
    { ...RATE, ...custom('#dddddd', '#555555', '#000000') },
    LINES,
    context,
  );
  expect(others).toEqual([]);
  expect(finding?.kind).toBe('weak-outline');
  expect(finding?.fixes.map(({ label }) => label)).toEqual(['use-sizes', 'charter']);
  const dark = custom('#767676', '#000000');
  expect(kindsOf({ ...RATE, classes: 3, ...dark }, LINES, context)).toEqual([]);
  // The opacity counts.
  expect(kindsOf({ ...RATE, classes: 3, ...dark, opacity: 0.6 }, LINES, context)).toEqual(['weak-outline']);
  const pale = { ...neutralSpec('categories'), field: 'name', ...custom('#ffff00', '#000000') };
  expect(diagnose(pale, LINES, context)[0]?.fixes.map(({ label }) => label)).toEqual(['charter']);
});

test('colours that differ, but not through the opacity', () => {
  const colors = { ...custom('#1d558e', '#5f84ab'), classes: 2 };
  expect(free(colors)).toEqual([]);
  expect(free({ ...colors, opacity: 0.2 }).map(({ kind }) => kind)).toContain('weak-steps');
  // Two categories are far enough where nine are not.
  const spec: StyleSpec = { ...neutralSpec('categories'), field: 'name', opacity: 0.5 };
  expect(kindsOf(spec, ZONES, { ...CONTEXT, categories: 2 })).toEqual([]);
  expect(kindsOf(spec, ZONES, CONTEXT)).toEqual(['weak-steps']);
});

test('a colour out of the theme goes back to it', () => {
  const spec: StyleSpec = {
    ...{ ...RATE, ...custom('#FFFFCC', '#cc0000') },
    outline: { color: '#010203', width: 1 },
  };
  const [finding, ...others] = diagnose(spec, ZONES, CONTEXT);
  expect([finding?.kind, others]).toEqual(['colour-not-allowed', []]);
  expect(finding?.fixes).toEqual([
    { label: 'charter', spec: { ...spec, palette: RATE.palette, outline: { color: null, width: 1 } } },
  ]);
  expect(diagnose(spec, ZONES, { ...CONTEXT, freeColors: true })).toEqual([]);
  // Those of the theme are allowed, however they are written.
  expect(diagnose({ ...RATE, ...custom('#C6D4E1', '#1D558E') }, ZONES, CONTEXT)).toEqual([]);
});

test('steps that look the same are found, for the classes and the categories', () => {
  const [finding] = free(custom('#808080', '#8a8a8a'));
  expect(finding?.kind).toBe('weak-steps');
  expect(finding?.fixes.map(({ label }) => label)).toEqual(['charter']);
  // Five of them are too close, three are not.
  const [close] = free(custom('#808080', '#a5a5a5'));
  expect(close?.fixes.map(({ label, spec }) => [label, spec.classes])).toEqual([
    ['reduce', 3],
    ['charter', 5],
  ]);
  // Red and green of the same lightness.
  expect(free({ ...custom('#b4470f', '#8a6a00'), classes: 2 })[0]?.kind).toBe('weak-steps');
  const twice = { type: 'categories' as const, field: 'name', ...custom('#ff0000', '#0000ff', '#ff0000') };
  expect(free(twice).map(({ kind }) => kind)).toEqual(['weak-steps']);
});

test('a charter of one colour has no two sides: the ordered palette is the way out', () => {
  const skin = themeOf('sober@1', SKINS, HARD_CHARTERS[2]) as PageTheme;
  const spec: StyleSpec = { ...RATE, palette: { kind: 'diverging', reversed: false, center: 0 } };
  const [finding] = diagnose(spec, ZONES, { ...CONTEXT, theme: skin });
  expect(finding?.kind).toBe('weak-steps');
  expect(finding?.fixes.map(({ spec }) => spec.palette.kind)).toContain('sequential');
});

test.each<[string, Partial<StyleSpec>, string[]]>([
  ['white on light areas', { outline: { color: '#ffffff', width: 1 } }, ['outline']],
  ['none', { outline: null }, ['outline']],
  ['dark', { outline: { color: '#333333', width: 1 } }, []],
  ['almost transparent', { opacity: 0.1 }, []],
  ['half transparent', { opacity: 0.6 }, []],
])('an outline: %s', (name, change, fixes) => {
  // Almost transparent, the classes look the same as well.
  const [finding, ...others] = free(change);
  expect(others.map(({ kind }) => kind)).toEqual(name.startsWith('almost') ? ['weak-steps'] : []);
  expect(finding?.kind).toBe(name.startsWith('dark') || name.startsWith('half') ? undefined : 'weak-outline');
  expect(finding?.fixes.map(({ label }) => label) ?? []).toEqual(fixes);
});
test('a white outline is enough between dark areas', () => {
  expect(
    free({ ...custom('#222222', '#999999'), classes: 2, outline: { color: '#ffffff', width: 1 } }),
  ).not.toEqual([]);
  expect(
    free({ ...custom('#222222', '#882222'), classes: 2, outline: { color: '#ffffff', width: 1 } }),
  ).toEqual([]);
});

test('more than seven classes, ten categories or more', () => {
  const [classes] = diagnose({ ...RATE, classes: 9 }, ZONES, CONTEXT);
  expect(classes?.kind).toBe('too-many-classes');
  expect(classes?.fixes.map(({ label, spec }) => [label, spec.classes])).toEqual([['reduce', 7]]);
  const spec: StyleSpec = { ...neutralSpec('categories'), field: 'name' };
  expect(diagnose(spec, ZONES, { ...CONTEXT, categories: 9 })).toEqual([]);
  expect(diagnose(spec, ZONES, { ...CONTEXT, categories: 10 })).toEqual([
    { kind: 'too-many-categories', fixes: [] },
  ]);
});

test('a neutral style of a ratio has nothing to say, whatever the theme and the geometry', () => {
  for (const { id } of SKINS)
    for (const layer of [POINTS, LINES, ZONES])
      for (const type of styleTypeSchema.options)
        for (const palette of [
          neutralSpec(type).palette,
          { kind: 'diverging', reversed: false, center: 0 } as const,
        ])
          for (const classes of [2, 3, 4, 5, 6, 7]) {
            const field = type === 'single' || type === 'heatmap' ? null : 'rate';
            const second = type === 'color-size' ? 'cost' : null;
            const spec = { ...neutralSpec(type), field, second, palette, classes };
            const theme = themeOf(`${id}@1`, SKINS) as PageTheme;
            const findings = diagnose(spec, layer, { ...CONTEXT, theme });
            if (layer !== LINES || type !== 'classes' || classes < 6) expect(findings).toEqual([]);
            // The part of a palette that is seen on the page is short: seven steps may be too close.
            for (const { kind, fixes } of findings) {
              expect(kind).toBe('weak-steps');
              expect(fixes[0]?.label).toBe('reduce');
            }
          }
});

test('a fix never leaves its own finding, and never brings a new one', () => {
  const palettes: StyleSpec['palette'][] = [
    RATE.palette,
    { kind: 'series' },
    { kind: 'diverging', reversed: false, center: 3 },
    ...['#ffff00', '#808080'].map((color) => custom(color, '#818181', '#ff0000').palette),
  ];
  for (const type of styleTypeSchema.options)
    for (const palette of palettes)
      for (const outline of [null, { color: '#ffffff', width: 1 }, { color: null, width: 1 }])
        for (const opacity of [0.2, 1]) {
          const field = type === 'single' || type === 'heatmap' ? null : 'repairs';
          const second = type === 'color-size' ? 'rate' : null;
          const spec = { ...neutralSpec(type), field, second, palette, outline, opacity };
          const findings = diagnose(spec, ZONES, CONTEXT);
          const kinds = findings.map(({ kind }) => kind);
          for (const { kind, fixes } of findings)
            for (const fix of fixes) {
              expect(styleSpecSchema.parse(fix.spec)).toEqual(fix.spec);
              const left = diagnose(fix.spec, ZONES, CONTEXT).map((finding) => finding.kind);
              expect(left).not.toContain(kind);
              expect(kinds).toEqual(expect.arrayContaining(left));
            }
        }
});
