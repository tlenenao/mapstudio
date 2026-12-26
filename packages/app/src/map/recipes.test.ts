import { type LayerPolicy, neutralSpec, styleSpecSchema, styleTypeSchema } from '@mapstudio/core';
import { expect, test } from 'vitest';
import {
  forOtherMeasure,
  isLost,
  moveLimit,
  paletteKeyOf,
  palettesFor,
  ratiosOf,
  stepOf,
  toLimits,
  toType,
  typesFor,
} from './recipes.ts';

const ALL = { policy: null, freeColors: true };
const policy = (changes: Partial<LayerPolicy>): LayerPolicy => ({
  ...{ id: 'zones', version: 1, layer: 'https://portal.example/server/rest/services/A/FeatureServer/0' },
  ...{ types: null, palettes: null, size: null, labelFields: null, filterFields: null },
  ...{ expert: true, showsProtected: [], ...changes },
});

test('from any type to any other, the style is a valid one', () => {
  for (const from of styleTypeSchema.options)
    for (const to of styleTypeSchema.options) {
      const first = toType(neutralSpec('single'), from, 'repairs', 'polygon', ALL);
      const next = toType(first, to, 'repairs', 'polygon', ALL);
      expect(styleSpecSchema.safeParse(next).success, `${from} to ${to}`).toBe(true);
      expect(palettesFor(to, ALL), `${from} to ${to}`).toContain(paletteKeyOf(next));
    }
});
test('another type keeps what it knows, and varies its sizes', () => {
  const classes = {
    ...toLimits({ ...neutralSpec('classes'), field: 'repairs' }, [10, 20]),
    ...{ opacity: 0.5, size: { min: 7, max: 7 } },
  };
  const sizes = toType(classes, 'size', 'repairs', 'point', ALL);
  expect(sizes).toMatchObject({ opacity: 0.5, method: 'natural-breaks', limits: null });
  expect(sizes.size.max).toBeGreaterThan(sizes.size.min);
});
test('the title, the unit, the limits and the centre of a measure do not go to another one', () => {
  const old = {
    ...toLimits({ ...neutralSpec('classes'), field: 'ratio', title: 'Ratio', unit: '%' }, [10, 20]),
    palette: { kind: 'diverging', reversed: false, center: 15 } as const,
  };
  const bare = { title: null, unit: null, method: 'natural-breaks', limits: null, palette: { center: 0 } };
  expect(toType(old, 'classes', 'repairs', 'polygon', ALL)).toMatchObject(bare);
  expect(forOtherMeasure(old)).toMatchObject(bare);
  expect(toType(old, 'single', 'ratio', 'polygon', ALL)).toMatchObject({ title: null, unit: null });
  // The same one, divided or not.
  expect(toType(old, 'gradient', 'ratio', 'polygon', ALL)).toMatchObject({ title: 'Ratio', unit: '%' });
  const divided = { ...old, normalise: { by: 'field', field: 'area' } as const };
  expect(toType(divided, 'size', 'ratio', 'polygon', ALL)).toMatchObject({ title: 'Ratio', unit: '%' });
  expect(toType(divided, 'dot-density', 'ratio', 'polygon', ALL)).toMatchObject({ title: null, unit: null });
});
test('a type, a palette or a size that the policy refuses is never offered', () => {
  const allowed = {
    freeColors: true,
    policy: policy({ types: ['classes', 'size'], palettes: ['diverging'], size: { min: 5, max: 9 } }),
  };
  // Sizes have no colour of their own in what is left.
  expect(typesFor('polygon', 'number', allowed)).toEqual(['classes']);
  expect(palettesFor('classes', allowed)).toEqual(['diverging', 'diverging-reversed']);
  const next = toType(neutralSpec('single'), 'classes', 'repairs', 'point', allowed);
  expect(next.palette.kind).toBe('diverging');
  expect(next.size).toEqual({ min: 5, max: 9 });
  expect(palettesFor('classes', { policy: null, freeColors: false })).not.toContain('custom');
});
test('only the types that this shape and this field can take', () => {
  expect(typesFor('polygon', null, ALL)).toEqual(['single']);
  expect(typesFor('point', null, ALL)).toEqual(['single', 'heatmap']);
  expect(typesFor('line', 'text', ALL)).toEqual(['single', 'categories']);
  expect(typesFor('line', 'number', ALL)).not.toContain('dot-density');
  expect(typesFor('polygon', 'number', ALL)).toContain('dot-density');
});

test('a limit goes by steps, and never reaches its neighbours', () => {
  const ends = [0, 60] as const;
  expect(stepOf(...ends)).toBe(1);
  expect(moveLimit([12.3, 30, 45], 0, 13.3, ends)).toEqual([13, 30, 45]);
  expect(moveLimit([12, 30, 45], 1, 80, ends)).toEqual([12, 44, 45]);
  expect(moveLimit([12, 30, 45], 1, -5, ends)).toEqual([12, 13, 45]);
  expect(moveLimit([12, 30, 45], 0, 0, ends)).toEqual([1, 30, 45]);
  expect(moveLimit([12, 30, 45], 2, 60, ends)).toEqual([12, 30, 59]);
  // No room for one step.
  expect(moveLimit([12.2, 12.5, 12.8], 1, 13, ends)).toEqual([12.2, 12.5, 12.8]);
  expect(moveLimit([0.1, 0.2], 0, 0.3, [0, 0.5])).toEqual([0.19, 0.2]);
  // One value only.
  expect(stepOf(3, 3)).toBe(1);
});

test('the catalogue says which field is a ratio, for its own layer only', () => {
  const layerUrl = 'https://portal.example/server/rest/services/A/FeatureServer/0';
  const one = (field: string, additivity: 'sum' | 'ratio' | 'none') =>
    ({ source: { layerUrl, label: 'A' }, measure: { kind: 'mean', field }, additivity }) as never;
  const known = [one('share', 'ratio'), one('total', 'sum'), one('median', 'none')];
  const isRatio = ratiosOf(layerUrl, known, []);
  expect(['Share', 'total', 'median', 'other'].map(isRatio)).toEqual([true, false, null, null]);
  expect(ratiosOf(layerUrl.replace('/0', '/1'), known, [])('share')).toBeNull();
});
test('without the catalogue, the alias or the name says that a field is a ratio', () => {
  const layerUrl = 'https://portal.example/server/rest/services/A/FeatureServer/0';
  const number = (name: string, alias = '') => ({ name, alias, kind: 'number' as const });
  const said = (text: string) => [
    ratiosOf(layerUrl, [], [number('f1', text)])('F1'),
    ratiosOf(null, [], [number(text, 'Vélos')])(text),
  ];
  const ratios = [
    ...[
      'Vélos réparés (%)',
      'Pannes pour 100 vélos',
      'Pannes pour 1 000 vélos',
      'Pannes pour 1\u202f000 vélos',
    ],
    ...[
      'PANNES_POUR_1000',
      'Pannes p. 100',
      'Taux de panne',
      'TAUX',
      'tauxPanne',
      'part2024',
      'Part des vélos',
    ],
    ...[
      'ratio',
      'Densité',
      'DENSITE_VELOS',
      'Moyenne',
      'Âge médiane',
      'Vélos par habitant',
      'velos_par_habitant',
    ],
    ...['Indice', 'PCT_VELOS', 'repair_rate', 'Percent repaired'],
  ];
  for (const text of ratios) expect(said(text), text).toEqual([true, true]);
  const amounts = [
    ...['Partenaires', 'Départs', 'Appartements', 'Réparations', 'Indices', 'Operations', 'Ratios'],
    ...['Pannes pour 105 vélos', 'Coup 100', 'Habitants', 'Separate'],
  ];
  for (const text of amounts) expect(said(text), text).toEqual([null, null]);
  // The catalogue has the last word.
  const sum = {
    ...{ source: { layerUrl, label: 'A' }, measure: { kind: 'sum', field: 'part' }, additivity: 'sum' },
  } as never;
  expect(ratiosOf(layerUrl, [sum], [number('part', 'Part')])('part')).toBe(false);
});
test('a style is lost with any of its fields', () => {
  const fields = [{ name: 'Repairs', alias: '', kind: 'number' as const }];
  const spec = { ...neutralSpec('classes'), field: 'repairs' };
  expect(isLost(spec, fields)).toBe(false);
  expect(isLost({ ...spec, normalise: { by: 'field', field: 'gone' } }, fields)).toBe(true);
  expect(isLost(neutralSpec('single'), [])).toBe(false);
});
