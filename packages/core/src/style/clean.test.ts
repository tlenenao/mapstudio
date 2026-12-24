import { expect, test } from 'vitest';
import { rendererSchema } from '../schema/index.ts';
import { cleanRenderer } from './index.ts';

const MARKER = {
  type: 'esriSMS',
  style: 'esriSMSCircle',
  color: [1, 2, 3, 255],
  angle: 0,
  xoffset: 0,
  yoffset: 0,
  size: 8,
};
const BLUE = { ...MARKER, color: [0, 0, 255, 255] };
const INFOS = [
  { label: 'A', symbol: MARKER, value: 'x, y' },
  { symbol: BLUE, value: '3, z' },
];
const CLASSES = [
  { label: 'A', symbol: MARKER, values: [['x', 'y']] },
  { symbol: BLUE, values: [['3', 'z']] },
];
// As the SDK writes it: always both lists.
const BOTH = {
  type: 'uniqueValue',
  field1: 'kind',
  field2: 'state',
  fieldDelimiter: ', ',
  uniqueValueGroups: [{ classes: CLASSES }],
  uniqueValueInfos: INFOS,
};
const { uniqueValueGroups: _, ...ALONE } = BOTH;
const SIMPLE = { type: 'simple', symbol: MARKER };
const withGroups = (...uniqueValueGroups: unknown[]) => ({ ...BOTH, uniqueValueGroups });

test('groups that say the same as the list go away', () => {
  expect(cleanRenderer(BOTH)).toEqual({ ok: true, renderer: ALONE, themes: [] });
  expect(rendererSchema.parse(ALONE)).toEqual(ALONE);
  // One class for two values, in two groups, the keys in another order.
  const one = {
    ...ALONE,
    field2: null,
    uniqueValueInfos: ['a', 'b', 'c'].map((value) => ({ value, symbol: BLUE })),
  };
  const { type, ...rest } = BLUE;
  const groups = [
    { heading: 'Un', classes: [{ symbol: { ...rest, type }, values: [['a'], ['b']] }] },
    { classes: [{ symbol: BLUE, label: null, values: [['c']] }] },
  ];
  expect(cleanRenderer({ ...one, uniqueValueGroups: groups })).toMatchObject({ ok: true });
  expect(cleanRenderer({ ...ALONE, uniqueValueGroups: null })).toEqual({
    ok: true,
    renderer: ALONE,
    themes: [],
  });
});

test.each<[string, unknown]>([
  ['another symbol', withGroups({ classes: [{ ...CLASSES[0], symbol: BLUE }, CLASSES[1]] })],
  ['another label', withGroups({ classes: [{ ...CLASSES[0], label: 'B' }, CLASSES[1]] })],
  ['another value', withGroups({ classes: [{ ...CLASSES[0], values: [['x', 'z']] }, CLASSES[1]] })],
  ['one more class', withGroups({ classes: CLASSES }, { classes: CLASSES })],
  ['no list beside', { ...BOTH, uniqueValueInfos: undefined }],
  ['groups that are not groups', withGroups(null, 3, { classes: 'x' }, { classes: [{ values: 5 }] })],
  ['groups that are not a list', { ...BOTH, uniqueValueGroups: 'x' }],
])('groups that differ are refused: %s', (_, renderer) => {
  expect(cleanRenderer(renderer)).toEqual({ ok: false, code: 'groups-differ', path: ['uniqueValueGroups'] });
});

test('the notes of the authoring tool go away, whatever they hold', () => {
  const authoringInfo = {
    colorRamp: { type: 'algorithmic', fromColor: [1, 1, 1, 255] },
    univariateTheme: 'high-to-low',
    visualVariables: [{ type: 'colorInfo', theme: 'centered-on' }],
  };
  expect(cleanRenderer({ ...SIMPLE, authoringInfo })).toEqual({
    ok: true,
    renderer: SIMPLE,
    themes: ['high-to-low', 'centered-on'],
  });
  expect(cleanRenderer({ ...SIMPLE, authoringInfo: null })).toEqual({
    ok: true,
    renderer: SIMPLE,
    themes: [],
  });
  expect(cleanRenderer({ ...SIMPLE, authoringInfo: {} })).toEqual({ ok: true, renderer: SIMPLE, themes: [] });
  // Not cleaned: refused, never lost in silence.
  expect(rendererSchema.safeParse({ ...SIMPLE, authoringInfo }).success).toBe(false);
});
test.each<[unknown, string[]]>([
  // Nobody can say what notes of another shape mean.
  [3, ['unknown']],
  [[], ['unknown']],
  [{ univariateTheme: '' }, ['unknown']],
  [{ visualVariables: { theme: 'above-and-below' } }, ['unknown']],
  [{ visualVariables: [{ theme: 'extremes' }, null, 'x'] }, ['extremes', 'unknown']],
  [{ univariateTheme: 'above-and-below' }, ['above-and-below']],
  [
    { visualVariables: [{ theme: 'extremes' }, { theme: 'above-and-below' }] },
    ['extremes', 'above-and-below'],
  ],
  [{ univariateTheme: 'spike', visualVariables: [{ theme: 'spike' }, {}] }, ['spike']],
  [{ univariateTheme: { a: 1 } }, ['unknown']],
  [{ univariateTheme: 'x'.repeat(5000) }, ['unknown']],
])('every theme that the drawing was made for is reported: %j', (authoringInfo, themes) => {
  expect(cleanRenderer({ ...SIMPLE, authoringInfo })).toEqual({ ok: true, renderer: SIMPLE, themes });
});

test('groups that would take too much, or that are not texts, are refused without a throw', () => {
  const values = [Array(20_000).fill('a')];
  const long = {
    ...BOTH,
    fieldDelimiter: 'x'.repeat(100_000),
    uniqueValueGroups: [{ classes: [{ values }] }],
  };
  const objects = withGroups({ classes: [{ values: [[JSON.parse('{"toString":1}')]] }] });
  const eleven = { ...BOTH, fieldDelimiter: 'x'.repeat(11), uniqueValueGroups: [], uniqueValueInfos: [] };
  for (const renderer of [long, objects, eleven])
    expect(cleanRenderer(renderer)).toMatchObject({ ok: false, code: 'groups-differ' });
  expect(cleanRenderer({ ...eleven, fieldDelimiter: 'x'.repeat(10) })).toMatchObject({ ok: true });
});

test('null means absent, but for a colour', () => {
  const symbol = { ...MARKER, color: null };
  const renderer = { ...SIMPLE, label: null, visualVariables: null, symbol: { ...symbol, outline: null } };
  const cleaned = cleanRenderer(renderer);
  expect(cleaned).toEqual({ ok: true, renderer: { type: 'simple', symbol }, themes: [] });
  expect(renderer.label).toBeNull();
});

test('nothing makes it throw, and nothing unknown is hidden', () => {
  for (const json of [null, undefined, 3, 'x', [], [SIMPLE]])
    expect(cleanRenderer(json)).toEqual({ ok: false, code: 'not-a-renderer', path: [] });
  let deep: unknown = {};
  for (let i = 0; i < 100_000; i++) deep = { deep };
  const huge = { ...SIMPLE, a: Array(60_000).fill(0) };
  for (const json of [deep, huge])
    expect(cleanRenderer(json)).toEqual({ ok: false, code: 'too-large', path: [] });
  const strange = JSON.parse('{"type":"simple","__proto__":{"symbol":1},"blendMode":"xor"}');
  const cleaned = cleanRenderer(strange);
  expect(cleaned).toMatchObject({ ok: true, renderer: { blendMode: 'xor' } });
  expect(cleaned.ok && rendererSchema.safeParse(cleaned.renderer).success).toBe(false);
  expect(cleaned.ok && Object.keys(cleaned.renderer as object)).toEqual(['type', '__proto__', 'blendMode']);
});
