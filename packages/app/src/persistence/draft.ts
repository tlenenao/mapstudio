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
  /**
   * The page goes away before its last `write` ends: kept at once, or not at all when there is no room. Stands for
   * the draft until the next write or claim.
   */
  leave(draft: Draft): void;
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

// Both may throw: storage blocked, or full.
const attempt = <T>(action: () => T): T | null => {
  try {
    return action();
  } catch {
    return null;
  }
};
const NOTE = 'mapstudio:leaving:';

/** `notes`: written before the call returns, which IndexedDB never does. */
export function createDrafts(
  store: UseStore = createStore('mapstudio', 'drafts'),
  notes: () => Storage = () => localStorage,
): DraftStore {
  const noteOf = (key: string) => attempt(() => notes().getItem(NOTE + key));
  /** Not one left since. */
  const forget = (key: string, note: string | null) => {
    if (note !== null && noteOf(key) === note) attempt(() => notes().removeItem(NOTE + key));
  };
  /** What was left, unless another tab has claimed the draft since. */
  const latest = (old: unknown, note: string | null): unknown => {
    const left = note === null ? null : attempt(() => JSON.parse(note) as Draft);
    return left && (old === undefined || (old as Draft).tab === left.tab) ? left : old;
  };
  /** `when` is asked inside the transaction: another tab may have written since. */
  async function empty(key: string, accepts: (found: unknown) => boolean, tab?: string): Promise<void> {
    const note = noteOf(key);
    let emptied = false;
    const when = (old: unknown) => {
      emptied = accepts(latest(old, note));
      return emptied;
    };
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
    if (emptied) forget(key, note);
  }
  return {
    // `async`: `indexedDB.open` may throw at once.
    async read(id, username) {
      const key = keyOf(id, username);
      return latest(await get(key, store), noteOf(key));
    },
    async claim(id, username, tab) {
      const key = keyOf(id, username);
      const note = noteOf(key);
      let found: unknown;
      await update<object>(
        key,
        (old) => {
          found = latest(old, note);
          return { ...(found as object | undefined), tab };
        },
        store,
      );
      forget(key, note);
      return found;
    },
    async write(draft) {
      const key = keyOf(draft.base.id, draft.username);
      const note = noteOf(key);
      let mine = false;
      await update<Draft>(
        key,
        (old) => {
          // Absent: emptied by the browser, since a claim always leaves a mark.
          mine = old === undefined || old.tab === draft.tab;
          return mine ? draft : (old as Draft);
        },
        store,
      );
      if (mine) forget(key, note);
      return mine;
    },
    leave(draft) {
      attempt(() => notes().setItem(NOTE + keyOf(draft.base.id, draft.username), JSON.stringify(draft)));
    },
    erase: (id, username, tab, when) => empty(keyOf(id, username), when, tab),
    async strip(username, except) {
      for (const key of await keys<string>(store)) {
        const id = key.slice(0, ID_LENGTH);
        if (key !== keyOf(id, username) || id === except) continue;
        // Read first: a draft that stays is not written again.
        if (isEmptied(latest(await get(key, store), noteOf(key)))) await empty(key, isEmptied);
      }
    },
  };
}
