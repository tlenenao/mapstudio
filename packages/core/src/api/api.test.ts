import { expect, test } from 'vitest';
import {
  apiErrorSchema,
  appConfigSchema,
  appSettingsSchema,
  assetDrawingSchema,
  assetResponseSchema,
  changeRequestSchema,
  createRequestSchema,
  DEFAULT_THEME,
  definitionRecordSchema,
  exportRequestSchema,
  type JsonPatch,
  lockRequestSchema,
  MAX_PATCHES,
  newDefinition,
  tabSchema,
  versionRequestSchema,
} from '../index.ts';

const uuid = '0b9c1f7e-3f1d-4b57-9a53-0d6a4a1f2c11';
const patch: JsonPatch = { op: 'replace', path: '/title/text', value: 'A' };
const change = { changeId: uuid, baseRevision: 1, label: 'Titre', patches: [patch], layout: null };
const accepts = (changes: object) => changeRequestSchema.safeParse({ ...change, ...changes }).success;

test('a change holds from 1 to MAX_PATCHES patches', () => {
  const patches = (count: number) => ({ patches: Array.from({ length: count }, () => patch) });
  expect([0, 1, MAX_PATCHES, MAX_PATCHES + 1].map((count) => accepts(patches(count)))).toEqual([
    false,
    true,
    true,
    false,
  ]);
});
test('a change that does not say its version comes from the first application', () => {
  expect(changeRequestSchema.parse(change).schemaVersion).toBe(1);
  expect(changeRequestSchema.parse({ ...change, schemaVersion: 2 }).schemaVersion).toBe(2);
  expect(accepts({ schemaVersion: '2' })).toBe(false);
  expect(accepts({ schemaVersion: 1.5 })).toBe(false);
});
test('a change that does not say who proposed it is that of the person', () => {
  expect(changeRequestSchema.parse(change).assistant).toBe(false);
  expect(changeRequestSchema.parse({ ...change, assistant: true }).assistant).toBe(true);
  expect(accepts({ assistant: 'oui' })).toBe(false);
  expect(accepts({ assistant: null })).toBe(false);
});
test('a label of 200 characters leaves room for the prefix of an undo or a redo', () => {
  expect(accepts({ label: `Annuler : ${'a'.repeat(200)}` })).toBe(true);
  expect(accepts({ label: `Rétablir : ${'a'.repeat(200)}` })).toBe(true);
  expect(accepts({ label: 'a'.repeat(241) })).toBe(false);
  expect(accepts({ label: '' })).toBe(false);
});
// PostgreSQL refuses them, in a text as in jsonb.
test.each(['\u0000', '\ud800', '\udc00', '\uffff'])('refuses %j in every text of a request', (character) => {
  const text = `a${character}`;
  expect(accepts({ label: text })).toBe(false);
  expect(accepts({ patches: [{ ...patch, path: `/${text}` }] })).toBe(false);
  expect(accepts({ patches: [{ ...patch, value: text }] })).toBe(false);
  expect(accepts({ patches: [{ ...patch, value: { [text]: 1 } }] })).toBe(false);
  expect(accepts({ [text]: 1 })).toBe(false);
  expect(versionRequestSchema.safeParse({ name: text }).success).toBe(false);
  const definition = { ...newDefinition('page-1'), title: { mode: 'auto', text } };
  expect(createRequestSchema.safeParse({ definition, layout: null }).success).toBe(false);
});
// One body of 2 MB can hold 500 patches, each just under the limit of one value.
test('the limit is that of the whole request, whatever its shape', () => {
  const values = (count: number) => Array.from({ length: count }, () => 1);
  const patches = (count: number, size: number) =>
    Array.from({ length: count }, () => ({ op: 'add', path: '/x', value: values(size) }));
  expect(accepts({ patches: patches(1, 49_000) })).toBe(true);
  expect(accepts({ patches: patches(3, 45_000) })).toBe(false);
  let deep: unknown = 1;
  for (let i = 0; i < 60; i++) deep = [deep];
  const hostile = [values(200_000), deep];
  for (const unknown of hostile) {
    for (const schema of [changeRequestSchema, createRequestSchema, versionRequestSchema, lockRequestSchema])
      expect(schema.safeParse({ unknown }).error?.issues).toHaveLength(1);
  }
});
test('the largest change fits with the largest layout, and one patch for each part', () => {
  const rows = Array.from({ length: 500 }, () => Array.from({ length: 20 }, () => 'a'));
  const replace = (id: string): JsonPatch => ({
    op: 'replace',
    path: `/pages/0/blocks/${id}/rows`,
    value: rows,
  });
  const runs = Array.from({ length: 24_900 }, () => ({ text: 'a' }));
  const line = { runs, x: 0, width: 9, baseline: 4, wordSpacing: 0 };
  const layout = { version: 1, paragraphs: [{ key: 'k', height: 5, lines: [line] }] };
  const small = Array.from({ length: MAX_PATCHES - 4 }, () => patch);
  expect(accepts({ patches: [...['0', '1', '2', '3'].map(replace), ...small], layout })).toBe(true);
});
test.each([
  { changeId: 'x' },
  { baseRevision: 0 },
  { baseRevision: 1.5 },
  // More than an integer of PostgreSQL holds.
  { baseRevision: 2 ** 31 },
  { layout: undefined },
  { layout: { version: 2, paragraphs: [] } },
  { patches: [{ op: 'move', from: '/a', path: '/b' }] },
  { token: 'x' },
])('refuses the change %j', (changes) => {
  expect(accepts(changes)).toBe(false);
});
test('two spellings of one identifier are read as one', () => {
  expect(tabSchema.parse(uuid.toUpperCase())).toBe(uuid);
  expect(changeRequestSchema.parse({ ...change, changeId: uuid.toUpperCase() }).changeId).toBe(uuid);
});
test('a version has a name that can be seen', () => {
  expect(versionRequestSchema.parse({ name: '  Validée ' })).toEqual({ name: 'Validée' });
  expect(versionRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
  expect(versionRequestSchema.safeParse({ name: 'a'.repeat(121) }).success).toBe(false);
});
test('a definition goes through parseDefinition, which names a more recent one', () => {
  const definition = newDefinition('page-1');
  expect(createRequestSchema.parse({ definition, layout: null })).toEqual({ definition, layout: null });
  const recent = createRequestSchema.safeParse({ definition: { schemaVersion: 99 }, layout: null });
  expect(recent.error?.issues[0]?.message).toBe('too-recent');
  const record = {
    ...{ id: uuid, revision: 1, updatedAt: '2026-01-15T10:00:00.000Z', definition, layout: null },
    ...{ access: 'own', owner: 'demo', editor: null, editingSince: null },
  };
  expect(definitionRecordSchema.parse(record)).toEqual(record);
});
test('the other messages accept what they describe, and nothing more', () => {
  expect(lockRequestSchema.parse({})).toEqual({});
  expect(lockRequestSchema.safeParse({ takeOver: 'yes' }).success).toBe(false);
  expect(apiErrorSchema.parse({ error: 'conflict', revision: 2 })).toEqual({
    error: 'conflict',
    revision: 2,
  });
  expect(apiErrorSchema.safeParse({ error: 'other' }).success).toBe(false);
  const refused = { error: 'map-refused', block: 'map-1' };
  expect(apiErrorSchema.parse(refused)).toEqual(refused);
  expect(apiErrorSchema.safeParse({ ...refused, block: 'Map 4f: damaged' }).success).toBe(false);
  const style = {
    error: 'style-refused',
    block: 'map-1',
    path: '/layers/0/url',
    kind: 'protected',
    layer: 'a',
  };
  expect(apiErrorSchema.parse(style)).toEqual(style);
  expect(apiErrorSchema.safeParse({ ...style, kind: 'a sentence' }).success).toBe(false);
  const config = { portalUrl: 'https://portal.example', clientId: 'app' };
  expect(appConfigSchema.parse(config)).toEqual(config);
  expect(appConfigSchema.safeParse({ ...config, trustedUrls: [] }).success).toBe(false);
  const settings = {
    ...{
      trustedUrls: [],
      publicUrls: [],
      timeZone: 'Etc/UTC',
      subjects: [],
      indicators: [],
      skins: [],
      ownSkins: [],
      policies: [],
      thresholds: [
        { layer: 'https://portal.example/server/rest/services/Repairs/MapServer/0', threshold: 5 },
      ],
      protectedLayers: [
        {
          url: 'https://portal.example/server/rest/services/Repairs/MapServer/0',
          ...{ indicator: 'repairs', name: 'Réparations', threshold: 5 },
        },
      ],
      rights: ['indicators'],
      assistant: { provider: 'simulated' },
      jobs: false,
    },
    ...{ zonings: [], licences: [], defaultLicence: null, projection: null, charter: null },
    maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
  };
  expect(appSettingsSchema.parse(settings)).toEqual(settings);
  // It would throw at each use, and leave an empty page.
  expect(appSettingsSchema.safeParse({ ...settings, timeZone: 'Europe/Nowhere' }).success).toBe(false);
  expect(appSettingsSchema.safeParse({ ...settings, rights: ['all'] }).success).toBe(false);
});
test('an export asks for one known kind of file, from a computed document', () => {
  const document = {
    version: 2,
    title: 'Titre',
    language: 'fr',
    bleed: 0,
    theme: DEFAULT_THEME,
    pages: [{ title: 'Page 1', format: 'square', blocks: [] }],
    files: [],
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1, sources: [], dataDate: null },
  };
  const isValid = (input: object) => exportRequestSchema.safeParse(input).success;
  for (const output of ['pdf', 'png', 'svg', 'pdf-accessible', 'pdf-printer'])
    expect(isValid({ output, document })).toBe(true);
  expect(isValid({ output: 'jpeg', document })).toBe(false);
  expect(isValid({ output: 'pdf', document: { ...document, pages: [] } })).toBe(false);
  expect(isValid({ output: 'pdf', document, token: 'x' })).toBe(false);
  // A block alone: one of the page, and only as a drawing.
  const withBlock = {
    ...document,
    pages: [
      {
        ...document.pages[0],
        blocks: [
          {
            ...{ id: 'chart-1', rect: { x: 0, y: 0, width: 40, height: 30 }, rotation: 0, alt: null },
            content: { kind: 'shape', shape: 'rectangle', fill: '#112233' },
          },
        ],
      },
    ],
  };
  expect(isValid({ output: 'svg', document: withBlock, block: 'chart-1' })).toBe(true);
  expect(isValid({ output: 'pdf', document: withBlock, block: 'chart-1' })).toBe(false);
  expect(isValid({ output: 'svg', document: withBlock, block: 'chart-2' })).toBe(false);
  // Refused as a whole: nothing counts the values beside the document.
  expect(isValid({ output: 'pdf', document, more: Array.from({ length: 200_000 }, () => 1) })).toBe(false);
});

test('a drawing sent alone is as closed as in a page', () => {
  const drawing = { tag: 'svg', attributes: { viewBox: '0 0 1 1' }, children: [] };
  expect(assetDrawingSchema.parse(drawing)).toEqual(drawing);
  for (const bad of [
    { ...drawing, tag: 'script' },
    { ...drawing, attributes: { onload: 'x' } },
    { ...drawing, tag: 'g' },
    { ...drawing, children: Array.from({ length: 50_001 }, () => 'a') },
    '<svg/>',
  ])
    expect(assetDrawingSchema.safeParse(bad).success).toBe(false);
});
test('an asset has a size', () => {
  expect(assetResponseSchema.safeParse({ id: uuid, width: 0.5, height: 2 }).success).toBe(true);
  expect(assetResponseSchema.safeParse({ id: uuid, width: 0, height: 2 }).success).toBe(false);
});
