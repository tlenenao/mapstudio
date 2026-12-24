import { beforeEach, expect, test, vi } from 'vitest';
import { savings, signOut } from '../persistence/leave.ts';
import { type Edited, forgetDraft, keepDraft, readDraft } from './draft.ts';

const edited: Edited = {
  kind: 'subject',
  base: { id: 'workshop', version: 2 },
  draft: { name: 'Atel' },
  aside: null,
  isDirty: true,
};
let items: Map<string, string>;
let page: EventTarget;
/** Whether closing the page asks the person. */
const asks = () => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }));

beforeEach(() => {
  items = new Map();
  page = new EventTarget();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
  savings.clear();
});

test('what is typed outlives a reload, until it is published', () => {
  keepDraft('demo', edited);
  expect(asks()).toBe(true);
  // The page after the reload.
  savings.clear();
  expect(readDraft('demo')).toEqual(edited);
  expect(savings.size).toBe(1);
  forgetDraft();
  expect([asks(), savings.size, items.size, readDraft('demo')]).toEqual([false, 0, 0, null]);
});
test('it is never given to another person', () => {
  keepDraft('demo', edited);
  expect(readDraft('other')).toBeNull();
  expect(items.size).toBe(0);
});
test('something unreadable is dropped', () => {
  items.set('mapstudio.admin', '{');
  expect(readDraft('demo')).toBeNull();
  expect(items.size).toBe(0);
});
test('a full storage does not stop the person', () => {
  vi.stubGlobal('sessionStorage', {
    setItem: () => {
      throw new DOMException('full', 'QuotaExceededError');
    },
  });
  keepDraft('demo', edited);
  expect(asks()).toBe(true);
});
test('signing out asks before it loses it', async () => {
  keepDraft('demo', edited);
  const auth = {
    getState: () => ({ status: 'signed-in', username: 'demo' }) as const,
    signOut: vi.fn(async () => {}),
  };
  const drafts = { strip: async () => {} } as never;
  expect(await signOut(auth, { mayLose: () => false, drafts })).toBe(false);
  expect(readDraft('demo')).toEqual(edited);
  expect(await signOut(auth, { mayLose: () => true, drafts })).toBe(true);
  expect(items.size).toBe(0);
});
