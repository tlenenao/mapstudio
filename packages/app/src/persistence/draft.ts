import type { Change, DefinitionRecord, FrozenLayout } from '@mapstudio/core';
import { createStore, get, keys, type UseStore, update } from 'idb-keyval';

/** Nothing reads what undoes a change once the page is gone. */
export type Waiting = Omit<Change, 'inverse'>;
export type Draft = {
  base: DefinitionRecord;
  username: string;
  /** The tab that writes: the one that holds the lock of the service. New at each load of the page. */
  tab: string;
  pending: Waiting[];
  /** The first `count` changes of `pending` leave, or have left, under this `changeId`. */
  batch: { changeId: string; count: number } | null;
  layout: FrozenLayout | null;
  savedAt: string;
};
// What the storage holds may come from another version of the application: `unknown`.
// `undefined`, or an object without `base`: no draft yet.
export type DraftStore = {
  read(id: string, username: string): Promise<unknown>;
  /** Makes `tab` the only one that writes, and gives what was written until then, in one transaction. */
  claim(id: string, username: string, tab: string): Promise<unknown>;
  /** False, and nothing is written, once another tab has claimed the draft. */
  write(draft: Draft): Promise<boolean>;
  /** Leaves only the mark of `tab`, if `when` accepts what is there. Works in a full storage too. */
  erase(id: string, username: string, tab: string, when: (found: unknown) => boolean): Promise<void>;
  /**
   * For signing out, once each `Sync` is closed: of the drafts of that person where nothing waits, only the
   * mark of their tab stays. An open tab writes its own again at its next change. `except`: an infographic.
   * A full storage loses the marks too: a tab that had lost a draft may then take it back. Accepted.
   */
  strip(username: string, except?: string): Promise<void>;
};

// The identifier has a fixed length: no username can give the key of another.
const ID_LENGTH = 36;
const keyOf = (id: string, username: string) => `${id}:${username}`;

const isEmptied = (found: unknown) => {
  const { base, pending } = (found ?? {}) as Partial<Draft>;
  return base !== undefined && Array.isArray(pending) && pending.length === 0;
};

export function createDrafts(store: UseStore = createStore('mapstudio', 'drafts')): DraftStore {
  /** `when` is asked inside the transaction: another tab may have written since. */
  async function empty(key: string, when: (found: unknown) => boolean, tab?: string): Promise<void> {
    try {
      await update<unknown>(key, (old) => (when(old) ? { tab: tab ?? (old as Draft).tab } : old), store);
    } catch {
      // A full storage may refuse even a mark, but not a deletion.
      await store(
        'readwrite',
        (objects) =>
          new Promise<void>((resolve, reject) => {
            const { transaction } = objects;
            const request = objects.get(key);
            request.onsuccess = () => {
              if (when(request.result)) objects.delete(key);
            };
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error);
          }),
      );
    }
  }
  return {
    // `async`: `indexedDB.open` may throw at once.
    async read(id, username) {
      return get(keyOf(id, username), store);
    },
    async claim(id, username, tab) {
      let found: unknown;
      await update<object>(
        keyOf(id, username),
        (old) => {
          found = old;
          return { ...old, tab };
        },
        store,
      );
      return found;
    },
    async write(draft) {
      let mine = false;
      await update<Draft>(
        keyOf(draft.base.id, draft.username),
        (old) => {
          // Absent: emptied by the browser, since a claim always leaves a mark.
          mine = old === undefined || old.tab === draft.tab;
          return mine ? draft : (old as Draft);
        },
        store,
      );
      return mine;
    },
    erase: (id, username, tab, when) => empty(keyOf(id, username), when, tab),
    async strip(username, except) {
      for (const key of await keys<string>(store)) {
        const id = key.slice(0, ID_LENGTH);
        if (key !== keyOf(id, username) || id === except) continue;
        // Read first: a draft that stays is not written again.
        if (isEmptied(await get(key, store))) await empty(key, isEmptied);
      }
    },
  };
}
