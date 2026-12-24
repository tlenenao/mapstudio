import type { CatalogueKind } from '@mapstudio/core';
import { savings } from '../persistence/leave.ts';
import type { Base } from './api.ts';
import type { Draft } from './fields.ts';

/** What the person fills in. */
export type Edited = {
  kind: CatalogueKind;
  base: Base;
  draft: Draft;
  /** What they typed before the form took another version. */
  aside: Draft | null;
  /** Typed, and published nowhere. */
  isDirty: boolean;
};

const KEY = 'mapstudio.admin';
const ask = (event: BeforeUnloadEvent) => event.preventDefault();
/** In the storage of the tab: a reload, or a new sign-in, gives it back. Only closing the tab loses it. */
const saving = {
  id: KEY,
  close: async () => forgetDraft(),
  flush: async () => {},
  // Signing out loses it: `signOut` then asks.
  getView: () => ({ state: { status: 'saved', pending: 0, unwritten: 1, readOnly: false } as const }),
};

export function keepDraft(username: string, edited: Edited): void {
  savings.add(saving);
  addEventListener('beforeunload', ask);
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ username, edited }));
  } catch {
    // Full, or forbidden: the form still has it, and the browser asks before it closes the page.
  }
}
export function forgetDraft(): void {
  savings.delete(saving);
  letLeave();
  sessionStorage.removeItem(KEY);
}
/** The page goes away and comes back: nothing to ask. */
export const letLeave = (): void => removeEventListener('beforeunload', ask);
/** Never that of another person. */
export function readDraft(username: string): Edited | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (kept?.username === username) {
      keepDraft(username, kept.edited);
      return kept.edited;
    }
  } catch {
    // Not written by this version of the page.
  }
  forgetDraft();
  return null;
}
