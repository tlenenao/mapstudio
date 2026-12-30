import { expect, test } from 'vitest';
import { auditTexts } from './audit.ts';

const line = (action: string, detail: Parameters<typeof auditTexts.detailOf>[0]) =>
  `${auditTexts.actOf(action)} · ${auditTexts.detailOf(detail)}`;

test('a share and a quota are told in words', () => {
  expect(line('share', { group: 'a1', canEdit: true })).toBe('Partage · groupe a1 · avec modification');
  expect(line('share', { group: 'a1', canEdit: false })).toBe('Partage · groupe a1 · en lecture seule');
  expect(line('unshare', { group: 'a1' })).toBe('Fin de partage · groupe a1');
  expect(line('quota', { kind: 'exports', username: '', value: 0 })).toBe(
    'Quota réglé · Exports par jour · pour tout le monde · limite 0',
  );
  expect(line('quota-remove', { kind: 'storage-mb', username: 'amber' })).toBe(
    'Quota retiré · Images déposées, en Mo · pour amber',
  );
});
