import { expect, test } from 'vitest';
import { formatIdSchema } from '../schema/index.ts';
import { shapeOfFormat } from './index.ts';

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
