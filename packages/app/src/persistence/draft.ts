import type { Change, DefinitionRecord, FrozenLayout } from '@mapstudio/core';
import { createStore, get, type UseStore, update } from 'idb-keyval';

export type Draft = {
  base: DefinitionRecord;
  username: string;
  /** The tab that writes: the one that holds the lock of the service. New at each load of the page. */
  tab: string;
  pending: Change[];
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
};

// The identifier has a fixed length: no username can give the key of another.
const keyOf = (id: string, username: string) => `${id}:${username}`;

export function createDrafts(store: UseStore = createStore('mapstudio', 'drafts')): DraftStore {
  return {
    read: (id, username) => get(keyOf(id, username), store),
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
  };
}
