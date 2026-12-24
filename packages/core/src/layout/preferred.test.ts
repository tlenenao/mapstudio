import { expect, test } from 'vitest';
import { type BlockType, formatIdSchema } from '../schema/index.ts';
import { type PageShape, preferredOf, shapeOfFormat } from './index.ts';

test('every format has a shape', () => {
  expect(formatIdSchema.options.map((format) => [format, shapeOfFormat(format)])).toEqual([
    ['a4-portrait', 'tall'],
    ['a4-landscape', 'wide'],
    ['a3-portrait', 'tall'],
    ['a3-landscape', 'wide'],
    ['square', 'square'],
    ['story', 'tall'],
    ['slide', 'wide'],
    ['banner', 'strip'],
  ]);
});
test('a chart prefers width on a wide page, a figure takes more of a tall one', () => {
  const sizes = (type: BlockType) =>
    (['tall', 'square', 'wide', 'strip'] satisfies PageShape[]).map((shape) => {
      const { cols, rows } = preferredOf({ type }, shape);
      return `${cols} × ${rows}`;
    });
  expect(sizes('chart')).toEqual(['6 × 4', '6 × 4', '6 × 3', '6 × 3']);
  expect(sizes('kpi')).toEqual(['4 × 2', '3 × 2', '3 × 2', '3 × 2']);
  expect(sizes('map')).toEqual(['8 × 6', '8 × 6', '8 × 6', '8 × 6']);
});
test('only a chart keeps its proportions', () => {
  expect(preferredOf({ type: 'chart' }, 'tall').stretches).toBe(false);
  expect(preferredOf({ type: 'map' }, 'tall').stretches).toBeUndefined();
});
