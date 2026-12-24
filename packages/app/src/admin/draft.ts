import type { CatalogueKind } from '@mapstudio/core';
import { createStore, del, entries, get, set, type UseStore } from 'idb-keyval';
import { savings } from '../persistence/leave.ts';
import type { Base } from './api.ts';
import type { Draft } from './fields.ts';

/** What the person fills in. */
export type Edited = {
  /** Two tabs may each have theirs: that of the entry, or its own for a new one. */
  key: string;
  kind: CatalogueKind;
  base: Base;
  draft: Draft;
  /** What they typed before the form took another version. */
  aside: Draft | null;
  /** Typed, and published nowhere. */
  isDirty: boolean;
};
type Kept = { username: string; at: number; edited: Edited };

/**
 * What one person typed and did not publish, on this device, beside the drafts of the infographics: it outlives a
 * reload, a new sign-in, and the tab.
 */
export function createKeeper(username: string, store: UseStore = createStore('mapstudio', 'drafts')) {
  const keyOf = (key: string) => `admin:${username}:${key}`;
  let writing: Promise<void> = Promise.resolve();
  let turn = 0;
  let isWritten = true;
  // Only what this device could not write would be lost.
  const ask = (event: BeforeUnloadEvent) => {
    if (!isWritten) event.preventDefault();
  };
  const release = () => {
    savings.delete(saving);
    removeEventListener('beforeunload', ask);
  };
  // Signing out waits for it, and asks if it would lose something.
  const saving = {
    id: 'admin',
    flush: () => writing,
    close: async () => {
      await writing;
      release();
    },
    getView: () => ({
      state: { status: 'saved', pending: 0, unwritten: isWritten ? 0 : 1, readOnly: false } as const,
    }),
  };

  return {
    keep(edited: Edited): void {
      savings.add(saving);
      addEventListener('beforeunload', ask);
      const mine = ++turn;
      isWritten = false;
      const kept: Kept = { username, at: Date.now(), edited };
      // `async`: the store may throw at once.
      writing = (async () => set(keyOf(edited.key), kept, store))().then(
        () => {
          if (mine === turn) isWritten = true;
        },
        // Full, or forbidden: the form still has it.
        () => {},
      );
    },
    forget(key: string): void {
      turn += 1;
      isWritten = true;
      release();
      (async () => del(keyOf(key), store))().catch(() => {});
    },
    /** False: closing the page would lose something. */
    isKept: () => isWritten,
    read: (key: string): Promise<Edited | null> =>
      (async () => get<Kept>(keyOf(key), store))().then(
        (kept) => kept?.edited ?? null,
        () => null,
      ),
    /** The last one, whatever the tab. */
    latest: (): Promise<Edited | null> =>
      (async () => entries<IDBValidKey, Partial<Kept>>(store))().then(
        (all) =>
          all
            .filter(
              ([key, kept]) => kept.edited && kept.username === username && String(key).startsWith('admin:'),
            )
            .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))[0]?.[1].edited ?? null,
        () => null,
      ),
  };
}
export type Keeper = ReturnType<typeof createKeeper>;
