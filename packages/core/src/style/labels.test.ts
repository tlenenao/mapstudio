import { expect, test } from 'vitest';
import type { Label } from '../schema/style.ts';
import { labelDensity, labelingInfoOf, placementsOf, readsElsewhere } from './labels.ts';

const LABEL: Label = {
  ...{ text: { from: 'field', field: 'name' }, font: 'Example Sans', bold: true, size: 9, color: '#102030' },
  ...{ halo: { color: '#ffffff', width: 1 }, placement: 'below', once: true },
  scales: { min: 1000, max: 50_000 },
};
const arcade = (expression: string): Label => ({ ...LABEL, text: { from: 'arcade', expression } });

test('a label as the ArcGIS REST API writes it', () => {
  expect(labelingInfoOf(LABEL, 'point')).toEqual([
    {
      labelExpressionInfo: { expression: '$feature["name"]' },
      labelPlacement: 'esriServerPointLabelPlacementBelowCenter',
      repeatLabel: false,
      minScale: expect.closeTo(50_000, 0),
      maxScale: expect.closeTo(1000, 0),
      symbol: {
        ...{ type: 'esriTS', color: [16, 32, 48, 255], haloColor: [255, 255, 255, 255], haloSize: 1 },
        font: { family: 'Example Sans', size: 9, style: 'normal', weight: 'bold' },
      },
    },
  ]);
  const [bare] = labelingInfoOf({ ...LABEL, halo: null, scales: { min: null, max: null } }, 'polygon');
  expect(bare).toMatchObject({
    ...{ minScale: 0, maxScale: 0, labelPlacement: 'esriServerPolygonPlacementAlwaysHorizontal' },
  });
  expect(bare).not.toHaveProperty('symbol.haloSize');
});
test('its size against the map is the same at any zoom of the page', () => {
  for (const zoom of [0.5, 2]) {
    const [info] = labelingInfoOf(LABEL, 'line', 1 / zoom) as [{ minScale: number; symbol: object }];
    expect(info.symbol).toMatchObject({ haloSize: zoom, font: { size: 9 * zoom } });
    expect(info.minScale * zoom).toBeCloseTo(50_000, 0);
  }
});
test('each place exists for its shape; another one gives the automatic place', () => {
  expect(placementsOf('point')).toEqual(['auto', 'above', 'center', 'below', 'right']);
  expect(placementsOf('polygon')).toEqual(['auto']);
  expect(labelingInfoOf({ ...LABEL, placement: 'right' }, 'line')).toMatchObject([
    { labelPlacement: 'esriServerLinePlacementAboveAlong' },
  ]);
  expect(labelingInfoOf(LABEL, null)).toEqual([]);
});
test.each([
  'Count(FeatureSetByPortalItem(Portal("https://example.org"), "0"))',
  'featuresetbyname($datastore, "x")',
  'var f = Portal; f("https://example.org")',
  'GetUser().username',
  'First($layer).name',
  '$map',
  'GetFeatureSet($feature)',
  'import "x" as y',
])('an expression that reads something else is never drawn: %s', (expression) => {
  expect(readsElsewhere(expression)).toBe(true);
  expect(labelingInfoOf(arcade(expression), 'point')).toEqual([]);
});
test.each([
  '$feature.name + " €"',
  'Round($feature["ratio"], 1) + " %"',
  '$feature.portal + $feature["featureset"]',
  'When($view.scale < 5000, $feature.name, "")',
  '"Importance"',
])('an expression on its feature is kept: %s', (expression) => {
  expect(readsElsewhere(expression)).toBe(false);
  expect(labelingInfoOf(arcade(expression), 'point')).toMatchObject([
    { labelExpressionInfo: { expression } },
  ]);
});
test('labels are counted on 100 cm² of paper', () => {
  expect(labelDensity(60, 100, 100)).toBe(60);
  expect(labelDensity(60, 200, 100)).toBe(30);
});
