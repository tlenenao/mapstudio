import {
  DEFAULT_THEME,
  type LayerFacts,
  type LayerSetting,
  type MapStyle,
  neutralLayer,
  neutralSpec,
  type Renderer,
  rendererSchema,
  resolve,
  type Statistics,
  type StyleSpec,
  type VisualVariable,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import {
  applyStyle,
  createStyleClient,
  exportDrawingInfo,
  newerOf,
  obstacleOf,
  type Shared,
  styleFrom,
} from './library.ts';

const URL = 'https://portal.example/server/rest/services/A/FeatureServer/0';
const symbol: Extract<Renderer, { type: 'simple' }>['symbol'] = {
  ...{ type: 'esriSFS', style: 'esriSFSSolid' },
  color: [1, 2, 3, 255],
};
const renderer: Renderer = {
  type: 'classBreaks',
  field: 'ratio',
  classBreakInfos: [30, 60].map((classMaxValue) => ({ classMaxValue, label: '', symbol })),
};
const spec = { ...neutralSpec('classes'), field: 'ratio' };
const labels = {
  ...{ text: { from: 'field', field: 'name' }, font: 'Noto Sans', bold: true, size: 9, color: '#102030' },
  ...{ halo: { color: '#ffffff', width: 1 }, placement: 'above', once: true },
  scales: { min: 1000, max: 50_000 },
} as const satisfies NonNullable<MapStyle['labels']>;
const style: MapStyle = {
  ...{ id: 'mine', version: 2, name: 'Mine', layer: URL, spec, renderer, edited: false },
  ...{ labels: null, groups: [] },
};
const setting: LayerSetting = {
  ...neutralLayer('zones', URL),
  style: { from: null, spec, renderer, edited: true },
  labels,
};
const facts = (...names: string[]) =>
  ({
    ...{ key: 'zones', url: URL, title: 'Zones', geometry: 'polygon', sublayers: [] },
    fields: names.map((name) => ({ name, alias: name, kind: 'number' })),
  }) as unknown as LayerFacts;
const read = async (file: Blob) => JSON.parse(await file.text());

test('a style that was saved, read again and applied elsewhere gives the same drawing, to the byte', async () => {
  let sent = '';
  const client = createStyleClient(async (method, path, { body } = {}) => {
    if (method === 'POST') {
      sent = JSON.stringify((body as { content: unknown }).content);
      return Response.json({ version: 1 });
    }
    expect(path).toBe(`/api/styles?layer=${encodeURIComponent(URL)}`);
    return Response.json({ items: [{ style: JSON.parse(sent), mine: true, owner: 'amber' }] });
  });
  const kept = styleFrom(setting, { id: 'new', version: 1, name: 'New', groups: [] });
  await client.save(null, kept as MapStyle);
  const [found] = await client.list(URL);
  const other = neutralLayer('other', URL);
  applyStyle(other, (found as Shared).style);
  expect(JSON.stringify(other.style?.renderer)).toBe(JSON.stringify(renderer));
  expect(other.style).toEqual({ from: 'new@1', spec, renderer, edited: true });
  expect(other.labels).toEqual(labels);
});
test('nothing to keep: no style, or not a feature layer', () => {
  const about = { id: 'new', version: 1, name: 'New', groups: [] };
  expect(styleFrom(null, about)).toBeNull();
  expect(styleFrom(neutralLayer('zones', URL), about)).toBeNull();
  expect(styleFrom({ ...setting, labels: 'none' }, about)?.labels).toBeNull();
});
test('a style without labels leaves those of the layer, and never shares its objects', () => {
  const other = { ...neutralLayer('other', URL), labels: 'none' as const };
  applyStyle(other, style);
  expect(other.labels).toBe('none');
  expect(other.style?.renderer).not.toBe(style.renderer);
});
test('another answer than that of the service is a failure', async () => {
  const client = createStyleClient(async () => new Response('<html>'));
  await expect(client.list(URL)).rejects.toMatchObject({ code: 'unavailable' });
});

test('a newer version is only told', () => {
  const items = [{ style, mine: false, owner: 'amber' }];
  expect(newerOf('mine@1', items)).toBe(style);
  expect(newerOf('mine@2', items)).toBeNull();
  expect(newerOf('gone@1', items)).toBeNull();
  expect(newerOf(null, items)).toBeNull();
});

test('why a style cannot be applied', () => {
  const judge = () => undefined;
  expect(obstacleOf(style, facts('RATIO'), judge)).toBeNull();
  expect(obstacleOf(style, facts('other'), judge)).toBe('field');
  // Of the labels, and of a drawing that an expert wrote.
  expect(obstacleOf({ ...style, labels }, facts('ratio'), judge)).toBe('field');
  expect(obstacleOf({ ...style, spec: null }, facts('other'), judge)).toBe('field');
  const refused: LayerSetting[] = [];
  const refuse = (one: LayerSetting) => {
    refused.push(one);
    return 'palette' as const;
  };
  expect(obstacleOf(style, facts('ratio'), refuse)).toBe('palette');
  expect(refused[0]).toMatchObject({ url: URL, style: { spec, renderer }, filters: [] });
});

test('a style for features of another shape', () => {
  const judge = () => undefined;
  const heat: Renderer = {
    ...{ type: 'heatmap', field: 'ratio', radius: 20, minDensity: 0, maxDensity: 1 },
    colorStops: [0, 1].map((ratio) => ({ ratio, color: [255, 0, 0, 255 * ratio] })),
  };
  const line: Renderer = {
    type: 'simple',
    symbol: { type: 'esriSLS', style: 'esriSLSSolid', color: [0, 0, 0, 255], width: 2 },
  };
  const zones = facts('ratio');
  expect(obstacleOf({ ...style, spec: null, renderer: heat }, zones, judge)).toBe('geometry');
  expect(obstacleOf({ ...style, spec: null, renderer: line }, zones, judge)).toBe('geometry');
  expect(obstacleOf(style, { ...zones, geometry: 'point' }, judge)).toBe('geometry');
  const points = { ...zones, geometry: 'point' } as const;
  expect(obstacleOf({ ...style, spec: null, renderer: heat }, points, judge)).toBeNull();
});

test('where no drawing is written by hand, that of a style comes from its settings', () => {
  const closed = ({ style }: LayerSetting) => (style?.spec ? undefined : ('expert' as const));
  const layer = facts('ratio', 'total', 'name');
  const why = (changes: Partial<MapStyle>, judge: Parameters<typeof obstacleOf>[2] = closed) =>
    obstacleOf({ ...style, ...changes }, layer, judge);
  const unique: Renderer = {
    ...{ type: 'uniqueValue', field1: 'name', defaultSymbol: symbol },
    uniqueValueInfos: [{ value: 'A', symbol }],
  };
  const colorInfo = {
    ...{ type: 'colorInfo', field: 'ratio' },
    stops: [1, 2].map((value) => ({ value, color: [value, 0, 0, 255] })),
  } as unknown as VisualVariable;
  expect(why({})).toBeNull();
  // Symbols changed by hand: the policy judges them, and the settings still say what is drawn.
  expect(why({ edited: true })).toBeNull();
  expect(why({ renderer: unique })).toBe('expert');
  expect(why({ renderer: unique, edited: true })).toBe('expert');
  expect(why({ renderer: unique }, () => undefined)).toBeNull();
  for (const changes of [
    { field: 'total' },
    { normalizationType: 'esriNormalizeByField', normalizationField: 'total' },
    { normalizationType: 'esriNormalizeByLog' },
    { visualVariables: [colorInfo] },
  ])
    expect([changes, why({ renderer: { ...renderer, ...changes } as Renderer })]).toEqual([
      changes,
      'expert',
    ]);
  expect(why({ spec: { ...spec, normalise: { by: 'field', field: 'total' } } })).toBe('expert');
});
test('every drawing of the panel comes from its settings', () => {
  const closed = ({ style }: LayerSetting) => (style?.spec ? undefined : ('expert' as const));
  const about = { field: 'ratio', normalise: { by: 'field', field: 'total' } } as const;
  const range = { min: 0, max: 10 };
  const ways: [StyleSpec['type'], Statistics, Partial<StyleSpec>?][] = [
    ['single', { kind: 'none' }, { field: null }],
    ['categories', { kind: 'values', values: [{ value: 'A', count: 2 }] }],
    ['classes', { kind: 'classes', limits: [3, 6], ...range }],
    ['classes', { kind: 'none' }],
    ['gradient', { kind: 'range', ...range }],
    ['gradient', { kind: 'range', min: 3, max: 3 }],
    ['size', { kind: 'range', ...range }],
    ['color-size', { kind: 'two-ranges', size: range, color: range }, { second: 'name' }],
    ['color-size', { kind: 'two-ranges', size: range, color: { min: 3, max: 3 } }, { second: 'name' }],
    ['dot-density', { kind: 'dots', perDot: 5 }],
    ['heatmap', { kind: 'heat', radius: 9, maxDensity: 1 }],
    ['heatmap', { kind: 'heat', radius: 9, maxDensity: 1 }, { field: null }],
  ];
  for (const geometry of ['point', 'line', 'polygon'] as const)
    for (const [type, statistics, changes] of ways) {
      const only = { 'dot-density': 'polygon', heatmap: 'point' }[type as string] ?? geometry;
      if (only !== geometry) continue;
      const layer = { ...facts('ratio', 'total', 'name'), geometry };
      const spec = { ...neutralSpec(type), ...about, ...changes };
      const renderer = resolve(spec, statistics, layer, DEFAULT_THEME);
      const found = obstacleOf({ ...style, spec, renderer }, layer, closed);
      expect([geometry, type, found]).toEqual([geometry, type, null]);
    }
});

test('the exported file: a drawing that ArcGIS reads, without an address', async () => {
  const text = await exportDrawingInfo({ ...setting, opacity: 0.75 }).text();
  expect(text).not.toMatch(/https?:|token/);
  const info = JSON.parse(text);
  expect(Object.keys(info)).toEqual(['renderer', 'labelingInfo', 'transparency']);
  expect(rendererSchema.parse(info.renderer)).toEqual(renderer);
  expect(info.transparency).toBe(25);
  expect(info.labelingInfo).toEqual([
    {
      labelExpressionInfo: { expression: '$feature["name"]' },
      labelPlacement: 'esriServerPolygonPlacementAlwaysHorizontal',
      // The first one is the farthest.
      ...{ minScale: 50_000, maxScale: 1000, repeatLabel: false },
      symbol: {
        ...{ type: 'esriTS', color: [16, 32, 48, 255], haloColor: [255, 255, 255, 255], haloSize: 1 },
        font: { family: 'Noto Sans', size: 9, style: 'normal', weight: 'bold' },
      },
    },
  ]);
});
test('the exported file, for points and without labels', async () => {
  const drawn = { from: null, spec: null, edited: false };
  const points: Renderer = {
    type: 'simple',
    symbol: { type: 'esriSMS', style: 'esriSMSCircle', color: [1, 2, 3, 255], size: 6 },
  };
  const file = exportDrawingInfo({ ...setting, style: { ...drawn, renderer: points } });
  expect((await read(file)).labelingInfo[0].labelPlacement).toBe('esriServerPointLabelPlacementAboveCenter');
  const none = await read(exportDrawingInfo({ ...setting, labels: 'none' }));
  expect(none.labelingInfo).toBeNull();
  expect(none.transparency).toBe(0);
});
