import { expect, test } from 'vitest';
import { ZONES } from '../map/testing/index.ts';
import { DEFAULT_THEME, type StyleSpec, styleSpecSchema, styleTypeSchema } from '../schema/index.ts';
import { diagnose, type LayerPolicy, neutralSpec } from '../style/index.ts';
import { changeSpec, HUES, inGrey, type StyleChange, type StyleRoom } from './index.ts';

const POLICY: LayerPolicy = {
  ...{ id: 'zones', version: 1, layer: ZONES.url as string, types: null, palettes: null, size: null },
  ...{ labelFields: null, filterFields: null, expert: true, showsProtected: [] },
};
const room = (changes: Partial<StyleRoom> = {}): StyleRoom => ({
  ...{ layer: ZONES, theme: DEFAULT_THEME, policy: null, freeColors: true, ...changes },
});
const classes = (changes: Partial<StyleSpec> = {}): StyleSpec => ({
  ...{ ...neutralSpec('classes'), field: 'rate', ...changes },
});
const after = (spec: StyleSpec, changes: StyleChange[], within = room()) =>
  changes.reduce<StyleSpec | null>((now, change) => now && changeSpec(now, change, within), spec);
const context = {
  ...{ theme: DEFAULT_THEME, freeColors: false },
  isRatio: (field: string) => (field === 'rate' ? true : null),
};

test('« 5 quantiles » is two changes, and nothing to say against it', () => {
  const next = after(classes({ classes: 4 }), [
    { set: 'method', to: 'quantile' },
    { set: 'classes', to: 5 },
  ]);
  expect(next).toEqual(classes({ method: 'quantile', classes: 5 }));
  expect(diagnose(next as StyleSpec, ZONES, context)).toEqual([]);
});
test('a change leaves the style that it was given as it was', () => {
  const spec = classes();
  const before = structuredClone(spec);
  after(spec, [
    { set: 'opacity', to: 0.5 },
    { set: 'palette', to: 'diverging' },
  ]);
  expect(spec).toEqual(before);
});
test('a count on areas is told, with its division as a remedy', () => {
  const next = after(neutralSpec('single'), [{ set: 'field', to: 'repairs' }]) as StyleSpec;
  expect(next).toMatchObject({ type: 'classes', field: 'repairs' });
  const [finding] = diagnose(next, ZONES, context);
  expect(finding?.kind).toBe('raw-count');
  const fix = finding?.fixes.find(({ label }) => label === 'normalise');
  expect(changeSpec(next, { set: 'normalise', to: 'people' }, room())).toEqual(fix?.spec);
});
test('any type is a valid style, or is refused', () => {
  for (const from of styleTypeSchema.options)
    for (const to of styleTypeSchema.options) {
      const field = from === 'single' ? null : 'rate';
      const spec = { ...neutralSpec(from), field, second: from === 'color-size' ? field : null };
      const next = changeSpec(spec, { set: 'type', to }, room());
      if (next) expect(styleSpecSchema.safeParse(next).error, `${from} to ${to}`).toBeUndefined();
      // One symbol has no field to show, and a heat map is for points.
      const isPossible = to === 'single' || (from !== 'single' && to !== 'heatmap');
      expect(next !== null, `${from} to ${to}`).toBe(isPossible);
    }
});
test('another field keeps the type that can show it, or takes one that can', () => {
  const next = (spec: StyleSpec, to: string) => changeSpec(spec, { set: 'field', to }, room());
  expect(next(classes({ method: 'quantile', title: 'Taux' }), 'people')).toMatchObject({
    ...{ type: 'classes', field: 'people', method: 'quantile', title: null },
  });
  expect(next(classes(), 'kind')).toMatchObject({ type: 'categories', field: 'kind' });
  expect(next({ ...neutralSpec('color-size'), field: 'rate', second: 'rate' }, 'people')).toMatchObject({
    ...{ type: 'color-size', field: 'people', second: 'people' },
  });
  expect(next(classes(), 'gone')).toBeNull();
});
test('limits by hand do not stay with another method or another count', () => {
  const manual = classes({ method: 'manual', classes: 3, limits: [1, 2] });
  expect(changeSpec(manual, { set: 'classes', to: 4 }, room())).toMatchObject({
    ...{ method: 'natural-breaks', classes: 4, limits: null },
  });
  expect(changeSpec(manual, { set: 'method', to: 'quantile' }, room())).toMatchObject({ limits: null });
});
test('what this type has no use for is refused', () => {
  const sizes = { ...neutralSpec('size'), field: 'rate' };
  for (const change of [
    { set: 'method', to: 'quantile' },
    { set: 'classes', to: 5 },
    { set: 'palette', to: 'diverging' },
    { set: 'reversed', to: true },
  ] satisfies StyleChange[])
    expect(changeSpec(sizes, change, room()), change.set).toBeNull();
  const kinds = { ...neutralSpec('categories'), field: 'kind' };
  expect(changeSpec(kinds, { set: 'normalise', to: 'people' }, room())).toBeNull();
  // By itself, or by what is no number.
  expect(changeSpec(classes(), { set: 'normalise', to: 'rate' }, room())).toBeNull();
  expect(changeSpec(classes(), { set: 'normalise', to: 'kind' }, room())).toBeNull();
});
test('a division can be taken away', () => {
  const divided = classes({ field: 'repairs', normalise: { by: 'field', field: 'people' } });
  expect(changeSpec(divided, { set: 'normalise', to: null }, room())?.normalise).toBeNull();
});
test('a palette keeps its direction and its centre', () => {
  const next = after(classes({ palette: { kind: 'diverging', reversed: false, center: 12 } }), [
    { set: 'reversed', to: true },
  ]);
  expect(next?.palette).toEqual({ kind: 'diverging', reversed: true, center: 12 });
  const back = changeSpec(next as StyleSpec, { set: 'palette', to: 'sequential' }, room());
  expect(back?.palette).toEqual({ kind: 'sequential', reversed: true });
});

test('a hue gives a colour of the skin, the nearest one', () => {
  const colors = (to: (typeof HUES)[number], freeColors = true) =>
    changeSpec(classes(), { set: 'palette', to }, room({ freeColors }))?.palette;
  // The ordered palette of the skin is blue already.
  expect(colors('blue')).toEqual({ kind: 'sequential', reversed: false });
  expect(colors('green')).toEqual({ kind: 'custom', colors: ['#1f7a45'] });
  expect(colors('purple')).toEqual({ kind: 'custom', colors: ['#7a4fa3'] });
  const own = [...DEFAULT_THEME.series, ...Object.values(DEFAULT_THEME.colors)];
  for (const hue of HUES) {
    const palette = colors(hue);
    if (palette?.kind === 'custom') expect(own).toContain(palette.colors[0]);
    // Without free colours, what the skin has is all there is.
    expect(colors(hue, false)).toEqual({ kind: 'sequential', reversed: false });
  }
});
test('the policy of the layer is that of the panel', () => {
  const only = (changes: Partial<LayerPolicy>) => room({ policy: { ...POLICY, ...changes } });
  const change = (to: 'gradient' | 'size') => ({ set: 'type', to }) as const;
  expect(changeSpec(classes(), change('gradient'), only({ types: ['classes', 'size'] }))).toBeNull();
  expect(changeSpec(classes(), change('size'), only({ types: ['classes', 'size'] }))).not.toBeNull();
  const series = only({ palettes: ['series'] });
  expect(changeSpec(classes(), { set: 'palette', to: 'sequential' }, series)).toBeNull();
  expect(changeSpec(classes(), { set: 'palette', to: 'green' }, series)).toBeNull();
});

const greys = (spec: StyleSpec) =>
  [
    ...(spec.palette.kind === 'custom' ? spec.palette.colors : ['none']),
    spec.outline?.color ?? '#000000',
  ].every((color) => /^#(..)\1\1$/.test(color));
const NIGHT = {
  ...DEFAULT_THEME,
  colors: { ...DEFAULT_THEME.colors, background: '#14181d', text: '#f2f4f6' },
};
test('in grey, every type is still read, on light and on dark, on areas, points and lines', () => {
  for (const theme of [DEFAULT_THEME, NIGHT])
    for (const geometry of ['polygon', 'point', 'line'] as const)
      for (const type of styleTypeSchema.options) {
        const layer = { ...ZONES, geometry };
        const field = type === 'single' ? null : type === 'categories' ? 'kind' : 'rate';
        const spec = {
          ...neutralSpec(type),
          field,
          second: type === 'color-size' ? field : null,
          classes: 7,
        };
        const grey = inGrey(spec, room({ layer, theme })) as StyleSpec;
        expect(styleSpecSchema.safeParse(grey).error).toBeUndefined();
        expect(greys(grey), type).toBe(true);
        const found = diagnose(grey, layer, { ...context, theme, freeColors: true, categories: 6 });
        expect(
          found.map(({ kind }) => kind),
          `${type} ${geometry} ${theme.colors.background}`,
        ).toEqual([]);
      }
});
test('in grey, the strong end stays on its side', () => {
  const ends = (reversed: boolean) => {
    const grey = inGrey(classes({ palette: { kind: 'sequential', reversed } }), room());
    return grey?.palette.kind === 'custom' ? grey.palette.colors : [];
  };
  expect(ends(true)).toEqual(ends(false).toReversed());
});
test('greys are chosen colours: without the right to choose, there are none', () => {
  expect(inGrey(classes(), room({ freeColors: false }))).toBeNull();
  expect(inGrey(classes(), room({ policy: { ...POLICY, palettes: ['sequential'] } }))).toBeNull();
});
