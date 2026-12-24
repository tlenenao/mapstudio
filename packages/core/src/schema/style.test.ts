import { expect, test } from 'vitest';
import { neutralSpec } from '../style/index.ts';
import { labelSchema, paletteSchema, type StyleSpec, styleSpecSchema, styleTypeSchema } from './index.ts';

const CLASSES: StyleSpec = { ...neutralSpec('classes'), field: 'rate' };
const paths = (value: unknown) =>
  styleSpecSchema.safeParse(value).error?.issues.map(({ path }) => path.join('.')) ?? [];

test.each(styleTypeSchema.options)('the neutral style of type %s only waits for its fields', (type) => {
  const field = type === 'single' || type === 'heatmap' ? null : 'rate';
  const spec = { ...neutralSpec(type), field, second: type === 'color-size' ? 'cost' : null };
  expect(styleSpecSchema.parse(spec)).toEqual(spec);
  if (field) expect(paths(neutralSpec(type))).toContain('field');
  expect(neutralSpec(type)).not.toBe(neutralSpec(type));
});

test('a diverging palette needs its centre', () => {
  expect(paletteSchema.safeParse({ kind: 'diverging', reversed: false }).success).toBe(false);
  expect(paletteSchema.safeParse({ kind: 'diverging', reversed: false, center: 0 }).success).toBe(true);
});

test('a heat map may be weighted by a field', () => {
  expect(paths({ ...neutralSpec('heatmap'), field: 'cost' })).toEqual([]);
});

test('limits written by hand separate the classes', () => {
  expect(paths({ ...CLASSES, method: 'manual', classes: 3, limits: [10, 20] })).toEqual([]);
});

test.each<[string, object, string]>([
  ['an unknown property', { blend: 'xor' }, ''],
  ['a field for one symbol', { type: 'single' }, 'field'],
  ['a second field that nothing draws', { second: 'cost' }, 'second'],
  ['no second field to colour', { type: 'color-size' }, 'second'],
  ['manual classes without limits', { method: 'manual' }, 'limits'],
  ['limits that the method ignores', { limits: [1, 2, 3, 4] }, 'limits'],
  ['a limit too few', { method: 'manual', classes: 4, limits: [10, 20] }, 'limits'],
  ['limits out of order', { method: 'manual', classes: 3, limits: [20, 10] }, 'limits'],
  ['the same limit twice', { method: 'manual', classes: 3, limits: [10, 10] }, 'limits'],
  ['a share of the total, still a count', { normalise: { by: 'total', field: 'people' } }, 'normalise.by'],
  ['eight classes', { classes: 8 }, 'classes'],
  ['sizes from the largest', { size: { min: 20, max: 4 } }, 'size'],
  ['scales the wrong way round', { scales: { min: 50_000, max: 1000 } }, 'scales'],
  ['a script for a field', { field: 'a;b()' }, 'field'],
  ['a colour that is not one', { palette: { kind: 'custom', colors: ['url(x)'] } }, 'palette.colors.0'],
])('a style with %s is refused', (_, change, path) => {
  expect(paths({ ...CLASSES, ...change })).toEqual([path]);
});

test('labels are at least 7 points, and closed', () => {
  const label = {
    text: { from: 'field', field: 'name' },
    font: 'Example Sans',
    bold: false,
    size: 7,
    color: '#000000',
    halo: { color: '#ffffff', width: 1 },
    placement: 'auto',
    scales: { min: null, max: 100_000 },
    once: true,
  };
  expect(labelSchema.parse(label)).toEqual(label);
  expect(labelSchema.safeParse({ ...label, size: 6.9 }).success).toBe(false);
  expect(labelSchema.safeParse({ ...label, url: 'x' }).success).toBe(false);
  const long = { from: 'arcade', expression: 'x'.repeat(501) };
  expect(labelSchema.safeParse({ ...label, text: long }).success).toBe(false);
});
