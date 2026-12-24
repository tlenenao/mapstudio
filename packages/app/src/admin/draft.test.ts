import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { beforeEach, expect, test, vi } from 'vitest';
import { createDrafts } from '../persistence/draft.ts';
import { savings, signOut } from '../persistence/leave.ts';
import { createKeeper, type Edited } from './draft.ts';

const edited: Edited = {
  key: 'subject:workshop',
  kind: 'subject',
  base: { id: 'workshop', version: 2 },
  draft: { name: 'Atel' },
  aside: null,
  isDirty: true,
};
let page: EventTarget;
/** Whether closing the page asks the person. */
const asks = () => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const open = (username = 'demo') => createKeeper(username, createStore('test', 'drafts'));
const written = () => Promise.all([...savings].map((saving) => saving.flush()));
const auth = {
  getState: () => ({ status: 'signed-in', username: 'demo' }) as const,
  signOut: async () => {},
};

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
  savings.clear();
});

test('what is typed outlives the page, until it is published', async () => {
  const keeper = open();
  keeper.keep({ ...edited, draft: { name: 'A' } });
  keeper.keep(edited);
  // Not written yet.
  expect([asks(), keeper.isKept()]).toEqual([true, false]);
  await written();
  expect([asks(), keeper.isKept()]).toEqual([false, true]);
  expect(await open().latest()).toEqual(edited);
  expect(await open().read(edited.key)).toEqual(edited);
  keeper.forget(edited.key);
  expect(savings.size).toBe(0);
  expect(await open().latest()).toBeNull();
});
test('two tabs do not take the place of each other', async () => {
  const other = { ...edited, key: 'subject:other', draft: { name: 'B' } };
  const [a, b] = [open(), open()];
  a.keep(edited);
  await written();
  b.keep(other);
  await written();
  b.forget(other.key);
  expect(await open().latest()).toEqual(edited);
});
test('it is never given to another person', async () => {
  open('demo:x').keep(edited);
  await written();
  expect(await open('demo').latest()).toBeNull();
  expect(await open('other').latest()).toBeNull();
});
test('signing out loses nothing that is written', async () => {
  open().keep(edited);
  const mayLose = vi.fn(() => false);
  expect(await signOut(auth, { mayLose, drafts: createDrafts(createStore('test', 'drafts')) })).toBe(true);
  expect(mayLose).not.toHaveBeenCalled();
  expect(savings.size).toBe(0);
  expect(await open().latest()).toEqual(edited);
});
test('without a storage, the page asks before it closes, and so does the end of the session', async () => {
  const keeper = createKeeper('demo', () => {
    throw new DOMException('forbidden', 'SecurityError');
  });
  keeper.keep(edited);
  await written();
  expect([asks(), keeper.isKept()]).toEqual([true, false]);
  expect([await keeper.latest(), await keeper.read(edited.key)]).toEqual([null, null]);
  expect(await signOut(auth, { mayLose: () => false })).toBe(false);
  keeper.forget(edited.key);
  expect(asks()).toBe(false);
});
