import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { deploymentSchema } from './deployment.ts';

const example = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../deploy/deployment.example.json'), 'utf8'),
);
const [zone, sector] = example.zonings;
const under = (zoning: string | null) => zoning && { zoning, field: 'parent_code' };
const chain = (...links: [string, string | null][]) => ({
  zonings: links.map(([id, parent]) => ({ ...zone, id, parent: under(parent) })),
});
const problems = (input: unknown) =>
  deploymentSchema.safeParse(input).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);

test('the example of the repository is accepted as it is', () => {
  expect(deploymentSchema.parse(example)).toEqual(example);
  expect([zone.id, zone.parent.zoning, sector.id, sector.parent]).toEqual(['zone', 'sector', 'sector', null]);
});
test('whatever is absent is empty', () => {
  expect(deploymentSchema.parse({})).toEqual({
    ...{ zonings: [], licences: [], defaultLicence: null, projection: null, charter: null },
    maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
  });
  // Of the maps too, each part.
  expect(deploymentSchema.parse({ maps: { freeColors: true } }).maps).toEqual({
    ...{ printUrl: null, basemap: null, labelFonts: [], freeColors: true },
  });
});
test.each<[string, object, string[]]>([
  ['a parent that does not exist', chain(['a', 'gone']), ['zonings.0.parent.zoning: no such zoning']],
  ['a zoning under itself', chain(['a', 'a']), ['zonings.0.parent.zoning: a cycle']],
  [
    'a cycle, and a zoning under it',
    chain(['a', 'b'], ['b', 'c'], ['c', 'b']),
    ['zonings.1.parent.zoning: a cycle', 'zonings.2.parent.zoning: a cycle'],
  ],
  ['an identifier given twice', chain(['a', null], ['a', null]), ['zonings.1.id: given twice']],
  [
    'a licence given twice',
    { licences: [1, 2].map(() => ({ id: 'open', name: 'Licence ouverte' })) },
    ['licences.1.id: given twice'],
  ],
  ['an unknown default licence', { defaultLicence: 'open' }, ['defaultLicence: no such licence']],
])('refuses %s, and says where', (_, input, expected) => {
  expect(problems(input)).toEqual(expected);
});
test('refuses anything else', () => {
  for (const wrong of [
    null,
    [],
    { zoning: [] },
    { projection: 'EPSG:3857' },
    { projection: 0 },
    { charter: {} },
    { maps: { printUrl: 'https://server.example/print?token=x' } },
    { maps: { basemap: 'the light one' } },
    { maps: { fonts: [] } },
    // The word that means the default one, in an infographic.
    { licences: [{ id: 'default', name: 'Licence' }] },
    { zonings: Array.from({ length: 50_001 }, () => 1) },
  ])
    expect(deploymentSchema.safeParse(wrong).success).toBe(false);
});
test('a chain of parents is no cycle', () => {
  expect(problems(chain(['a', 'b'], ['b', 'c'], ['c', null], ['d', 'b']))).toBe(undefined);
});
