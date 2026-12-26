import {
  type LayerFacts,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type PageTheme,
  pageOf,
  resolve,
  SKINS,
  type Statistics,
  type StyleSpec,
  themeOf,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { followSkin, type LayerStyle, recoloured } from './redraw.ts';

const [first, second] = ['editorial@1', 'institutional@1'].map((ref) => themeOf(ref, SKINS) as PageTheme) as [
  PageTheme,
  PageTheme,
];
type Geometry = NonNullable<LayerFacts['geometry']>;
const layerOf = (geometry: Geometry) => ({ geometry, fields: [] });
const VALUES: Statistics = {
  kind: 'values',
  values: [
    { value: 'b', count: 9 },
    { value: 'a', count: 9 },
    { value: 3, count: 1 },
  ],
};
const MANY: Statistics = {
  kind: 'values',
  values: Array.from({ length: 14 }, (_, i) => ({ value: `v${i}`, count: 20 - i })),
};
const CLASSES: Statistics = { kind: 'classes', limits: [11.23, 27.91, 60.4], min: 1, max: 99 };
const RANGE: Statistics = { kind: 'range', min: 2, max: 40 };
const around = (center: number) => ({ palette: { kind: 'diverging', reversed: false, center } as const });
const CASES: [string, Geometry, StyleSpec['type'], Partial<StyleSpec>, Statistics][] = [
  ['one symbol', 'point', 'single', {}, { kind: 'none' }],
  ['one line', 'line', 'single', {}, { kind: 'none' }],
  ['categories', 'polygon', 'categories', {}, VALUES],
  ['too many categories', 'polygon', 'categories', {}, MANY],
  ['classes', 'polygon', 'classes', {}, CLASSES],
  ['classes of lines', 'line', 'classes', {}, CLASSES],
  ['classes around a centre', 'polygon', 'classes', around(30), CLASSES],
  ['a centre over the values', 'polygon', 'classes', around(200), CLASSES],
  ['a centre under the values', 'polygon', 'classes', around(-5), CLASSES],
  [
    'limits by hand, one of them out of the values',
    'polygon',
    'classes',
    { method: 'manual', classes: 4, limits: [10, 50, 500] },
    CLASSES,
  ],
  ['a gradient', 'polygon', 'gradient', {}, RANGE],
  ['a gradient around a centre', 'polygon', 'gradient', around(10), RANGE],
  ['a centre out of the gradient', 'polygon', 'gradient', around(90), RANGE],
  ['sizes', 'point', 'size', { palette: { kind: 'series' } }, RANGE],
  ['sizes over areas', 'polygon', 'size', { palette: { kind: 'series' } }, RANGE],
  [
    'two variables',
    'point',
    'color-size',
    { second: 'parts' },
    { kind: 'two-ranges', size: { min: 1, max: 9 }, color: { min: 3, max: 7 } },
  ],
  ['dots', 'polygon', 'dot-density', {}, { kind: 'dots', perDot: 123 }],
  ['a density', 'point', 'heatmap', {}, { kind: 'heat', radius: 20, maxDensity: 0.4 }],
];
const styleOf = (
  geometry: Geometry,
  type: StyleSpec['type'],
  changes: Partial<StyleSpec>,
  found: Statistics,
): LayerStyle => {
  const spec = { ...neutralSpec(type), field: type === 'single' ? null : 'repairs', ...changes };
  return { from: null, spec, renderer: resolve(spec, found, layerOf(geometry), first), edited: false };
};

test.each(CASES)('%s: only the colours change with the skin', (_, geometry, type, changes, found) => {
  const style = styleOf(geometry, type, changes, found);
  expect(recoloured(style, first)).toBeNull();
  // As the database gives it back.
  const turned = JSON.parse(JSON.stringify(style), (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).toReversed())
      : value,
  );
  expect(recoloured(turned, first)).toBeNull();
  expect(recoloured(style, second)).toEqual(
    resolve(style.spec as StyleSpec, found, layerOf(geometry), second),
  );
  expect(recoloured({ ...style, edited: true }, second)).toBeNull();
});

test('a map in the colours of the page follows its skin, and a palette that was chosen stays', () => {
  const definition = newDefinition('page-1');
  const styles = [
    styleOf('polygon', 'categories', {}, VALUES),
    styleOf('polygon', 'classes', {}, CLASSES),
    { ...styleOf('polygon', 'categories', {}, VALUES), edited: true },
    null,
  ];
  pageOf(definition).blocks.push({
    ...newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }),
    layers: styles.map((style, i) => ({ ...neutralLayer(`${i}`, null), style })),
  });
  const before = structuredClone(styles);
  followSkin(definition, second);
  const [block] = pageOf(definition).blocks;
  const now = block?.type === 'map' ? block.layers.map(({ style }) => style) : [];
  expect(now[0]?.spec).toEqual(before[0]?.spec);
  expect(now[0]?.renderer).toEqual(resolve(before[0]?.spec as StyleSpec, VALUES, layerOf('polygon'), second));
  expect(now.slice(1)).toEqual(before.slice(1));
});
