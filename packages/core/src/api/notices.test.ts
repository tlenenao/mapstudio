import { expect, test } from 'vitest';
import { auditActionSchema, auditDetailSchemas, noticeDetailSchemas, noticeKindSchema } from './index.ts';

const GROUP = 'a'.repeat(32);

test('each act and each notice has its own detail', () => {
  expect(Object.keys(auditDetailSchemas).sort()).toEqual([...auditActionSchema.options].sort());
  expect(Object.keys(noticeDetailSchemas).sort()).toEqual([...noticeKindSchema.options].sort());
});
test.each([
  ['export', { output: 'pdf', revision: 3 }],
  ['share', { group: GROUP, canEdit: false }],
  ['unshare', { group: GROUP }],
  ['edition', { revision: 3 }],
  ['series', { pages: 12 }],
  ['model-share', { group: GROUP }],
  ['model-promote', { version: 2 }],
  ['model-withdraw', { version: 2 }],
  ['model-delete', { version: 2 }],
  ['transfer', { from: 'amber', to: 'jade' }],
  ['delete-forever', { editions: 0 }],
  ['quota', { kind: 'exports', username: '', value: 0 }],
  ['quota-remove', { kind: 'storage-mb', username: 'amber' }],
] as const)('the detail of %s takes what it names, and nothing more', (action, detail) => {
  const schema = auditDetailSchemas[action];
  expect(schema.parse(detail)).toEqual(detail);
  for (const more of [{ title: 'Titre' }, { url: 'https://server.example' }, { token: 'x' }])
    expect(schema.safeParse({ ...detail, ...more }).success).toBe(false);
});
test('no text can take the place of a code or of a group', () => {
  expect(auditDetailSchemas.share.safeParse({ group: 'Atelier du nord', canEdit: true }).success).toBe(false);
  expect(auditDetailSchemas.export.safeParse({ output: 'Titre', revision: 1 }).success).toBe(false);
  expect(noticeDetailSchemas['job-failed'].safeParse({ failure: 'Titre de la page' }).success).toBe(false);
  expect(noticeDetailSchemas['job-failed'].safeParse({ failure: 'too-many-rows' }).success).toBe(true);
});
