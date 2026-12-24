import { expect, test } from 'vitest';
import { rendererSchema, symbolSchema } from './index.ts';

const LINE = { type: 'esriSLS', style: 'esriSLSSolid', color: [110, 110, 110, 255], width: 0.4 };
const FILL = { type: 'esriSFS', style: 'esriSFSSolid', color: [236, 252, 204, 102], outline: LINE };
const MARKER = {
  type: 'esriSMS',
  style: 'esriSMSCircle',
  color: null,
  size: 8,
  angle: 0,
  xoffset: 0,
  yoffset: 0,
  // As in the documentation: an outline without its type.
  outline: { color: [0, 0, 0, 255], width: 1 },
};
const SIMPLE = { type: 'simple', symbol: FILL, label: 'Ateliers', description: '' };
const CATEGORIES = {
  type: 'uniqueValue',
  field1: 'kind',
  field2: null,
  field3: null,
  fieldDelimiter: ', ',
  defaultSymbol: MARKER,
  defaultLabel: 'Autres',
  uniqueValueInfos: [
    { value: 'bike', label: 'Vélos', symbol: MARKER },
    { value: 'phone', label: 'Téléphones', symbol: MARKER },
  ],
};
const BREAKS = {
  type: 'classBreaks',
  field: 'repairs',
  minValue: -9_007_199_254_740_991,
  normalizationType: 'esriNormalizeByField',
  normalizationField: 'people',
  classBreakInfos: [
    { classMaxValue: 10, label: 'moins de 10', symbol: FILL },
    { classMinValue: 10, classMaxValue: 20, label: 'de 10 à 20', symbol: FILL },
  ],
};
const COLOR = {
  type: 'colorInfo',
  field: 'repairs',
  stops: [
    { value: 0, color: [255, 252, 212, 255], label: '0' },
    { value: 80, color: [13, 38, 68, 255] },
  ],
};
const SIZE = {
  type: 'sizeInfo',
  field: 'repairs',
  minDataValue: 0,
  maxDataValue: 100,
  minSize: 4,
  maxSize: 30,
  valueUnit: 'unknown',
};
const FADE = {
  type: 'transparencyInfo',
  field: 'repairs',
  normalizationField: 'people',
  stops: [
    { value: 25, transparency: 85 },
    { value: 50, transparency: 0 },
  ],
};
// The three last numbers: still written next to the new ones, for old clients.
const HEAT = {
  type: 'heatmap',
  field: 'cost',
  radius: 10,
  minDensity: 0,
  maxDensity: 550,
  referenceScale: 50_000,
  blurRadius: 3,
  minPixelIntensity: 0,
  maxPixelIntensity: 25,
  authoringInfo: { fadeRatio: 0.7 },
  legendOptions: { minLabel: 'Peu', maxLabel: 'Beaucoup' },
  colorStops: [
    { ratio: 0, color: [133, 193, 200, 0] },
    { ratio: 0.01, color: [133, 193, 200, 0] },
    { ratio: 0.01, color: [133, 193, 200, 3] },
    { ratio: 1, color: [255, 255, 0, 255] },
  ],
};
const DOTS = {
  type: 'dotDensity',
  attributes: [{ field: 'people', color: [242, 60, 63, 255], label: 'Personnes' }],
  backgroundColor: [0, 0, 0, 0],
  outline: LINE,
  dotBlendingEnabled: true,
  dotValue: 100,
  dotSize: 1,
  referenceScale: 577_790,
  seed: 1,
  legendOptions: { dotLabel: 'Point', unit: 'personnes' },
};
const authoring = (theme: string, type = 'colorInfo') => ({
  ...BREAKS,
  authoringInfo: { type: 'classedColor', visualVariables: [{ type, theme, minSliderValue: 0 }] },
});
const refused = (renderer: unknown) => !rendererSchema.safeParse(renderer).success;

test.each<[string, unknown]>([
  ['one symbol', SIMPLE],
  ['categories', CATEGORIES],
  ['classes', BREAKS],
  ['a heat map', HEAT],
  ['dots', DOTS],
  ['the three variables', { ...SIMPLE, symbol: MARKER, visualVariables: [COLOR, SIZE, FADE] }],
  [
    'sizes by stops',
    {
      ...SIMPLE,
      visualVariables: [
        {
          type: 'sizeInfo',
          field: 'a',
          stops: [
            { value: 0, size: 0 },
            { value: 9, size: 20 },
          ],
        },
      ],
    },
  ],
  ['sizes over a ground', { ...BREAKS, backgroundFillSymbol: FILL, visualVariables: [SIZE] }],
  ['a permitted theme', authoring('centered-on')],
  [
    'a share of the total',
    {
      ...BREAKS,
      normalizationType: 'esriNormalizeByPercentOfTotal',
      normalizationField: undefined,
      normalizationTotal: 900,
    },
  ],
])('a renderer with %s is kept as it is', (_, renderer) => {
  expect(rendererSchema.parse(renderer)).toEqual(renderer);
});

const many = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ value: `${i}`, label: '', symbol: MARKER }));
const withVariable = (...visualVariables: object[]) => ({ ...BREAKS, visualVariables });
test.each<[string, unknown]>([
  ['an unknown property', { ...SIMPLE, blendMode: 'xor' }],
  [
    'an unknown property far inside',
    { ...SIMPLE, symbol: { ...FILL, outline: { ...LINE, effect: 'bloom' } } },
  ],
  ['an unknown type', { ...SIMPLE, type: 'flow' }],
  ['a script in a colour', { ...SIMPLE, symbol: { ...FILL, color: 'url(x)' } }],
  ['a colour out of range', { ...SIMPLE, symbol: { ...FILL, color: [0, 0, 256, 255] } }],
  ['a colour without its alpha', { ...SIMPLE, symbol: { ...FILL, color: [0, 0, 0] } }],
  ['a picture', { ...SIMPLE, symbol: { type: 'esriPMS', url: 'https://x.example/a.png' } }],
  ['a picture hidden in a symbol', { ...SIMPLE, symbol: { ...MARKER, imageData: 'AAAA' } }],
  ['a symbol of another language', { ...SIMPLE, symbol: { type: 'CIMSymbolReference', symbol: {} } }],
  ['a theme where none is read', withVariable({ ...COLOR, theme: 'above-and-below' })],
  ['a refused theme', authoring('above-and-below')],
  ['a theme of colours on sizes', authoring('centered-on', 'sizeInfo')],
  ['a script for its classes', { ...BREAKS, valueExpression: '$feature.a' }],
  ['a script for its colours', withVariable({ ...COLOR, valueExpression: '$feature.a' })],
  ['a script for its angle', { ...SIMPLE, rotationExpression: '[angle]' }],
  ['a script for its dots', { ...DOTS, attributes: [{ ...DOTS.attributes[0], valueExpression: '1' }] }],
  ['a field that is not a name', { ...BREAKS, field: '1=1; --' }],
  ['classes out of order', { ...BREAKS, classBreakInfos: BREAKS.classBreakInfos.toReversed() }],
  ['no class', { ...BREAKS, classBreakInfos: [] }],
  ['a normalisation without its field', { ...BREAKS, normalizationField: undefined }],
  ['a field that no normalisation reads', { ...BREAKS, normalizationType: undefined }],
  [
    'a total of zero',
    {
      ...BREAKS,
      normalizationType: 'esriNormalizeByPercentOfTotal',
      normalizationField: undefined,
      normalizationTotal: 0,
    },
  ],
  ['one stop', withVariable({ ...COLOR, stops: [COLOR.stops[0]] })],
  ['stops out of order', withVariable({ ...COLOR, stops: COLOR.stops.toReversed() })],
  ['the same variable twice', withVariable(COLOR, COLOR)],
  ['sizes without their bounds', withVariable({ ...SIZE, maxSize: undefined })],
  ['sizes by the scale of the view', withVariable({ ...SIZE, minSize: { type: 'sizeInfo' } })],
  ['the same category twice', { ...CATEGORIES, uniqueValueInfos: [...many(1), ...many(1)] }],
  ['51 categories', { ...CATEGORIES, uniqueValueInfos: many(51) }],
  ['groups, which would hide the list', { ...CATEGORIES, uniqueValueGroups: [] }],
  ['a heat map of the old kind only', { ...HEAT, radius: undefined }],
  [
    'a colour out of the ramp',
    { ...HEAT, colorStops: [HEAT.colorStops[0], { ratio: 1.1, color: [0, 0, 0, 0] }] },
  ],
])('a renderer with %s is refused', (_, renderer) => {
  expect(refused(renderer)).toBe(true);
});

test('fifty categories are the most', () => {
  expect(refused({ ...CATEGORIES, uniqueValueInfos: many(50) })).toBe(false);
});

test('a huge renderer gives one error, and a refusal gives its path', () => {
  expect(
    rendererSchema.safeParse({ ...CATEGORIES, uniqueValueInfos: many(60_000) }).error?.issues,
  ).toHaveLength(1);
  const { error } = rendererSchema.safeParse({
    ...SIMPLE,
    symbol: { ...FILL, outline: { ...LINE, width: -1 } },
  });
  expect(error?.issues.map(({ path }) => path)).toEqual([['symbol', 'outline', 'width']]);
});

test('a symbol alone is read by the same rules', () => {
  expect(symbolSchema.parse(MARKER)).toEqual(MARKER);
  expect(symbolSchema.safeParse({ ...LINE, marker: {} }).success).toBe(false);
});
