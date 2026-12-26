import { expect, test } from 'vitest';
import { resultOf } from '../charts/testing/index.ts';
import { type ComposeRequest, composeRequestSchema, DEFAULT_THEME, newDefinition } from '../index.ts';

const request: ComposeRequest = {
  ...{ definition: newDefinition('page-1'), layout: null, theme: DEFAULT_THEME, timeZone: 'Europe/Paris' },
  metadata: { author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision: 1 },
  results: [],
  about: {
    indicators: [
      {
        ref: 'repairs@1',
        name: 'Réparations',
        definition: 'Réparations terminées.',
        sentence: null,
        dimensions: [],
      },
    ],
    ...{ subjects: [], entityName: null, licences: [], defaultLicence: null },
  },
};
const one = { block: 'one', result: resultOf(), others: [], reference: null, shapes: null };
/** A zone of so many points. */
const zone = (points: number) => ({
  ...{ code: 'Z01', name: 'Zone 1' },
  rings: [Array.from({ length: points }, (_, i): [number, number] => [i, 2])],
});
const paths = (changes: object) =>
  composeRequestSchema
    .safeParse({ ...request, ...changes })
    .error?.issues.map(({ path }) => path.join('.')) ?? [];

const map = (block: string, points: number) => ({
  ...{ ...one, block },
  shapes: { zoning: 'zone', zones: [zone(points)] },
});
const named = 'n'.repeat(2001);

test.each([
  ['a map of 5 MB', [one, map('map', 300_000)]],
  ['four maps of 2 MB', ['a', 'b', 'c', 'd'].map((block) => map(block, 115_000))],
])('a page to compose has its figures, and the contours of %s', (_label, results) => {
  expect(paths({ results })).toEqual([]);
});
test('takes an image as its bytes, or as a clean drawing', () => {
  const drawing = { tag: 'svg', attributes: { viewBox: '0 0 1 1' }, children: [] };
  const bytes = { id: 'logo', type: 'image/png', base64: 'AAAA' };
  expect(paths({ images: [bytes, { id: 'sign', drawing }] })).toEqual([]);
  expect(paths({ images: [{ ...bytes, type: 'image/svg+xml' }] })).toEqual(['images.0']);
  expect(paths({ images: [{ id: 'sign', drawing: { ...drawing, tag: 'script' } }] })).toEqual(['images.0']);
});
test.each<[string, object, string]>([
  ['two results for one block', { results: [one, one] }, 'results'],
  ['rows in place of a result', { results: [{ ...one, result: [{ id: 1 }] }] }, 'results.0.result'],
  ['an unknown time zone', { timeZone: 'Mars/Base' }, 'timeZone'],
  ['a token', { token: 'abc' }, ''],
  [
    'the address of a layer',
    { about: { ...request.about, indicators: [{ ...request.about.indicators[0], source: { url: 'a' } }] } },
    'about.indicators.0',
  ],
  ['too many points', { results: [map('map', 550_000)] }, ''],
  ['a ring without a point', { results: [map('map', 0)] }, 'results.0.shapes.zones.0.rings.0'],
  [
    'the long name of a zone',
    { results: [{ ...one, shapes: { zoning: 'zone', zones: [{ ...zone(4), name: named }] } }] },
    'results',
  ],
  [
    'the long name of a source',
    { results: [{ ...one, result: { ...one.result, source: { ...one.result.source, label: named } } }] },
    'results',
  ],
])('refuses %s', (_label, changes, path) => {
  expect(paths(changes)).toContain(path);
});

test('takes what the maps say of themselves, and nothing else of them', () => {
  const facts = {
    ...{ key: 'zones', url: null, title: 'Zones', geometry: 'polygon', nameField: null, problem: null },
    ...{ fields: [{ name: 'code', alias: 'Code', kind: 'text' }], sublayers: [], visible: true, opacity: 1 },
  };
  const seen = { block: 'map', layers: [{ facts, original: null }], attributions: ['IGN'], home: null };
  const place = { area: { xmin: 1, ymin: 1, xmax: 1, ymax: 1, wkid: 3857 }, shapes: null };
  expect(paths({ maps: { seen: [seen], place } })).toEqual([]);
  expect(paths({ maps: { seen: [{ ...seen, rows: [] }], place } })).toEqual(['maps.seen.0']);
  expect(paths({ maps: { seen: Array(5).fill(seen), place } })).toEqual(['maps.seen']);
});
