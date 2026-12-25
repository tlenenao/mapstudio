import { type Definition, newDefinition, parseDefinition } from '@mapstudio/core';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { beforeEach, expect, test, vi } from 'vitest';
import { VERSION_1 } from '../../../core/src/schema/testing/version-1.ts';
import { ApiFailure, createApiClient, createRequest } from './api.ts';
import { createDrafts } from './draft.ts';
import { savings } from './leave.ts';
import { createFakeService, type FakeService, type Fate } from './testing/service.ts';
import { ID, openTab, settle, titled } from './testing/tab.ts';
import { openSaving, type Saving } from './useSync.ts';
import { createVersions, nameVersion, restoreVersion } from './versions.ts';

const AUTHOR = 'demo';
let service: FakeService;
beforeEach(() => {
  savings.clear();
  vi.stubGlobal('location', new URL('https://app.example/e/x'));
  vi.stubGlobal('history', { state: null });
  globalThis.indexedDB = new IDBFactory();
  service = createFakeService();
  service.seed(ID, newDefinition('page-1'));
});
const fresh = async () => ({ token: 'secret-token', username: AUTHOR, expiresAt: 0 });
const auth = { freshToken: fresh, refresh: fresh };
/** An editor open on the infographic, and the versions as its panel asks for them. */
async function begin() {
  const tab = crypto.randomUUID();
  const saving = openSaving(ID, {
    api: createApiClient({ auth, fetch: service.fetch, tab }),
    drafts: createDrafts(createStore('test', 'drafts')),
    now: () => new Date().toISOString(),
    newId: () => crypto.randomUUID(),
    username: AUTHOR,
    tab,
  });
  await settle();
  const versions = createVersions(createRequest({ auth, fetch: service.fetch, tab: saving.tab }));
  return { saving, versions };
}
async function write(saving: Saving, title: string): Promise<void> {
  const shown = saving.getView().content?.definition as Definition;
  await saving.add(titled(title), { ...shown, title: { ...shown.title, text: title } });
}
const titleOf = () => service.find(ID).definition.title.text;
const shownIn = (saving: Saving) => saving.getView().content?.definition.title.text;
const fail = (name: string, fate: Fate) => {
  service.fate = (call) => (call.name === name ? fate : 'served');
};
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'done',
    (error) => (error instanceof ApiFailure ? error.code : error),
  );

test('names a version, and lists who made it, when and at which revision', async () => {
  const { versions } = await begin();
  const made = await versions.create(ID, 'Validée');
  expect(made).toEqual({
    ...{ id: expect.any(String), name: 'Validée', revision: 1, author: AUTHOR },
    createdAt: expect.any(String),
  });
  expect(await versions.list(ID)).toEqual([made]);
  expect(await versions.read(ID, made.id)).toMatchObject({ id: ID, revision: 1, layout: null });
});
test('refuses an answer that is not of the service, and passes on its refusals', async () => {
  const { versions } = await begin();
  expect(await codeOf(versions.read(ID, crypto.randomUUID()))).toBe('not-found');
  const odd = createVersions(async () => Response.json({ items: [{ name: 'Validée' }] }));
  expect(await codeOf(odd.list(ID))).toBe('unavailable');
  const page = createVersions(async () => new Response('<html>'));
  expect(await codeOf(page.list(ID))).toBe('unavailable');
});
test('a version of an older schema is read in the current form', async () => {
  const old = VERSION_1.editor as unknown as Definition;
  service.seed(ID, old);
  const { versions } = await begin();
  const { id } = await versions.create(ID, 'Ancienne');
  expect((await versions.read(ID, id)).definition).toEqual(parseDefinition(old));
});

test('naming sends first what waits: the version holds it', async () => {
  const { saving, versions } = await begin();
  await write(saving, 'Modifié');
  expect(titleOf()).not.toBe('Modifié');
  const { id } = await nameVersion(versions, saving, 'Validée');
  expect((await versions.read(ID, id)).definition.title.text).toBe('Modifié');
});
test('offline, no version is named and the change stays here', async () => {
  const { saving, versions } = await begin();
  service.fate = () => 'unreachable';
  await write(saving, 'Modifié');
  expect(await codeOf(nameVersion(versions, saving, 'Validée'))).toBe('offline');
  expect(saving.getView().state).toMatchObject({ pending: 1, unwritten: 0 });
  expect(service.names()).not.toContain('POST versions');
});

test('restoring keeps the present one as a version, and shows the old one in a new revision', async () => {
  const { saving, versions } = await begin();
  await write(saving, 'Un');
  const old = await nameVersion(versions, saving, 'Première');
  await write(saving, 'Deux');
  const back = await restoreVersion(versions, saving, old.id, 'Avant restauration');
  expect([titleOf(), shownIn(saving)]).toEqual(['Un', 'Un']);
  expect(service.find(ID).revision).toBe(4);
  // The change that waited is in it too.
  expect(back).toMatchObject({ name: 'Avant restauration', revision: 3 });
  expect((await versions.read(ID, back?.id ?? '')).definition.title.text).toBe('Deux');
  // The page can be changed at once, on the new revision.
  await write(saving, 'Trois');
  await saving.flush();
  expect([titleOf(), saving.getView().state.status]).toEqual(['Trois', 'saved']);
});
test('restored, then undone: the same content, two revisions later, without another version', async () => {
  const { saving, versions } = await begin();
  const old = await nameVersion(versions, saving, 'Première');
  await write(saving, 'Deux');
  await saving.flush();
  const { definition, revision } = service.find(ID);
  const back = await restoreVersion(versions, saving, old.id, 'Avant restauration');
  expect(await restoreVersion(versions, saving, back?.id ?? '')).toBeNull();
  expect(service.find(ID)).toMatchObject({ definition, revision: revision + 2 });
  expect(shownIn(saving)).toBe('Deux');
  expect(await versions.list(ID)).toHaveLength(2);
});
test('while another tab has the lock, nothing is restored', async () => {
  const { saving, versions } = await begin();
  const old = await nameVersion(versions, saving, 'Première');
  await openTab(service).sync.open({ takeOver: true });
  const before = service.find(ID).revision;
  // Not known here yet: the service says it.
  expect(await codeOf(restoreVersion(versions, saving, old.id, 'Avant restauration'))).toBe('locked');
  await write(saving, 'Perdu');
  await saving.flush();
  const calls = service.calls.length;
  expect(await codeOf(restoreVersion(versions, saving, old.id, 'Avant restauration'))).toBe('locked');
  expect(await codeOf(nameVersion(versions, saving, 'Autre'))).toBe('locked');
  expect(service.calls).toHaveLength(calls);
  expect(service.find(ID).revision).toBe(before);
});
test('without its safety copy, nothing is restored', async () => {
  const { saving, versions } = await begin();
  const old = await nameVersion(versions, saving, 'Première');
  fail('POST versions', 503);
  expect(await codeOf(restoreVersion(versions, saving, old.id, 'Avant restauration'))).toBe('unavailable');
  expect(service.names()).not.toContain('POST version');
});
test('a restoration whose answer was lost is shown all the same', async () => {
  const { saving, versions } = await begin();
  await write(saving, 'Un');
  const old = await nameVersion(versions, saving, 'Première');
  await write(saving, 'Deux');
  fail('POST version', 'lost');
  expect(await codeOf(restoreVersion(versions, saving, old.id, 'Avant restauration'))).toBe('offline');
  await settle();
  // Otherwise the next change would be in conflict with it.
  expect([titleOf(), shownIn(saving)]).toEqual(['Un', 'Un']);
});
