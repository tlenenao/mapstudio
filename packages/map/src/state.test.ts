import { type LayerSetting, neutralLayer, neutralSpec, type Renderer } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { isEmptyDrawing } from './facts.ts';
import {
  differences,
  fieldsOf,
  fittingScale,
  isTrueToScale,
  isWholeWorld,
  type MapState,
  plainAddress,
} from './state.ts';

const ZONES = 'https://maps.example/server/rest/services/z/FeatureServer/0';
const drawing = (color: [number, number, number, number]): Renderer => ({
  type: 'simple',
  symbol: { type: 'esriSFS', style: 'esriSFSSolid', color },
});
const RED = drawing([255, 0, 0, 255]);
const STYLE = { from: null, spec: neutralSpec('single'), renderer: drawing([0, 0, 255, 255]) };
const STATE: MapState = {
  ...{ webmap: '0'.repeat(32), rotation: 0, extent: null, wkid: null, widthMm: 180, where: {} },
  basemap: { source: { from: 'web-map' }, opacity: 1, grey: false },
  layers: [{ ...neutralLayer('zones', ZONES), style: STYLE }, neutralLayer('rounds', ZONES)],
};
function withLayer(state: MapState, key: string, change: (layer: LayerSetting) => void): MapState {
  const after = structuredClone(state);
  change(after.layers.find((layer) => layer.key === key) as LayerSetting);
  return after;
}

test('a new colour changes the renderer only', () => {
  const after = withLayer(STATE, 'zones', (layer) => {
    layer.style = { ...STYLE, renderer: RED };
  });
  expect(differences(STATE, after)).toEqual([{ kind: 'renderer', key: 'zones', renderer: RED }]);
});
test('the same state changes nothing', () => {
  expect(differences(STATE, structuredClone(STATE))).toEqual([]);
});
// The range of scales of a style replaces that of the web map, even when it has no limit.
test('a style that is removed gives back the original drawing, and its scales', () => {
  const after = withLayer(STATE, 'zones', (layer) => {
    layer.style = null;
  });
  expect(differences(STATE, after)).toEqual([
    { kind: 'renderer', key: 'zones', renderer: null },
    { kind: 'layer', key: 'zones' },
  ]);
});
test('a layer that is no longer in the settings is as in the web map again', () => {
  const after = { ...STATE, layers: STATE.layers.slice(1) };
  expect(differences(STATE, after)).toEqual([
    { kind: 'layers' },
    { kind: 'renderer', key: 'zones', renderer: null },
    { kind: 'layer', key: 'zones' },
  ]);
});
test('a filter, a visibility, an opacity and a range of scales change the layer, not its drawing', () => {
  expect(differences(STATE, { ...STATE, where: { zones: 'a = 1' } })).toEqual([
    { kind: 'layer', key: 'zones' },
  ]);
  for (const change of [
    { visible: false },
    { opacity: 0.5 },
    { style: { ...STYLE, spec: { ...STYLE.spec, scales: { min: null, max: 50_000 } } } },
  ])
    expect(
      differences(
        STATE,
        withLayer(STATE, 'zones', (layer) => Object.assign(layer, change)),
      ),
    ).toEqual([{ kind: 'layer', key: 'zones' }]);
});
test('the order and the added layers', () => {
  expect(differences(STATE, { ...STATE, layers: STATE.layers.toReversed() })).toEqual([{ kind: 'layers' }]);
  const added = { ...neutralLayer('new', ZONES), added: true, style: { ...STYLE, renderer: RED } };
  expect(differences(STATE, { ...STATE, layers: [...STATE.layers, added] })).toEqual([
    { kind: 'layers' },
    { kind: 'renderer', key: 'new', renderer: RED },
    { kind: 'layer', key: 'new' },
  ]);
});
test('another address for the same key takes everything again', () => {
  const after = withLayer(STATE, 'rounds', (layer) => {
    layer.url = ZONES.replace(/0$/, '1');
  });
  expect(differences(STATE, after)).toEqual([
    { kind: 'layers' },
    { kind: 'renderer', key: 'rounds', renderer: null },
    { kind: 'layer', key: 'rounds' },
  ]);
});
test('the place, the background and its look are apart', () => {
  const kinds = (after: Partial<MapState>) =>
    differences(STATE, { ...STATE, ...after }).map(({ kind }) => kind);
  expect(kinds({ rotation: 30 })).toEqual(['place']);
  expect(kinds({ widthMm: 90 })).toEqual(['place']);
  expect(kinds({ extent: { x: 1, y: 2, wkid: 3857, scale: 5000 } })).toEqual(['place']);
  expect(kinds({ basemap: { ...STATE.basemap, source: { from: 'none' } } })).toEqual(['basemap']);
  expect(kinds({ basemap: { ...STATE.basemap, grey: true } })).toEqual(['look']);
  expect(kinds({ basemap: { ...STATE.basemap, opacity: 0.2 } })).toEqual(['look']);
});
test('another web map or projection makes another map, whatever else changes', () => {
  const others = { rotation: 12, layers: [] };
  expect(differences(STATE, { ...STATE, ...others, webmap: null })).toEqual([{ kind: 'map' }]);
  expect(differences(STATE, { ...STATE, ...others, wkid: 32625 })).toEqual([{ kind: 'map' }]);
});

test('an extent fits whole in its frame', () => {
  // 1 800 m on 180 mm: 1:10 000.
  expect(fittingScale({ width: 1800, height: 10 }, { width: 180, height: 120 })).toBeCloseTo(10_000);
  expect(fittingScale({ width: 10, height: 1800 }, { width: 180, height: 120 })).toBeCloseTo(15_000);
});
test('a scale is given only where a metre of map is one of ground, or can be corrected', () => {
  const metres = { isGeographic: false, metersPerUnit: 1 };
  for (const wkid of [3857, 102100, 32625, 2154]) expect(isTrueToScale({ wkid, ...metres })).toBe(true);
  // The world in one image: its scale is true nowhere, or on one line only.
  for (const wkid of [3395, 54004, 54030, 53004, 6933, 8857, null])
    expect(isTrueToScale({ wkid, ...metres })).toBe(false);
  expect(isTrueToScale({ wkid: 4326, isGeographic: true, metersPerUnit: 111_194 })).toBe(false);
  // Feet.
  expect(isTrueToScale({ wkid: 2263, isGeographic: false, metersPerUnit: 0.3048 })).toBe(false);
});
test('a drawing that has no symbol is told from one that the SDK knows by its name', () => {
  const symbol = { type: 'esriSFS' };
  for (const drawing of [
    null,
    { type: 'simple', symbol },
    { type: 'uniqueValue', uniqueValueInfos: [{ symbol }] },
    { type: 'uniqueValue', uniqueValueGroups: [{ classes: [{ symbol }] }] },
    { type: 'uniqueValue', styleName: 'A style of the portal' },
    { type: 'uniqueValue', styleUrl: 'https://portal.example/style' },
    { type: 'classBreaks', classBreakInfos: [], defaultSymbol: symbol },
    { type: 'heatmap' },
  ])
    expect(isEmptyDrawing(drawing), JSON.stringify(drawing)).toBe(false);
  for (const type of ['simple', 'uniqueValue', 'classBreaks'])
    expect(isEmptyDrawing({ type }), type).toBe(true);
});
test('a projection that divides the equator evenly is one of the whole world', () => {
  const line = (...xs: number[]) => xs.map((x) => ({ x, y: 10 }));
  expect(isWholeWorld(line(0, 2_226_000, 4_452_000, 6_678_000))).toBe(true);
  // Transverse Mercator, whose central meridian is in the middle, then a conic one.
  expect(isWholeWorld(line(-3_500_000, -1_124_000, 1_124_000, 3_500_000))).toBe(false);
  expect(isWholeWorld([0, 1, 2, 3].map((i) => ({ x: i * 2e6, y: i ** 2 * 1e5 })))).toBe(false);
  // Out of what a projection can show.
  expect(isWholeWorld([null, ...line(1, 2, 3)])).toBe(false);
  expect(isWholeWorld(line(0, 0, 0, 0))).toBe(false);
  expect(isWholeWorld(line(Number.NaN, 1, 2, 3))).toBe(false);
});
test('the fields that a drawing reads, wherever they are', () => {
  expect(
    fieldsOf({
      ...{ type: 'classBreaks', field: 'a', normalizationField: 'b', field2: null },
      visualVariables: [{ type: 'sizeInfo', field: 'c', legendOptions: { title: 'field' } }],
      attributes: [{ field: 'd' }, { field: 'a' }],
    }),
  ).toEqual(['a', 'b', 'c', 'd']);
  expect(fieldsOf({ type: 'uniqueValue', field1: 'x', field2: 'y', uniqueValueInfos: [] })).toEqual([
    'x',
    'y',
  ]);
  expect(fieldsOf(null)).toEqual([]);
});
test('the address of a layer is plain', () => {
  expect(plainAddress('http://maps.example/server/rest/services/z/FeatureServer/?token=x#y', 3)).toBe(
    'https://maps.example/server/rest/services/z/FeatureServer/3',
  );
  expect(plainAddress('https://maps.example/server/rest/services/z/MapServer/', null)).toBe(
    'https://maps.example/server/rest/services/z/MapServer',
  );
  expect(plainAddress('https://ann:secret@maps.example/a', null)).toBe('https://maps.example/a');
  for (const none of [null, undefined, '', 'blob:x', 'not an address'])
    expect(plainAddress(none, 0)).toBeNull();
});
