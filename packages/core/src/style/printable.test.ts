import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Renderer } from '../schema/renderer.ts';
import { cleanRenderer } from './clean.ts';
import { PRINT_LIMITS_VERSION, type PrintFacts, printableProblems } from './printable.ts';

type Layer = PrintFacts['layers'][number];
const LAYER: Layer = {
  key: 'repairs',
  kind: 'feature',
  renderer: 'simple',
  themes: [],
  blendMode: 'normal',
  effect: false,
  reduction: null,
  pixelFilter: false,
  tracks: false,
  turned: false,
};
const facts = (layer: Partial<Layer> = {}, map: Partial<PrintFacts> = {}): PrintFacts => ({
  rotation: 0,
  layers: [{ ...LAYER, ...layer }],
  basemap: { raster: false, grey: false },
  ...map,
});
const found = (layer: Partial<Layer>, map?: Partial<PrintFacts>) =>
  printableProblems(facts(layer, map)).map(({ level, kind }) => `${level} ${kind}`);

test('the list is that of the version of the SDK that the map package uses', () => {
  const file = new URL('../../../map/package.json', import.meta.url);
  const { dependencies = {} } = JSON.parse(readFileSync(file, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  // None until the map package depends on the SDK. Then an update obliges to read the list again.
  const versions = Object.entries(dependencies).flatMap(([name, version]) =>
    name.startsWith('@arcgis') ? [version] : [],
  );
  expect(versions).toEqual(versions.map(() => PRINT_LIMITS_VERSION));
});

test.each(
  'average destination-atop destination-in destination-out destination-over invert lighter minus plus reflect source-atop source-in source-out vivid-light xor XOR unheard-of'.split(
    ' ',
  ),
)('the blend mode %s is not printed', (blendMode) => {
  expect(found({ blendMode })).toEqual(['blocking blend-mode']);
});
test.each(
  'color-burn color-dodge color darken difference exclusion hard-light hue lighten luminosity multiply normal overlay saturation screen soft-light'.split(
    ' ',
  ),
)('the blend mode %s is printed', (blendMode) => {
  expect(found({ blendMode })).toEqual([]);
});

test.each<[string, Partial<Layer>, string[]]>([
  ['an effect', { effect: true }, ['info effect']],
  ['an effect with a blend mode', { effect: true, blendMode: 'multiply' }, ['blocking effect-and-blend']],
  ['clusters, that the server draws', { reduction: 'cluster' }, []],
  ['clusters of a file', { kind: 'geojson', reduction: 'cluster' }, ['info cluster']],
  ['clusters drawn as pies', { reduction: 'pie-cluster' }, ['info cluster']],
  ['bins', { reduction: 'binning' }, ['info binning']],
  ['pie charts', { renderer: 'pieChart' }, ['info pie-chart']],
  ['a heat map', { renderer: 'heatmap' }, ['info heatmap']],
  ['tracks', { tracks: true }, ['info tracks']],
  ['a theme from the middle', { themes: ['above-and-below'] }, ['blocking theme']],
  ['one half of it', { themes: ['above'] }, ['info unchecked-theme']],
  ['the other half', { themes: ['below'] }, ['info unchecked-theme']],
  ['spikes', { themes: ['spike'] }, ['info unchecked-theme']],
  ['extremes and a reference', { themes: ['extremes', 'reference-size'] }, ['info unchecked-theme']],
  [
    'a bad theme behind another',
    { themes: ['extremes', 'above-and-below'] },
    ['blocking theme', 'info unchecked-theme'],
  ],
  ['an unknown theme', { themes: ['unknown'] }, ['blocking theme']],
  ['a centred theme', { themes: ['centered-on'] }, []],
  ['a filter of pixels', { kind: 'imagery', renderer: null, pixelFilter: true }, ['blocking pixel-filter']],
  ['a plain group', { kind: 'group', renderer: null }, []],
  ['a group with an effect', { kind: 'group', renderer: null, effect: true }, ['blocking group']],
  ['a blended group', { kind: 'group', renderer: null, blendMode: 'multiply' }, ['blocking group']],
  ['a layer of a scene', { kind: 'scene' }, ['blocking layer-type']],
  ['an unknown layer', { kind: 'constructor' }, ['blocking layer-type']],
  ['an unknown renderer', { renderer: 'constructor' }, ['blocking renderer']],
  ['features without a known drawing', { renderer: null }, ['blocking renderer']],
  ['tiles', { kind: 'vector-tile', renderer: null }, []],
])('%s', (_, layer, expected) => {
  expect(found(layer)).toEqual(expected);
});

test.each([
  { univariateTheme: 'above-and-below' },
  { visualVariables: [{ type: 'colorInfo', theme: 'above-and-below' }] },
  { visualVariables: [{ theme: 'high-to-low' }, { type: 'sizeInfo', theme: 'above-and-below' }] },
  { visualVariables: [{ theme: 'extremes' }, { theme: 'above-and-below' }] },
])('the theme is that of the original drawing, which the cleaned one no longer says: %j', (authoringInfo) => {
  const cleaned = cleanRenderer({ type: 'simple', authoringInfo });
  if (!cleaned.ok) throw new Error(cleaned.code);
  expect(cleaned.renderer).toEqual({ type: 'simple' });
  expect(found({ themes: cleaned.themes })).toContain('blocking theme');
});

test('both names of a renderer are read: that of the service and that of the SDK', () => {
  for (const renderer of ['uniqueValue', 'unique-value', 'classBreaks', 'class-breaks', 'dot-density'])
    expect(found({ renderer })).toEqual([]);
  expect(found({ renderer: 'pie-chart' })).toEqual(['info pie-chart']);
});

test('on a turned map, a layer sent as an image keeps no upright label or symbol', () => {
  const turned = { rotation: 30 };
  expect(found({ effect: true, turned: true }, turned)).toEqual(['info effect', 'blocking turned-image']);
  expect(found({ effect: true, turned: true }, { rotation: -360 })).toEqual(['info effect']);
  expect(found({ effect: true }, turned)).toEqual(['info effect']);
  expect(found({ turned: true }, turned)).toEqual([]);
  expect(found({ reduction: 'cluster', turned: true }, turned)).toEqual([]);
  expect(found({ reduction: 'pie-cluster', turned: true }, turned)).toContain('blocking turned-image');
  // Areas with spikes are photographed.
  expect(found({ themes: ['spike'], turned: true }, turned)).toContain('blocking turned-image');
});

test('the basemap: an image, but never with its labels on a turned map', () => {
  const basemap = (raster: boolean, grey: boolean, rotation = 0) =>
    printableProblems({ rotation, layers: [], basemap: { raster, grey } });
  expect(basemap(false, false, 30)).toEqual([]);
  expect(basemap(true, true, 30)).toEqual([
    { level: 'info', kind: 'raster-basemap', layer: null },
    { level: 'info', kind: 'grey-basemap', layer: null },
  ]);
  expect(basemap(false, true)).toEqual([{ level: 'info', kind: 'grey-basemap', layer: null }]);
  expect(basemap(false, true, 30).at(-1)).toEqual({ level: 'blocking', kind: 'turned-image', layer: null });
});

test('each problem names its layer', () => {
  const layers = [
    LAYER,
    { ...LAYER, key: 'zones', effect: true, blendMode: 'xor', themes: ['above-and-below'] },
  ];
  expect(printableProblems(facts({}, { layers }))).toEqual([
    { level: 'blocking', kind: 'theme', layer: 'zones' },
    { level: 'blocking', kind: 'blend-mode', layer: 'zones' },
    { level: 'blocking', kind: 'effect-and-blend', layer: 'zones' },
  ]);
});

// Every renderer that a definition may hold. Those of `resolve` are among them.
const TYPES: Record<Renderer['type'], true> = {
  simple: true,
  uniqueValue: true,
  classBreaks: true,
  heatmap: true,
  dotDensity: true,
};
test('every drawing of a definition can be printed, on a turned map and with labels too', () => {
  for (const renderer of Object.keys(TYPES))
    for (const themes of [[], ['high-to-low'], ['centered-on']])
      expect(
        found({ renderer, themes, turned: true }, { rotation: 30 }).filter((p) => p.startsWith('blocking')),
      ).toEqual([]);
});
