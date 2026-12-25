import { expect, test } from 'vitest';
import { neutralSpec } from '../style/neutral.ts';
import { type MapStyle, mapStyleSchema, styleListSchema } from './styles.ts';

const STYLE: MapStyle = {
  id: 'by-state',
  version: 1,
  name: 'Par état',
  layer: 'https://server.example/arcgis/rest/services/Repairs/FeatureServer/0',
  spec: neutralSpec('single'),
  renderer: {
    type: 'simple',
    symbol: { type: 'esriSMS', style: 'esriSMSCircle', color: [0, 0, 0, 255], size: 8 },
  },
  labels: null,
  groups: ['b'.repeat(32)],
};
const accepts = (changes: object) => mapStyleSchema.safeParse({ ...STYLE, ...changes }).success;

test('a shared style holds a style for one layer, and the groups that see it', () => {
  expect(mapStyleSchema.parse(STYLE)).toEqual(STYLE);
  const list = { items: [{ style: STYLE, mine: true }] };
  expect(styleListSchema.parse(list)).toEqual(list);
  // Written by an expert.
  expect(accepts({ spec: null, groups: [] })).toBe(true);
  for (const wrong of [
    { name: '' },
    { layer: `${STYLE.layer}?token=x` },
    { groups: ['Atelier'] },
    { groups: Array.from({ length: 21 }, () => 'b'.repeat(32)) },
    { renderer: { type: 'script' } },
    { name: 'a\u0000' },
    { owner: 'amber' },
  ])
    expect([wrong, accepts(wrong)]).toEqual([wrong, false]);
});
