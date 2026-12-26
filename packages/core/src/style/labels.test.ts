import { expect, test } from 'vitest';
import type { Label } from '../schema/style.ts';
import { isLabelExpression, labelDensity, labelingInfoOf, placementsOf } from './labels.ts';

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
      minScale: 50_000,
      maxScale: 1000,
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
    expect(info.minScale * zoom).toBe(50_000);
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
  'while (true) { }',
  'for (;;) 1',
  'var a = 1; a',
  'function f() { return f() } f()',
  '(() => 1)()',
  'Text($view.scale, "#")',
  '$map',
  'First($layer).name',
  'Count(FeatureSetByPortalItem(Portal("https://example.org"), "0"))',
  `var a='$feature["'; Portal('https://example.org'); '"]'`,
  `'$feature["' + Portal('https://example.org') + '"]'`,
  'Text/**/(1)',
  'GetUser().username',
  'import "x" as y',
  '$feature',
  '$feature.name.length',
  'Text',
  // Each one inside another would multiply the text.
  'Replace($feature.name, "a", "aaaa")',
  'Concatenate(["", "", ""], "aaaa")',
  // Another answer at each reading.
  'Now()',
  'Random()',
  '`text`',
  '"a" "b"',
  '"a\\x"',
  '$feature.name +',
  '(1',
  '1)',
  'Text(1,)',
  '',
])('an expression out of the small language is never drawn: %s', (expression) => {
  expect(isLabelExpression(expression)).toBe(false);
  expect(labelingInfoOf(arcade(expression), 'point')).toEqual([]);
});
test.each([
  '$feature.name + " €"',
  'Round($feature["ratio"], 1) + " %"',
  '$feature.portal + $feature["featureset"]',
  'IIf($feature.ratio >= 5 && !IsEmpty($feature.name), Upper($feature.name), "")',
  'concatenate($feature.name, \'\\n\', Text(-$feature.ratio * (1.5 + 2), "#,##0.0"))',
  'When($feature.a == 1, "one",\n  $feature.a == 2, "two", "")',
  '"Import : " + $feature.name',
  '"while (true) { } $view \\"Portal(1)\\""',
])('an expression on its feature is kept: %s', (expression) => {
  expect(isLabelExpression(expression)).toBe(true);
  expect(labelingInfoOf(arcade(expression), 'point')).toMatchObject([
    { labelExpressionInfo: { expression } },
  ]);
});
test('the longest expressions are read at once', () => {
  for (const part of ['(', '!', 'Text(', '1+', '"'])
    expect(isLabelExpression(part.repeat(500)), part).toBe(false);
  expect(isLabelExpression(`${'('.repeat(249)}1${')'.repeat(249)}`)).toBe(true);
});
test('labels are counted on 100 cm² of paper', () => {
  expect(labelDensity(60, 100, 100)).toBe(60);
  expect(labelDensity(60, 200, 100)).toBe(30);
});
