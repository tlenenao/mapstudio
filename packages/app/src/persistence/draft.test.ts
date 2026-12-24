import { type Definition, newDefinition } from '@mapstudio/core';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { beforeEach, expect, test } from 'vitest';
import { createDrafts, type Draft } from './draft.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const draftOf = (tab: string, username = 'demo', title = 'a'): Draft => {
  const definition: Definition = newDefinition('page-1');
  definition.title.text = title;
  return {
    base: { id: ID, revision: 1, updatedAt: '2026-01-01T00:00:00.000Z', definition, layout: null },
    username,
    tab,
    pending: [],
    batch: null,
    layout: null,
    savedAt: '2026-01-01T00:00:00.000Z',
  };
};
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});
const open = () => createDrafts(createStore('test', 'drafts'));

test('a tab writes its draft, and another tab reads it', async () => {
  const [a, b] = [open(), open()];
  expect(await a.claim(ID, 'demo', 'a')).toBeUndefined();
  expect(await a.write(draftOf('a'))).toBe(true);
  expect(await b.read(ID, 'demo')).toEqual(draftOf('a'));
});
test('once claimed by another tab, a draft is no longer written by the first', async () => {
  const [a, b] = [open(), open()];
  await a.claim(ID, 'demo', 'a');
  await a.write(draftOf('a'));
  expect(await b.claim(ID, 'demo', 'b')).toEqual(draftOf('a'));
  expect(await a.write(draftOf('a', 'demo', 'lost'))).toBe(false);
  expect(await b.read(ID, 'demo')).toEqual({ ...draftOf('a'), tab: 'b' });
});
// Without a mark left by the claim, the late first write of A would lock B out.
test('a claim counts even before the first draft', async () => {
  const [a, b] = [open(), open()];
  await a.claim(ID, 'demo', 'a');
  await b.claim(ID, 'demo', 'b');
  expect(await a.write(draftOf('a'))).toBe(false);
  expect(await b.write(draftOf('b'))).toBe(true);
});
test('a claim and a write at the same moment: what is said to be written is handed over', async () => {
  const [a, b] = [open(), open()];
  await a.claim(ID, 'demo', 'a');
  await a.write(draftOf('a'));
  const [written, handed] = await Promise.all([
    a.write(draftOf('a', 'demo', 'late')),
    b.claim(ID, 'demo', 'b') as Promise<Draft>,
  ]);
  expect(handed.base.definition.title.text === 'late').toBe(written);
});
test('storage emptied by the browser: the tab goes on', async () => {
  const a = open();
  await a.claim(ID, 'demo', 'a');
  globalThis.indexedDB = new IDBFactory();
  const later = open();
  expect(await later.write(draftOf('a'))).toBe(true);
});
test('the draft of another person is neither shown nor erased', async () => {
  const drafts = open();
  await drafts.write(draftOf('a', 'demo', 'mine'));
  expect(await drafts.read(ID, 'Demo')).toBeUndefined();
  await drafts.claim(ID, 'Demo', 'b');
  await drafts.write(draftOf('b', 'Demo', 'theirs'));
  expect(((await drafts.read(ID, 'demo')) as Draft).base.definition.title.text).toBe('mine');
});
