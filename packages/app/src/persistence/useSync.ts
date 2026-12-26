import type { Auth } from '@mapstudio/auth';
import type { Change, Definition, DefinitionRecord, ExportRequest, FrozenLayout } from '@mapstudio/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { holdTab, isGone } from './alive.ts';
import { ApiFailure, codeOf, createApiClient, type ExportedFile, type FailureCode } from './api.ts';
import { createDrafts } from './draft.ts';
import { forgetEdited, savings, wasEdited } from './leave.ts';
import { createSync, type Opened, OpeningReplaced, type SyncState } from './sync.ts';

export type SaveView = {
  /** `failed`: nothing could be opened. What was shown before, if anything, stays, read only. */
  phase: 'opening' | 'open' | 'failed';
  /** Of the opening. While `open`, `not-found`: the version saved was asked for, and is gone. */
  failure: FailureCode | null;
  /** A new `key` each time something else must be shown: the editor reads its content once. */
  content:
    | (Pick<Opened, 'definition' | 'layout'> & {
        key: number;
        /** Changes of an earlier page that this one took back. */
        recovered: number;
      })
    | null;
  /** Means nothing about the content unless `phase` is `open`, except `readOnly`: true once closing begins. */
  state: SyncState;
};
export type Saving = {
  id: string;
  /** The one that holds the lock: what else writes on this infographic is refused under another. */
  tab: string;
  /** With the definition that the change gives. */
  add(change: Change, definition: Definition): Promise<void>;
  /** At each composition: the lines that it froze. */
  composed(layout: FrozenLayout): void;
  /** Again: after a failure, or to take over from another tab. Never rejects. */
  open(options?: { takeOver?: boolean }): Promise<void>;
  /**
   * After `conflict` or `rejected`: gives up what the service does not have, and shows what it has. Rejects with
   * an `ApiFailure`, and gives up nothing, when that cannot be read: this device may hold the only copy.
   */
  revert(): Promise<void>;
  /**
   * What is on the screen becomes another infographic, whose identifier is returned. The draft is given up only
   * then. Rejects with an `ApiFailure`: `mayBeCreated` tells whether the copy may exist all the same.
   */
  copy(): Promise<string>;
  /** What the service has, whoever may write it. */
  read(): Promise<DefinitionRecord>;
  /** What the service has becomes another infographic, with its images: `ApiClient.copy`. */
  duplicate(): Promise<string>;
  dropUnreadable(): Promise<void>;
  flush(): Promise<void>;
  /** Called before each send and before the page goes: what the screen still keeps is added then. */
  beforeLeaving(release: () => void): void;
  /** Does what `beforeLeaving` was given. */
  release(): void;
  /** `ApiClient.exportFile`, for this infographic. */
  exportFile(request: ExportRequest, signal: AbortSignal): Promise<ExportedFile>;
  /** On `pagehide`. */
  leavePage(): void;
  /** When the screen goes and the page stays: sends what waits, whatever its size. */
  close(): Promise<void>;
  getView(): SaveView;
  subscribe(listener: () => void): () => void;
};

let keys = 0;

/** Around a `Sync`, what the screen shows. One view for the definition and the right to change it. */
export function openSaving(id: string, deps: Omit<Parameters<typeof createSync>[1], 'layout'>): Saving {
  let lines: FrozenLayout | null = null;
  let definition: Definition | null = null;
  let closing: Promise<void> | null = null;
  let release = () => {};
  // Otherwise it would find the lock of its own page, or give up the lock that it has just taken.
  const before = [...savings].filter((saving) => saving.id === id).map((saving) => saving.close());

  const sync = createSync(id, { ...deps, layout: () => lines });
  const listeners = new Set<() => void>();
  let view: SaveView = { phase: 'opening', failure: null, content: null, state: sync.getState() };
  const set = (part: Partial<SaveView>) => {
    const state = sync.getState();
    view = { ...view, ...part, state: closing ? { ...state, readOnly: true } : state };
    for (const listener of listeners) listener();
  };
  sync.subscribe(() => set({}));

  function show({ definition: shown, layout, recovered, later }: Opened): void {
    definition = shown;
    lines = null;
    const { status } = sync.getState();
    const back = status === 'saved' || status === 'saving' ? recovered : 0;
    set({
      phase: 'open',
      failure: null,
      content: { key: ++keys, definition: shown, layout, recovered: back },
    });
    void later?.then(show);
  }
  async function open(options?: { takeOver?: boolean }): Promise<void> {
    await Promise.all(before);
    if (closing) return;
    set({ phase: 'opening', failure: null });
    try {
      show(await sync.open({ takeOver: options?.takeOver || wasEdited() }));
      if (wasEdited()) forgetEdited();
    } catch (error) {
      if (error instanceof OpeningReplaced) return;
      set({ phase: 'failed', failure: codeOf(error) });
    }
  }
  // `opening` first: the state says `saved` as soon as nothing waits any more.
  async function discard(): Promise<void> {
    set({ phase: 'opening' });
    await sync.discard();
  }
  /** Without what the service refuses in it: lines can be cut again, and a map chosen again, not the work. */
  async function copyOf(shown: Definition, kept: FrozenLayout | null): Promise<string> {
    try {
      return (await deps.api.create(shown, kept, id)).id;
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      const { code, block } = error;
      if (kept && (code === 'invalid' || code === 'too-large')) return copyOf(shown, null);
      if (
        code !== 'style-refused' ||
        !shown.pages.some(({ blocks }) => blocks.some((one) => one.id === block))
      )
        throw error;
      const pages = shown.pages.map((page) => ({
        ...page,
        blocks: page.blocks.filter((one) => one.id !== block),
      }));
      return copyOf({ ...shown, pages }, null);
    }
  }
  async function close(): Promise<void> {
    release();
    const { pending, readOnly, status, unwritten } = sync.getState();
    // Offline, `sync.close()` tries once more: enough for what this device keeps.
    if (pending > 0 && !readOnly && (status !== 'offline' || unwritten > 0)) await sync.flush();
    await sync.close();
    savings.delete(saving);
  }

  const saving: Saving = {
    id,
    tab: deps.tab,
    add(change, next) {
      definition = next;
      return sync.add(change);
    },
    composed(layout) {
      lines = layout;
    },
    open,
    async revert() {
      await deps.api.read(id).catch((error) => {
        if (codeOf(error) === 'not-found') set({ failure: 'not-found' });
        throw error;
      });
      // The person has left: they no longer see what they would give up.
      if (closing) return;
      await discard();
      await open();
    },
    async copy() {
      if (!definition) throw new ApiFailure('invalid');
      const shown = definition;
      const kept = lines ?? view.content?.layout ?? null;
      const copy = await copyOf(shown, kept);
      const { status } = sync.getState();
      if (status === 'conflict' || status === 'rejected') await discard();
      return copy;
    },
    read: () => deps.api.read(id),
    duplicate: () => deps.api.copy(id),
    dropUnreadable: sync.dropUnreadable,
    flush() {
      release();
      return sync.flush();
    },
    beforeLeaving(next) {
      release = next;
    },
    release: () => release(),
    exportFile: (request, signal) => deps.api.exportFile(id, request, signal),
    leavePage() {
      release();
      void sync.close();
    },
    close: () => {
      if (!closing) {
        closing = close();
        set({});
      }
      return closing;
    },
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  savings.add(saving);
  void open();
  return saving;
}

const never = () => () => {};
/** Saves an infographic as long as the screen is mounted. `null` until then. */
export function useSync(id: string, auth: Auth): { saving: Saving | null; view: SaveView | null } {
  const [current, setCurrent] = useState<Saving | null>(null);
  useEffect(() => {
    const state = auth.getState();
    const tab = crypto.randomUUID();
    const releaseTab = holdTab(tab);
    const saving = openSaving(id, {
      api: createApiClient({ auth, fetch, tab }),
      drafts: createDrafts(),
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      username: state.status === 'signed-out' ? '' : state.username,
      tab,
      isGone,
    });
    setCurrent(saving);
    const flush = () => void saving.flush();
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const onLeaving = (event: BeforeUnloadEvent) => {
      // Before it is asked whether something would be lost.
      saving.release();
      if (saving.getView().state.unwritten > 0) event.preventDefault();
    };
    document.addEventListener('visibilitychange', onHidden);
    addEventListener('online', flush);
    addEventListener('beforeunload', onLeaving);
    addEventListener('pagehide', saving.leavePage);
    return () => {
      // The page may be closed while the last send is still on its way.
      void saving.close().finally(() => {
        releaseTab();
        document.removeEventListener('visibilitychange', onHidden);
        removeEventListener('online', flush);
        removeEventListener('beforeunload', onLeaving);
        removeEventListener('pagehide', saving.leavePage);
      });
    };
  }, [id, auth]);
  // The one of another infographic, for one render.
  const saving = current?.id === id ? current : null;
  const view = useSyncExternalStore(saving?.subscribe ?? never, () => saving?.getView() ?? null);
  return { saving, view };
}
