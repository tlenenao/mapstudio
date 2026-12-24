import { IDBFactory } from 'fake-indexeddb';
import { createStore, set, type UseStore } from 'idb-keyval';
import { beforeEach, expect, test, vi } from 'vitest';
import { createDrafts } from '../persistence/draft.ts';
import { savings, signOut } from '../persistence/leave.ts';
import { createKeeper, type Edited } from './draft.ts';

const edited: Edited = {
  key: 'subject:workshop',
  kind: 'subject',
  base: { id: 'workshop', version: 2 },
  draft: { name: 'Atel' },
  aside: [],
  isTyped: true,
  isDirty: true,
  unsure: null,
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
  // Not written yet, and nothing says that it will not be.
  expect([asks(), keeper.isKept()]).toEqual([true, true]);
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
test('a tab only deletes what it wrote or read last', async () => {
  const [a, b] = [open(), open()];
  a.keep(edited);
  await written();
  // Never read by this tab.
  b.forget(edited.key);
  expect(await a.read(edited.key)).toEqual(edited);
  await b.read(edited.key);
  const newer = { ...edited, draft: { name: 'Atelier' } };
  a.keep(newer);
  await written();
  b.forget(edited.key);
  expect(await open().read(edited.key)).toEqual(newer);
  // The same, once read.
  await b.latest();
  b.forget(edited.key);
  expect(await open().read(edited.key)).toBeNull();
});
test('closed after a write that failed: what was written before goes too', async () => {
  const store = createStore('test', 'drafts');
  let isFull = false;
  const keeper = createKeeper('demo', async (mode, callback) => {
    if (isFull) throw new Error('full');
    return store(mode, callback);
  });
  keeper.keep(edited);
  await written();
  isFull = true;
  const told: boolean[] = [];
  keeper.subscribe(() => told.push(keeper.isKept()));
  keeper.keep({ ...edited, draft: { name: 'B' } });
  await written();
  expect(told).toEqual([false]);
  isFull = false;
  keeper.forget(edited.key);
  expect(told).toEqual([false, true]);
  expect(await open().latest()).toBeNull();
});
test('the last one typed comes back first, whatever its name', async () => {
  const now = vi.spyOn(Date, 'now');
  for (const [at, key] of [
    [3, 'subject:b'],
    [2, 'subject:a'],
    [1, 'subject:c'],
  ] as const) {
    now.mockReturnValue(at);
    open().keep({ ...edited, key });
    await written();
  }
  now.mockRestore();
  expect((await open().latest())?.key).toBe('subject:b');
});
test('an older write that ends does not vouch for the newer one', async () => {
  const store = createStore('test', 'drafts');
  const gates: (() => void)[] = [];
  const slow: UseStore = async (mode, callback) => {
    await new Promise<void>((resolve) => gates.push(resolve));
    return store(mode, callback);
  };
  const keeper = createKeeper('demo', slow);
  keeper.keep(edited);
  const [first] = [...savings].map((saving) => saving.flush());
  keeper.keep({ ...edited, draft: { name: 'B' } });
  gates[0]?.();
  await first;
  expect(asks()).toBe(true);
  gates[1]?.();
  await written();
  expect(asks()).toBe(false);
});
test.each<[string, unknown]>([
  ['nothing', null],
  ['another kind', { ...edited, kind: 'page' }],
  ['no form', { ...edited, draft: null }],
  ['an older form', { ...edited, aside: null }],
  ['a wrong base', { ...edited, base: { id: 'workshop' } }],
])('what cannot be read is left out: %s', async (_, found) => {
  const kept = { username: 'demo', at: 9, stamp: 'a', edited: found };
  await set('admin:demo:subject:workshop', kept, createStore('test', 'drafts'));
  expect(await open().read(edited.key)).toBeNull();
  expect(await open().latest()).toBeNull();
  const other = { ...edited, key: 'subject:other' };
  open().keep(other);
  await written();
  expect(await open().latest()).toEqual(other);
});
test('one that only names what was sent stays readable, and vouches for nothing', async () => {
  const kept = { username: 'demo', at: 9, stamp: 'a', edited: { ...edited, unsure: 'workshop' } };
  await set('admin:demo:subject:workshop', kept, createStore('test', 'drafts'));
  expect(await open().read(edited.key)).toEqual(edited);
  const sent = { ...edited, unsure: { id: 'workshop', version: 3, name: 'Atel' } };
  open().keep(sent);
  await written();
  expect(await open().latest()).toEqual(sent);
});
test('a write that does not end is said as not kept yet, even while the person types', () => {
  vi.useFakeTimers();
  const keeper = createKeeper('demo', () => new Promise(() => {}));
  keeper.keep(edited);
  vi.advanceTimersByTime(4000);
  keeper.keep(edited);
  expect(keeper.isKept()).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(keeper.isKept()).toBe(false);
  keeper.forget(edited.key);
  vi.advanceTimersByTime(9000);
  expect(keeper.isKept()).toBe(true);
  vi.useRealTimers();
});
test('a write that ends late is kept after all', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let end = () => {};
  const keeper = createKeeper(
    'demo',
    () => new Promise<never>((done) => (end = () => done(undefined as never))),
  );
  keeper.keep(edited);
  vi.advanceTimersByTime(5000);
  expect(keeper.isKept()).toBe(false);
  end();
  await written();
  vi.advanceTimersByTime(9000);
  expect(keeper.isKept()).toBe(true);
  vi.useRealTimers();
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
  expect([asks(), keeper.isKept()]).toEqual([false, true]);
});
