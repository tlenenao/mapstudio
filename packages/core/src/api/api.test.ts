import { expect, test } from 'vitest';
import {
  apiErrorSchema,
  appConfigSchema,
  appSettingsSchema,
  changeRequestSchema,
  createRequestSchema,
  definitionRecordSchema,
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
  const record = { id: uuid, revision: 1, updatedAt: '2026-01-15T10:00:00.000Z', definition, layout: null };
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
  const config = { portalUrl: 'https://portal.example', clientId: 'app' };
  expect(appConfigSchema.parse(config)).toEqual(config);
  expect(appConfigSchema.safeParse({ ...config, trustedUrls: [] }).success).toBe(false);
  const settings = { trustedUrls: [], timeZone: 'Etc/UTC', indicators: [] };
  expect(appSettingsSchema.parse(settings)).toEqual(settings);
});
