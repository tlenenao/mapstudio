import { type Definition, newDefinition } from '@mapstudio/core';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createDrafts, type Draft } from './draft.ts';
import { createNotes } from './testing/tab.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const draftOf = (tab: string, username = 'demo', title = 'a'): Draft => {
  const definition: Definition = newDefinition('page-1');
  definition.title.text = title;
  return {
    base: {
      ...{ id: ID, revision: 1, updatedAt: '2026-01-01T00:00:00.000Z', definition, layout: null },
      ...{ access: 'own', owner: 'demo', editor: null, editingSince: null },
    },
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
  vi.stubGlobal('localStorage', createNotes());
});
afterEach(() => {
  vi.restoreAllMocks();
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
// As with cookies blocked: an exception, not an event.
test('indexedDB.open throws at once: every call rejects', async () => {
  globalThis.indexedDB = {
    open() {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    },
  } as unknown as IDBFactory;
  const drafts = open();
  const calls = [
    () => drafts.read(ID, 'demo'),
    () => drafts.claim(ID, 'demo', 'a'),
    () => drafts.write(draftOf('a')),
    () => drafts.erase(ID, 'demo', 'a', () => true),
    () => drafts.strip('demo'),
  ];
  for (const call of calls) await expect(call()).rejects.toMatchObject({ name: 'SecurityError' });
});
test('erasing leaves a mark, and only when asked to', async () => {
  const drafts = open();
  await drafts.write(draftOf('a'));
  await drafts.erase(ID, 'demo', 'b', () => false);
  expect(await drafts.read(ID, 'demo')).toEqual(draftOf('a'));
  await drafts.erase(ID, 'demo', 'b', (found) => (found as Draft).tab === 'a');
  expect(await drafts.read(ID, 'demo')).toEqual({ tab: 'b' });
});
test('erasing in a full storage', async () => {
  const drafts = open();
  await drafts.write(draftOf('a'));
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  await drafts.erase(ID, 'demo', 'a', () => false);
  expect(await drafts.read(ID, 'demo')).toEqual(draftOf('a'));
  await drafts.erase(ID, 'demo', 'a', () => true);
  expect(await drafts.read(ID, 'demo')).toBeUndefined();
});
test('signing out: the emptied drafts of that person go, and nothing else', async () => {
  const drafts = open();
  const at = (digit: number) => `00000000-0000-4000-8000-00000000000${digit}`;
  const put = (id: string, username: string, waiting: boolean) => {
    const draft = draftOf('a', username);
    const pending = waiting
      ? [{ id: 'c', at: '', author: { kind: 'assistant' as const }, label: 'c', patches: [] }]
      : [];
    return drafts.write({ ...draft, base: { ...draft.base, id }, pending });
  };
  await put(at(1), 'demo', false);
  await put(at(2), 'demo', true);
  await put(at(3), 'Demo', false);
  await put(at(4), 'demo', false);
  await drafts.strip('demo', at(4));
  expect(await drafts.read(at(1), 'demo')).toEqual({ tab: 'a' });
  for (const [id, username] of [
    [at(2), 'demo'],
    [at(3), 'Demo'],
    [at(4), 'demo'],
  ] as const)
    expect(await drafts.read(id, username)).toHaveProperty('base');
  await drafts.strip('demo');
  expect(await drafts.read(at(4), 'demo')).toEqual({ tab: 'a' });
});

const titleOf = (found: unknown) => (found as Draft).base.definition.title.text;
test('what a page leaves stands for its draft, until the next claim', async () => {
  const drafts = open();
  await drafts.write(draftOf('a'));
  drafts.leave(draftOf('a', 'demo', 'left'));
  expect(titleOf(await drafts.read(ID, 'demo'))).toBe('left');
  expect(titleOf(await drafts.claim(ID, 'demo', 'b'))).toBe('left');
  expect(localStorage.getItem(`mapstudio:leaving:${ID}:demo:a`)).toBeNull();
  expect(await drafts.read(ID, 'demo')).toEqual({ ...draftOf('a', 'demo', 'left'), tab: 'b' });
});
test('a write made after it replaces it, and not one made before', async () => {
  const drafts = open();
  await drafts.claim(ID, 'demo', 'a');
  const before = drafts.write(draftOf('a', 'demo', 'before'));
  drafts.leave(draftOf('a', 'demo', 'left'));
  await before;
  expect(titleOf(await drafts.read(ID, 'demo'))).toBe('left');
  await drafts.write(draftOf('a', 'demo', 'after'));
  expect(titleOf(await drafts.read(ID, 'demo'))).toBe('after');
});
test('what a page leaves counts for nothing once another tab has the draft', async () => {
  const drafts = open();
  await drafts.write(draftOf('a'));
  await drafts.claim(ID, 'demo', 'b');
  drafts.leave(draftOf('a', 'demo', 'left'));
  expect(titleOf(await drafts.read(ID, 'demo'))).toBe('a');
});
test('signing out empties what a page left, unless a change waits there', async () => {
  const drafts = open();
  const change = { id: 'c', at: '', author: { kind: 'assistant' as const }, label: 'c', patches: [] };
  await drafts.write(draftOf('a'));
  drafts.leave({ ...draftOf('a', 'demo', 'left'), pending: [change] });
  await drafts.strip('demo');
  expect(titleOf(await drafts.read(ID, 'demo'))).toBe('left');
  drafts.leave(draftOf('a', 'demo', 'left'));
  await drafts.strip('demo');
  expect(await drafts.read(ID, 'demo')).toEqual({ tab: 'a' });
});
test('no room to leave anything, or something unreadable there: the draft stands', async () => {
  const drafts = open();
  await drafts.write(draftOf('a'));
  localStorage.setItem(`mapstudio:leaving:${ID}:demo:a`, '{');
  expect(titleOf(await drafts.read(ID, 'demo'))).toBe('a');
  vi.stubGlobal('localStorage', undefined);
  drafts.leave(draftOf('a', 'demo', 'left'));
  expect(titleOf(await drafts.claim(ID, 'demo', 'b'))).toBe('a');
});
test('a tab that lost the draft does not replace what the other one left', async () => {
  const drafts = open();
  await drafts.write(draftOf('a'));
  await drafts.claim(ID, 'demo', 'b');
  drafts.leave(draftOf('b', 'demo', 'left'));
  drafts.leave(draftOf('a', 'demo', 'evicted'));
  expect(titleOf(await drafts.claim(ID, 'demo', 'c'))).toBe('left');
});
test('signing out forgets what a tab left once it had lost the draft, and only that of the person', async () => {
  const drafts = open();
  const change = { id: 'c', at: '', author: { kind: 'assistant' as const }, label: 'c', patches: [] };
  for (const username of ['demo', 'demo:x']) {
    await drafts.write({ ...draftOf('a', username), pending: [change] });
    await drafts.claim(ID, username, 'b');
    drafts.leave(draftOf('a', username, 'evicted'));
  }
  await drafts.strip('demo', ID);
  expect(localStorage).toHaveLength(2);
  await drafts.strip('demo');
  expect(localStorage).toHaveLength(1);
  await drafts.strip('demo:x');
  expect(localStorage).toHaveLength(0);
});
