import type { Change, FrozenLayout, JsonPatch } from '@mapstudio/core';
import { createStore } from 'idb-keyval';
import { createApiClient } from '../api.ts';
import { createDrafts, type DraftStore } from '../draft.ts';
import { createSync, type Sync } from '../sync.ts';
import type { FakeService } from './service.ts';

export const ID = '00000000-0000-4000-8000-000000000001';

/** Lets IndexedDB and the answers advance. `setImmediate` is real, whatever the clock of the test. */
export async function settle(rounds = 40): Promise<void> {
  for (let round = 0; round < rounds; round++) await new Promise((resolve) => setImmediate(resolve));
}

/** A storage that answers at once, for what a page leaves. */
export function createNotes(): Storage {
  const held = new Map<string, string>();
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
    key: (index: number) => [...held.keys()][index] ?? null,
    get length() {
      return held.size;
    },
  } as Storage;
}

export function changeOf(patches: JsonPatch[], label = 'modifier'): Change {
  const author = { kind: 'person', name: 'demo' } as const;
  return { id: crypto.randomUUID(), at: new Date().toISOString(), author, label, patches, inverse: [] };
}
export const titled = (value: string): Change => changeOf([{ op: 'replace', path: '/title/text', value }]);

export type Tab = {
  id: string;
  sync: Sync;
  drafts: DraftStore;
  layout: FrozenLayout | null;
  /** Stops everything at once, as a crash does: nothing more leaves, and no answer arrives. */
  kill(): void;
};
const never = new Promise<never>(() => {});

export function openTab(
  service: FakeService,
  {
    drafts = createDrafts(createStore('test', 'drafts')),
    id: infographic = ID,
    isGone = async () => false,
  }: { drafts?: DraftStore; id?: string; isGone?: (tab: string) => Promise<boolean> } = {},
): Tab {
  const id = crypto.randomUUID();
  let dead = false;
  // Not `async`: a call that throws at once, as `indexedDB.open` may, must reach the engine as it is.
  const alive =
    <A extends unknown[], T>(call: (...args: A) => Promise<T>) =>
    (...args: A): Promise<T> => {
      if (dead) return never;
      return call(...args).then(
        (answer) => (dead ? never : answer),
        (error) => {
          if (dead) return never;
          throw error;
        },
      );
    };
  const fresh = async () => ({ token: 'secret-token', username: 'demo', expiresAt: 0 });
  const tab: Tab = {
    id,
    drafts,
    layout: null,
    kill: () => {
      dead = true;
    },
    sync: createSync(infographic, {
      api: createApiClient({
        auth: { freshToken: fresh, refresh: fresh },
        fetch: alive(service.fetch) as typeof fetch,
        tab: id,
      }),
      drafts: {
        claim: alive(drafts.claim),
        read: alive(drafts.read),
        write: alive(drafts.write),
        leave: (draft) => {
          if (!dead) drafts.leave(draft);
        },
        erase: alive(drafts.erase),
        strip: alive(drafts.strip),
      },
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      username: 'demo',
      tab: id,
      isGone,
      layout: () => tab.layout,
    }),
  };
  return tab;
}
