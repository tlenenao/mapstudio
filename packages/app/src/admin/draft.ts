import { type CatalogueKind, catalogueKindSchema, publishRequestSchema } from '@mapstudio/core';
import { createStore, entries, get, promisifyRequest, set, type UseStore } from 'idb-keyval';
import { savings } from '../persistence/leave.ts';
import type { Base } from './api.ts';
import { type Draft, recordOf } from './fields.ts';

/** What the person fills in. */
export type Sent = { id: string; version: number };
type Of<Kind> = {
  /** Two tabs may each have theirs: that of the entry, or its own for a new one. */
  key: string;
  kind: Kind;
  base: Base;
  draft: Draft;
  /** What the form held before it took another version, the last one at the end. */
  aside: readonly Draft[];
  /** `draft` is of the person, not a version that they only read. */
  isTyped: boolean;
  /** Typed, and published nowhere. */
  isDirty: boolean;
  /** The content of a publication that was sent, and whose outcome is unknown. */
  unsure: Sent | null;
};
export type EditedEntry = Of<CatalogueKind>;
/** An entry of the catalogue, or a quota. */
export type Edited = EditedEntry | Of<'operations'>;
/** `stamp`: another one at each write. */
type Kept = { username: string; at: number; stamp: string; edited: unknown };

const LATE = 5000;
const isDraft = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
const target = publishRequestSchema(catalogueKindSchema);
/** Null: written by another version of the application. The values of a draft are only judged by its form. */
function editedOf(found: unknown): Edited | null {
  const { key, kind, base, draft, aside, isTyped, isDirty, unsure } = recordOf(found);
  const isReadable =
    typeof key === 'string' &&
    (kind === 'operations' || target.safeParse({ base, content: kind }).success) &&
    [draft, ...(Array.isArray(aside) ? aside : [null])].every(isDraft) &&
    [isTyped, isDirty].every((flag) => typeof flag === 'boolean');
  if (!isReadable) return null;
  // Without what was sent, nothing can be recognised as ours.
  const { id, version } = recordOf(unsure);
  const isSent = target.safeParse({ base: { id, version }, content: kind }).success;
  return { ...(found as Edited), unsure: isSent ? (unsure as Sent) : null };
}

/**
 * What one person typed and did not publish, on this device, beside the drafts of the infographics: it outlives a
 * reload, a new sign-in, and the tab.
 */
export function createKeeper(username: string, store: UseStore = createStore('mapstudio', 'drafts')) {
  const keyOf = (key: string) => `admin:${username}:${key}`;
  let writing: Promise<void> = Promise.resolve();
  let turn = 0;
  let isWritten = true;
  /** False once a write failed or lasts, not while one is on its way. */
  let isKept = true;
  const listeners = new Set<() => void>();
  const tell = (next: boolean) => {
    if (next === isKept) return;
    isKept = next;
    for (const listener of listeners) listener();
  };
  // Of the first write that is not over: each letter begins another one.
  let late: ReturnType<typeof setTimeout> | undefined;
  const settle = (next: boolean) => {
    clearTimeout(late);
    late = undefined;
    tell(next);
  };
  /** The stamps of what this tab wrote or read. */
  const known = new Set<string>();
  const take = (kept: Kept | undefined): Edited | null => {
    const edited = editedOf(kept?.edited);
    if (kept && edited) known.add(kept.stamp);
    return edited;
  };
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
      late ??= setTimeout(tell, LATE, false);
      const kept: Kept = { username, at: Date.now(), stamp: crypto.randomUUID(), edited };
      known.add(kept.stamp);
      // `async`: the store may throw at once.
      writing = (async () => set(keyOf(edited.key), kept, store))().then(
        () => {
          if (mine !== turn) return;
          isWritten = true;
          settle(true);
        },
        // Full, or forbidden: the form still has it.
        () => {
          if (mine === turn) settle(false);
        },
      );
    },
    /** Another tab may have written since: that one stays. */
    forget(key: string): void {
      turn += 1;
      settle(true);
      release();
      const remove = async () =>
        store('readwrite', (objects) => {
          const request: IDBRequest<Kept | undefined> = objects.get(keyOf(key));
          request.onsuccess = () => {
            if (request.result && known.has(request.result.stamp)) objects.delete(keyOf(key));
          };
          return promisifyRequest(objects.transaction);
        });
      remove().catch(() => {});
    },
    /** False: closing the page would lose something. */
    isKept: () => isKept,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read: (key: string): Promise<Edited | null> =>
      (async () => get<Kept>(keyOf(key), store))().then(take, () => null),
    /** The last one, whatever the tab. */
    latest: (): Promise<Edited | null> =>
      (async () => entries<IDBValidKey, Kept>(store))().then(
        (all) =>
          take(
            all
              .filter(([key, kept]) => String(key).startsWith('admin:') && kept?.username === username)
              .map(([, kept]) => kept)
              .filter(({ edited }) => editedOf(edited))
              .sort((a, b) => b.at - a.at)[0],
          ),
        () => null,
      ),
  };
}
export type Keeper = ReturnType<typeof createKeeper>;
