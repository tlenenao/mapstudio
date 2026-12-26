import { expect, test } from 'vitest';
import { resultOf } from '../charts/testing/index.ts';
import { type ComputedDocument, DEFAULT_THEME, exportRequestSchema, freezeRequestSchema } from '../index.ts';
import { COMPUTED_1 } from '../schema/testing/computed-1.ts';

const document: ComputedDocument = {
  ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
  pages: [{ title: 'Page 1', format: 'square', blocks: [] }],
  metadata: {
    ...{ author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision: 1 },
    ...{ sources: [], dataDate: null },
  },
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
test('the document of an edition frozen in version 1 is still read, with nothing that it did not say', () => {
  const written = structuredClone(COMPUTED_1);
  const { version: _, pages, metadata, ...rest } = written;
  const read = exportRequestSchema.parse({ output: 'pdf', document: written }).document;
  expect(read).toEqual({
    ...rest,
    version: 2,
    pages: (pages as object[]).map((page) => ({ ...page, title: 'Sans titre' })),
    metadata: { ...(metadata as object), sources: [], dataDate: null },
  });
  expect(written).toEqual(COMPUTED_1);
});
test.each([null, [], { version: 1 }, { version: 1, pages: [null], metadata: null }, { version: 3 }])(
  'refuses what is not a document, without an error: %j',
  (other) => {
    expect(exportRequestSchema.safeParse({ output: 'pdf', document: other }).success).toBe(false);
  },
);
test('an edition and a PDF have as many pages as the document, a picture has one', () => {
  const [page] = document.pages;
  const pages = { ...document, pages: [page, page] };
  expect(paths({ document: pages })).toEqual([]);
  const issues = (output: string) =>
    exportRequestSchema.safeParse({ output, document: pages }).error?.issues.map(({ message }) => message);
  for (const output of ['pdf', 'pdf-accessible', 'pdf-printer']) expect(issues(output)).toBeUndefined();
  for (const output of ['png', 'svg']) expect(issues(output)).toEqual(['a picture has one page']);
});
