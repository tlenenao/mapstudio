import { expect, test } from 'vitest';
import { resultOf } from '../charts/testing/index.ts';
import { type ComposeRequest, composeRequestSchema, DEFAULT_THEME, newDefinition } from '../index.ts';

const request: ComposeRequest = {
  ...{ definition: newDefinition('page-1'), layout: null, theme: DEFAULT_THEME, timeZone: 'Europe/Paris' },
  metadata: { author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision: 1 },
  results: [],
  about: {
    indicators: [{ ref: 'repairs@1', name: 'Réparations', sentence: null, dimensions: [] }],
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

test('a page to compose has its figures, and the contours of a detailed map', () => {
  const shapes = { zoning: 'zone', zones: [zone(100_000)] };
  expect(paths({ results: [one, { ...one, block: 'map', shapes }] })).toEqual([]);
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
  ['too many points', { results: [{ ...one, shapes: { zoning: 'zone', zones: [zone(400_000)] } }] }, ''],
])('refuses %s', (_label, changes, path) => {
  expect(paths(changes)).toContain(path);
});
