import { expect, test } from 'vitest';
import { resultOf } from '../charts/testing/index.ts';
import { type ComputedDocument, DEFAULT_THEME, freezeRequestSchema } from '../index.ts';

const document: ComputedDocument = {
  ...{ version: 1, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
  pages: [{ format: 'square', blocks: [] }],
  metadata: { author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision: 1 },
};
const result = resultOf({});
const paths = (changes: object) =>
  freezeRequestSchema
    .safeParse({ name: ' Janvier ', document, results: [{ block: 'one', result }], ...changes })
    .error?.issues.map(({ path }) => path.join('.')) ?? [];

test('an edition has a name, a page and its figures', () => {
  expect(paths({})).toEqual([]);
  expect(freezeRequestSchema.parse({ name: ' Janvier ', document, results: [] }).name).toBe('Janvier');
});
test.each<[string, object, string]>([
  ['no name', { name: ' ' }, 'name'],
  ['too long a name', { name: 'a'.repeat(121) }, 'name'],
  ['two results for one block', { results: [1, 2].map(() => ({ block: 'one', result })) }, 'results'],
  ['rows in place of a result', { results: [{ block: 'one', result: [{ id: 1 }] }] }, 'results.0.result'],
  ['another field', { token: 'abc' }, ''],
])('refuses %s', (_label, changes, path) => {
  expect(paths(changes)).toContain(path);
});
