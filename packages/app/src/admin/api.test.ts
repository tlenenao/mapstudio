import type { Subject } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { createRequest } from '../persistence/api.ts';
import { createCatalogue } from './api.ts';
import { createFakeCatalogue } from './testing/catalogue.ts';

const WORKSHOP: Subject = { id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null };
const fresh = async () => ({ token: 'first', username: 'demo', expiresAt: 0 });
const clientOf = (answer: typeof fetch) =>
  createCatalogue(createRequest({ auth: { freshToken: fresh, refresh: fresh }, fetch: answer, tab: 'tab' }));
const setup = () => {
  const service = createFakeCatalogue();
  return { service, api: clientOf(service.fetch) };
};

test('publish, read, retire', async () => {
  const { api } = setup();
  expect(await api.publish('subject', null, WORKSHOP)).toEqual({ version: 1, retired: false });
  expect(await api.retire('subject', 'workshop', 1, true)).toEqual({ version: 1, retired: true });
  const next = { ...WORKSHOP, version: 2, name: 'Ateliers' };
  expect(await api.publish('subject', { id: 'workshop', version: 1 }, next)).toEqual({
    version: 2,
    retired: true,
  });
  expect(await api.list('subject')).toMatchObject([
    { id: 'workshop', version: 2, retired: true, content: next },
  ]);
  expect((await api.read('subject', 'workshop', 1)).content).toEqual(WORKSHOP);
});
test('a version is read as it was published, not as it applies', async () => {
  const { service, api } = setup();
  const content = { ...REPAIRS, disclosureThreshold: 5 };
  service.seed('indicator', content);
  service.seed('indicator', { ...content, version: 2, disclosureThreshold: 11 });
  expect(await api.read('indicator', 'repairs', 1)).toMatchObject({ raisedThreshold: true, content });
});
test('an entry that the service cannot read is in the list, without its content', async () => {
  const { service, api } = setup();
  service.rows.push({ kind: 'subject', id: 'old', version: 3, retired: false, content: {} });
  expect(await api.list('subject')).toMatchObject([{ id: 'old', version: 3, content: null }]);
});
test('a refusal says which version is the last, or which answer is wrong', async () => {
  const { api } = setup();
  await api.publish('subject', null, WORKSHOP);
  await expect(api.publish('subject', null, WORKSHOP)).rejects.toMatchObject({
    code: 'conflict',
    revision: 1,
  });
  await expect(api.publish('subject', null, { ...WORKSHOP, name: '' })).rejects.toMatchObject({
    code: 'invalid',
    path: '/content/name',
  });
});
test('the page of a proxy is not an answer', async () => {
  const api = clientOf(async () => new Response('<html>'));
  await expect(api.list('subject')).rejects.toMatchObject({ code: 'unavailable' });
});
