import {
  applyPatches,
  type Change,
  type ChangeRequest,
  type Definition,
  DefinitionError,
  type DefinitionRecord,
  type FrozenLayout,
  frozenLayoutSchema,
  MAX_PATCHES,
  migrate,
  replay,
} from '@mapstudio/core';
import { type ApiClient, ApiFailure } from './api.ts';
import type { Draft, DraftStore } from './draft.ts';

export type SyncState = {
  /** `saving`: changes wait for the next send. `offline`: the last call failed, and will be tried again. */
  status: 'saved' | 'saving' | 'offline' | 'conflict' | 'locked' | 'rejected';
  /** When the service last stored something. */
  savedAt: string | null;
  /** Changes that the service is not known to have. */
  pending: number;
  /** Those of them that are written nowhere: closing the page would lose them. */
  unwritten: number;
  /** This tab holds neither the lock nor the draft: a change would be written nowhere. */
  readOnly: boolean;
  /** `storage`: no local draft. `layout`: the service lacks the frozen lines. `draft`: one is kept, unreadable. */
  warnings: readonly ('storage' | 'layout' | 'draft')[];
};
export type Opened = {
  definition: Definition;
  layout: FrozenLayout | null;
  /** Changes taken back from the draft. */
  recovered: number;
  /** Set when the service does not answer: the draft is shown, read only, until this settles. Never rejects. */
  later: Promise<Opened> | null;
};
export type Sync = {
  /** Again after `locked`, `conflict` or `rejected`: this tab then forgets its `unwritten` changes. */
  open(options?: { takeOver?: boolean }): Promise<Opened>;
  /** Settles once the change is written here, or known not to be. */
  add(change: Change): Promise<void>;
  /** Sends everything now. Never rejects: the state says what became of it. */
  flush(): Promise<void>;
  /** After an explicit choice: empties the draft, or lets go of the unreadable one. */
  discard(): Promise<void>;
  /** On `pagehide`: both calls leave without waiting for anything. */
  close(): Promise<void>;
  getState(): SyncState;
  subscribe(listener: () => void): () => void;
};

const SEND_MS = 30_000;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;
// Below the 2 MB of the service. MAX_VALUES is that of `api/index.ts` in core.
const MAX_BYTES = 1_500_000;
const MAX_VALUES = 105_000;
const MAX_KEEPALIVE_BYTES = 64 * 1024;
const MAX_LABEL = 240;
// Of a request without its patches and its layout: five properties, a label, two identifiers.
const ENVELOPE = { bytes: 2000, values: 5 };

type Size = { patches: number; bytes: number; values: number };
type Batch = NonNullable<Draft['batch']>;
type Known = { draft: Draft; definition: Definition };

// Refused again, however often the same request is sent.
const FINAL = new Set<ApiFailure['code']>(['invalid', 'too-large', 'not-found']);
const codeOf = (error: unknown) => (error instanceof ApiFailure ? error.code : 'offline');
const patchesOf = (changes: readonly Change[]) => changes.flatMap(({ patches }) => patches);

const encoder = new TextEncoder();
const bytesOf = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
// As the service counts them. No deeper than what the service takes, 40 levels.
const valuesOf = (value: unknown): number =>
  typeof value === 'object' && value !== null
    ? Object.values(value).reduce((sum: number, child) => sum + 1 + valuesOf(child), 0)
    : 0;
// Measured once: neither a change nor a layout is ever modified.
const sizes = new WeakMap<object, Size | null>();
function sizeOf(value: object, isLayout = false): Size | null {
  let size = sizes.get(value);
  if (size === undefined) {
    // A layout that breaks its schema: the service would refuse the whole request for it.
    const refused = isLayout && !frozenLayoutSchema.safeParse(value).success;
    const patches = Array.isArray(value) ? value.length : 0;
    size = refused ? null : { patches, bytes: bytesOf(value), values: valuesOf(value) };
    sizes.set(value, size);
  }
  return size;
}
/** `layout`: goes with them. */
function fits(changes: readonly Change[], layout?: FrozenLayout): boolean {
  const parts = changes.map(({ patches }) => sizeOf(patches));
  if (layout) parts.push(sizeOf(layout, true));
  let [patches, bytes, values] = [0, ENVELOPE.bytes, ENVELOPE.values];
  for (const part of parts) {
    if (!part) return false;
    patches += part.patches;
    bytes += part.bytes;
    values += part.values;
  }
  return patches <= MAX_PATCHES && bytes <= MAX_BYTES && values <= MAX_VALUES;
}

/** What the storage holds, when it is a draft that still gives a definition. */
function understand(found: unknown): Known | 'none' | 'unreadable' {
  const draft = found as Draft | undefined;
  if (draft?.base === undefined) return 'none';
  try {
    const base = { ...draft.base, definition: migrate(draft.base.definition) as Definition };
    const definition = applyPatches(base.definition, patchesOf(draft.pending));
    const layout = draft.layout && sizeOf(draft.layout, true) ? draft.layout : null;
    return { draft: { ...draft, base, layout }, definition };
  } catch {
    return 'unreadable';
  }
}
const storedAs = (base: DefinitionRecord, changes: readonly Change[], revision: number) => ({
  ...base,
  revision,
  definition: replay(base.definition, patchesOf(changes)),
});

export function createSync(
  id: string,
  deps: {
    api: ApiClient;
    drafts: DraftStore;
    now: () => string;
    /** UUIDs: the service refuses any other `changeId`. */
    newId: () => string;
    username: string;
    tab: string;
    /** The frozen lines of the last composed document. */
    layout: () => FrozenLayout | null;
  },
): Sync {
  const { api, drafts, now, newId, username, tab } = deps;
  const listeners = new Set<() => void>();

  let base: DefinitionRecord | null = null;
  let layout: FrozenLayout | null = null;
  let pending: readonly Change[] = [];
  // The next send, or the current one. Written with each change, so that a send that cannot wait for
  // IndexedDB, at the closing, is known at the next opening.
  let batch: Batch | null = null;
  // The batch may have left: it stays as it is until its answer.
  let left = false;
  let inFlight = false;

  let status: SyncState['status'] = 'saved';
  let savedAt: string | null = null;
  let readOnly = true;
  const warnings = new Set<SyncState['warnings'][number]>();
  // False: the draft in the storage must stay as it is.
  let local = false;
  // Changes since the opening. They are written, and stored by the service, in the order of their arrival.
  let added = 0;
  let written = 0;
  let accepted = 0;
  // Those to send now.
  let goal = 0;

  // An `open()` replaces the one before, whose late answers no longer count.
  let opening = 0;
  let closed = false;
  let writes: Promise<void> = Promise.resolve();
  let running: Promise<void> | null = null;
  let retryOpening: (() => Promise<void>) | null = null;
  let delay = RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const unwritten = () => added - Math.max(written, accepted);
  const stateOf = (): SyncState => ({
    status,
    savedAt,
    pending: added - accepted,
    unwritten: unwritten(),
    readOnly,
    warnings: [...warnings],
  });
  let state = stateOf();
  const publish = () => {
    state = stateOf();
    for (const listener of listeners) listener();
  };

  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  /** Without effect if something is already planned. */
  function schedule(ms: number, action: () => Promise<void>): void {
    if (closed) return;
    timer ??= setTimeout(() => {
      timer = null;
      void action();
    }, ms);
  }
  function retry(action: () => Promise<void>): void {
    schedule(delay, action);
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  }
  const sendable = () => !closed && !readOnly && (status === 'saving' || status === 'offline');

  function lose(): void {
    status = 'locked';
    readOnly = true;
    stopTimer();
  }

  /** Writes the whole draft: IndexedDB keeps the order of the calls, and the next one makes up for a failure. */
  function persist(): Promise<void> {
    if (!base || !local) return Promise.resolve();
    const [turn, upTo] = [opening, added];
    layout = deps.layout() ?? layout;
    const draft = { base, username, tab, pending: [...pending], batch, layout, savedAt: now() };
    writes = drafts.write(draft).then(
      (mine) => {
        if (turn !== opening) return;
        if (mine) {
          written = Math.max(written, upTo);
          warnings.delete('storage');
        } else lose();
        publish();
      },
      () => {
        if (turn !== opening) return;
        warnings.add('storage');
        publish();
      },
    );
    return writes;
  }

  /** As many changes as one request takes. A change too large alone leaves alone: never cut. */
  function prepare(): void {
    if (left) return;
    let count = Math.min(1, pending.length);
    while (count < pending.length && fits(pending.slice(0, count + 1))) count++;
    // One identifier for one content, always: the service answers a known one without looking at the changes.
    if (count !== (batch?.count ?? 0)) batch = count === 0 ? null : { changeId: newId(), count };
  }
  /** Fixes the next batch. If the layout does not fit beside all the changes, only the last ones wait for it. */
  function freeze(): void {
    if (!batch || left) return;
    left = true;
    layout = deps.layout() ?? layout;
    if (!layout || batch.count < pending.length || fits(pending, layout)) return;
    let first = 1;
    while (first < pending.length && !fits(pending.slice(first), layout)) first++;
    if (first < pending.length) batch = { changeId: newId(), count: first };
  }
  function requestOf({ changeId, count }: Batch, { revision }: DefinitionRecord): ChangeRequest {
    const changes = pending.slice(0, count);
    const last = count === pending.length && layout !== null;
    const sent = last && layout && fits(changes, layout) ? layout : null;
    if (sent) warnings.delete('layout');
    else if (last) warnings.add('layout');
    return {
      changeId,
      baseRevision: revision,
      // `toWellFormed`: the cut may fall inside a character, and the service would refuse the half.
      label: (changes.at(-1) as Change).label.slice(0, MAX_LABEL).toWellFormed(),
      patches: patchesOf(changes),
      layout: sent,
    };
  }

  function accept(revision: number): void {
    if (!base || !batch) return;
    const { count } = batch;
    base = storedAs(base, pending.slice(0, count), revision);
    pending = pending.slice(count);
    accepted += count;
    batch = null;
    left = false;
    prepare();
    delay = RETRY_MS;
    savedAt = now();
    if (status !== 'locked') status = pending.length > 0 ? 'saving' : 'saved';
    void persist();
    publish();
  }
  function fail(error: unknown): void {
    const code = codeOf(error);
    if (code === 'locked') lose();
    else if (code === 'conflict') status = 'conflict';
    else if (FINAL.has(code)) status = 'rejected';
    else {
      status = 'offline';
      retry(run);
    }
    publish();
  }

  /** One send at a time, until `goal`. */
  function run(): Promise<void> {
    running ??= sendAll().finally(() => {
      running = null;
    });
    return running;
  }
  async function sendAll(): Promise<void> {
    const turn = opening;
    stopTimer();
    while (base && batch && accepted < goal) {
      const prepared = batch;
      freeze();
      if (batch !== prepared) void persist();
      // The draft names this batch before it leaves, and no longer names the one before.
      await writes;
      if (turn !== opening || !sendable()) return;
      inFlight = true;
      try {
        const { revision } = await api.change(id, requestOf(batch, base));
        if (turn === opening) accept(revision);
      } catch (error) {
        if (turn === opening) fail(error);
        return;
      } finally {
        inFlight = false;
      }
      if (turn !== opening) return;
    }
    if (pending.length > 0) schedule(SEND_MS, sendNow);
  }
  async function sendNow(): Promise<void> {
    goal = added;
    if (running) {
      await running;
      // Tried just now: the next try is planned.
      if (status === 'offline') return;
    }
    if (sendable()) await run();
  }

  type Start = Pick<SyncState, 'status' | 'readOnly'> &
    Pick<Draft, 'base' | 'layout'> & {
      local: boolean;
      warnings?: SyncState['warnings'];
      pending?: readonly Change[];
      batch?: Batch | null;
    };
  function start(from: Start): void {
    ({ base, layout, status, readOnly, local, pending = [], batch = null } = from);
    left = batch !== null;
    prepare();
    warnings.clear();
    for (const warning of from.warnings ?? []) warnings.add(warning);
    [added, written, accepted, goal] = [pending.length, pending.length, 0, 0];
    savedAt = base.updatedAt;
    publish();
  }
  const openedFrom = ({ draft, definition }: Known, recovered: number): Opened => ({
    definition,
    layout: draft.layout ?? draft.base.layout,
    recovered,
    later: null,
  });

  async function attempt(takeOver: boolean, turn: number): Promise<Opened> {
    const check = () => {
      if (turn !== opening || closed) throw new Error('replaced or closed');
    };
    const { holder } = await api.lock(id, takeOver);
    // Perhaps granted after the closing gave it back.
    if (closed) void api.unlock(id).catch(() => {});
    check();
    // Neither the draft nor its batch is touched: both belong to a tab that may be alive.
    const watch = async (): Promise<Opened> => {
      const record = await api.read(id);
      check();
      start({ base: record, layout: record.layout, status: 'locked', readOnly: true, local: false });
      return { definition: record.definition, layout: record.layout, recovered: 0, later: null };
    };
    if (holder === 'other-tab') return watch();

    let claimed = true;
    const found = await drafts.claim(id, username, tab).catch(() => {
      claimed = false;
      return drafts.read(id, username).catch(() => undefined);
    });
    check();
    const understood = understand(found);
    const known = typeof understood === 'string' ? null : understood;
    const unreadable = understood === 'unreadable';
    const warned: SyncState['warnings'] = [
      ...(claimed ? [] : (['storage'] as const)),
      ...(unreadable ? (['draft'] as const) : []),
    ];
    const local = claimed && !unreadable;
    const recovered = known?.draft.pending.length ?? 0;
    let rest: readonly Change[] = known?.draft.pending ?? [];
    const hold = (kept: Known, status: 'conflict' | 'rejected'): Opened => {
      const { base, layout } = kept.draft;
      start({ base, layout, pending: rest, status, readOnly: false, local, warnings: warned });
      return openedFrom(kept, recovered);
    };

    if (known?.draft.batch) {
      const { draft } = known;
      const { batch } = known.draft;
      start({ ...draft, status: 'saving', readOnly: true, local: false, warnings: warned });
      try {
        // Before revisions are compared: this batch may be what made the difference.
        const { revision } = await api.change(id, requestOf(batch, draft.base));
        check();
        draft.base = storedAs(draft.base, rest.slice(0, batch.count), revision);
        rest = rest.slice(batch.count);
      } catch (error) {
        check();
        const code = codeOf(error);
        if (code === 'locked') return watch();
        if (code === 'conflict') return hold(known, 'conflict');
        if (FINAL.has(code)) return hold(known, 'rejected');
        throw error;
      }
    }

    const record = await api.read(id);
    check();
    let { definition } = record;
    if (known && rest.length > 0) {
      if (record.revision !== known.draft.base.revision) return hold(known, 'conflict');
      try {
        definition = applyPatches(definition, patchesOf(rest));
      } catch (error) {
        if (error instanceof DefinitionError) return hold(known, 'conflict');
        throw error;
      }
    }
    delay = RETRY_MS;
    const lines = known?.draft.layout ?? record.layout;
    start({
      base: record,
      layout: lines,
      pending: rest,
      status: rest.length > 0 ? 'saving' : 'saved',
      readOnly: false,
      local,
      warnings: warned,
    });
    await persist();
    if (rest.length > 0) void sendNow();
    return { definition, layout: lines, recovered, later: null };
  }

  /** The opening failed: what this device holds, read only, and tries again unless the refusal is final. */
  async function fallBack(error: unknown, takeOver: boolean, turn: number): Promise<Opened> {
    const known = understand(await drafts.read(id, username).catch(() => undefined));
    if (turn !== opening || closed || typeof known === 'string') throw error;
    const final = FINAL.has(codeOf(error));
    // Deleted: no tab holds a lock any more, and `discard` needs the draft.
    const local =
      final &&
      (await drafts.claim(id, username, tab).then(
        () => true,
        () => false,
      ));
    const { base, layout, pending } = known.draft;
    start({ base, layout, pending, status: final ? 'rejected' : 'offline', readOnly: true, local });
    const opened = openedFrom(known, pending.length);
    if (final) return opened;
    const later = new Promise<Opened>((resolve) => {
      let trying: Promise<void> | null = null;
      const again = () => {
        stopTimer();
        trying ??= attempt(takeOver, turn)
          .catch((error) => {
            if (!FINAL.has(codeOf(error))) throw error;
            return fallBack(error, takeOver, turn);
          })
          .then(
            (answer) => {
              retryOpening = null;
              resolve(answer);
            },
            () => {
              if (turn !== opening || closed) return;
              status = 'offline';
              publish();
              retry(again);
            },
          )
          .finally(() => {
            trying = null;
          });
        return trying;
      };
      retryOpening = again;
      retry(again);
    });
    return { ...opened, later };
  }

  return {
    async open({ takeOver = false } = {}) {
      const turn = ++opening;
      stopTimer();
      retryOpening = null;
      readOnly = true;
      delay = RETRY_MS;
      publish();
      try {
        return await attempt(takeOver, turn);
      } catch (error) {
        return fallBack(error, takeOver, turn);
      }
    },
    async add(change) {
      added++;
      if (readOnly) return publish();
      pending = [...pending, change];
      prepare();
      if (status === 'saved') status = 'saving';
      const write = persist();
      if (sendable() && !running) schedule(SEND_MS, sendNow);
      publish();
      await write;
      // Written nowhere: sent at once. Offline, the next try is already planned.
      if (unwritten() > 0 && status === 'saving') void sendNow();
    },
    async flush() {
      if (retryOpening) return retryOpening();
      await sendNow();
      await writes;
    },
    async discard() {
      if (warnings.delete('draft')) local = true;
      else {
        [pending, batch, left] = [[], null, false];
        [added, written, accepted, goal] = [0, 0, 0, 0];
      }
      await persist();
      publish();
    },
    async close() {
      if (closed) return;
      const last = sendable() && !inFlight && base && batch ? { base, batch } : null;
      closed = true;
      stopTimer();
      const calls: Promise<void>[] = [];
      if (last) {
        left = true;
        const turn = opening;
        layout = deps.layout() ?? layout;
        const request = requestOf(last.batch, last.base);
        if (bytesOf(request) <= MAX_KEEPALIVE_BYTES)
          calls.push(
            api.change(id, request, { keepalive: true }).then(
              ({ revision }) => {
                if (turn === opening) accept(revision);
              },
              // The draft still holds it.
              () => {},
            ),
          );
      }
      calls.push(api.unlock(id).catch(() => {}));
      await Promise.all(calls);
      await writes;
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
