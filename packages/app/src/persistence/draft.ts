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
  // One for each tab: that of a tab which has lost the draft must not replace the one that counts.
  const nameOf = (key: string, old: unknown) => `${NOTE}${key}:${(old as Partial<Draft> | undefined)?.tab}`;
  const noteAt = (name: string) => attempt(() => notes().getItem(name));
  /** Not one left since. */
  const forget = (name: string, note: string | null) => {
    if (note !== null && noteAt(name) === note) attempt(() => notes().removeItem(name));
  };
  /** The draft `old`, or what its tab left; `forget`: once that is no longer of use. */
  const latest = (key: string, old: unknown): { draft: unknown; forget: () => void } => {
    const name = nameOf(key, old);
    const note = noteAt(name);
    const left = note === null ? null : attempt(() => JSON.parse(note) as Draft);
    return { draft: left ?? old, forget: () => forget(name, note) };
  };
  /** Of that person, those that no draft waits for. */
  async function sweep(username: string, except?: string): Promise<void> {
    const names = attempt(() => Array.from(notes(), (_, i) => notes().key(i) ?? '')) ?? [];
    for (const name of names) {
      const key = name.slice(NOTE.length, name.lastIndexOf(':'));
      const id = key.slice(0, ID_LENGTH);
      if (!name.startsWith(NOTE) || key !== keyOf(id, username) || id === except) continue;
      if (name !== nameOf(key, await get(key, store))) forget(name, noteAt(name));
    }
  }
  /** `when` is asked inside the transaction: another tab may have written since. */
  async function empty(key: string, accepts: (found: unknown) => boolean, tab?: string): Promise<void> {
    let done: (() => void) | null = null;
    const when = (old: unknown) => {
      const { draft, forget } = latest(key, old);
      const emptied = accepts(draft);
      done = emptied ? forget : null;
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
    (done as (() => void) | null)?.();
  }
  return {
    // `async`: `indexedDB.open` may throw at once.
    async read(id, username) {
      const key = keyOf(id, username);
      return latest(key, await get(key, store)).draft;
    },
    async claim(id, username, tab) {
      const key = keyOf(id, username);
      let found = latest(key, undefined);
      await update<object>(
        key,
        (old) => {
          found = latest(key, old);
          return { ...(found.draft as object | undefined), tab };
        },
        store,
      );
      found.forget();
      return found.draft;
    },
    async write(draft) {
      const key = keyOf(draft.base.id, draft.username);
      const name = nameOf(key, draft);
      const note = noteAt(name);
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
      if (mine) forget(name, note);
      return mine;
    },
    leave(draft) {
      attempt(() =>
        notes().setItem(nameOf(keyOf(draft.base.id, draft.username), draft), JSON.stringify(draft)),
      );
    },
    erase: (id, username, tab, when) => empty(keyOf(id, username), when, tab),
    async strip(username, except) {
      for (const key of await keys<string>(store)) {
        const id = key.slice(0, ID_LENGTH);
        if (key !== keyOf(id, username) || id === except) continue;
        // Read first: a draft that stays is not written again.
        if (isEmptied(latest(key, await get(key, store)).draft)) await empty(key, isEmptied);
      }
      await sweep(username, except);
    },
  };
}
