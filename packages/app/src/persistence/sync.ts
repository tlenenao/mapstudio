import {
  applyPatches,
  type Change,
  type ChangeRequest,
  type Definition,
  DefinitionError,
  type DefinitionRecord,
  type FrozenLayout,
  frozenLayoutSchema,
  type JsonPatch,
  MAX_PATCHES,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import { type ApiClient, codeOf, type FailureCode } from './api.ts';
import type { Draft, DraftStore, Waiting } from './draft.ts';

export type SyncState = {
  /**
   * `saving`: changes wait for the next send. `offline`: the last call failed, and will be tried again.
   * `outdated`: the service holds a definition of a newer application. The page must be reloaded.
   */
  status: 'saved' | 'saving' | 'offline' | 'conflict' | 'locked' | 'rejected' | 'outdated';
  /** Why the last call failed, until one succeeds. */
  failure: FailureCode | null;
  /** When the service last stored something. */
  savedAt: string | null;
  /** The last one that the service stored, on which the `pending` changes rest. 0 until the opening. */
  revision: number;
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
/** Of an `open()` that another one, or `close()`, made useless: nothing to say to the person. */
export class OpeningReplaced extends Error {
  override name = 'OpeningReplaced';
}
export type Sync = {
  /**
   * Again after `locked`, `conflict` or `rejected`: this tab then forgets its `unwritten` changes.
   * Read only until it settles: no change is ever taken on the definition shown before.
   * Rejects when neither the service nor this device has anything to show: still read only, until the next.
   * The status then means nothing: it may say `saved`.
   */
  open(options?: { takeOver?: boolean }): Promise<Opened>;
  /** Settles once the change is written here, or known not to be. */
  add(change: Change): Promise<void>;
  /** Sends everything now. Never rejects: the state says what became of it. */
  flush(): Promise<void>;
  /**
   * After `conflict` or `rejected`, and an explicit choice: gives up every change that the service does not
   * have, here and in the storage. Read only until the next `open()`. Without effect in any other state.
   */
  discard(): Promise<void>;
  /** After the warning `draft`: gives up the unreadable draft, and nothing else. Changes are written again. */
  dropUnreadable(): Promise<void>;
  /**
   * On `pagehide`: both calls leave without waiting for anything. Settles once nothing more will be written
   * here, a send already on its way included.
   */
  close(): Promise<void>;
  getState(): SyncState;
  subscribe(listener: () => void): () => void;
};

const SEND_MS = 30_000;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;
// Below what the service takes: 2 MB, and the values of `api/envelope.ts` in core.
const MAX_BYTES = 1_500_000;
const MAX_VALUES = 117_000;
const MAX_KEEPALIVE_BYTES = 64 * 1024;
const MAX_LABEL = 240;
// Of a request without its patches and its layout: six properties, a label, two identifiers.
const ENVELOPE = { bytes: 2000, values: 6 };

type Size = { patches: number; bytes: number; values: number };
type Batch = NonNullable<Draft['batch']>;
/**
 * Of the draft in the storage. `claimed`: this tab writes it. `refused`: the storage did not let it be
 * claimed. `kept`: it must stay as it is.
 */
type Hold = 'claimed' | 'refused' | 'kept';
/** `found`: the draft as it was written, perhaps in the form of an older application. */
type Known = { draft: Draft; definition: Definition; found: Draft };

// Refused again, however often the same request is sent.
const FINAL = new Set<FailureCode>([
  ...(['invalid', 'too-large', 'not-found', 'too-recent', 'unreadable', 'style-refused'] as const),
]);
// A draft of the storage may lack an author: it is then that of the person.
const isProposed = ({ author }: Waiting) => author?.kind === 'assistant';
const patchesOf = (changes: readonly Waiting[]) => changes.flatMap(({ patches }) => patches);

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
function fits(changes: readonly Waiting[], layout?: FrozenLayout | null, most = MAX_BYTES): boolean {
  const parts = changes.map(({ patches }) => sizeOf(patches));
  if (layout) parts.push(sizeOf(layout, true));
  let [patches, bytes, values] = [0, ENVELOPE.bytes, ENVELOPE.values];
  for (const part of parts) {
    if (!part) return false;
    patches += part.patches;
    bytes += part.bytes;
    values += part.values;
  }
  return patches <= MAX_PATCHES && bytes <= most && values <= MAX_VALUES;
}

const isOld = ({ base }: Draft) => base.definition.schemaVersion < SCHEMA_VERSION;
/**
 * The draft of an older application: its changes name places of the old form. They are made there, then become one
 * change of the new form, whole. The first `count` arrived, and made `revision`.
 */
function upgrade(found: Draft, count = 0, revision = found.base.revision): Known {
  const { pending, ...rest } = found;
  const old = found.base.definition;
  const base = {
    ...found.base,
    revision,
    definition: applyPatches(old, patchesOf(pending.slice(0, count))),
  };
  const definition = applyPatches(old, patchesOf(pending));
  const patches = (Object.keys(definition) as (keyof Definition)[])
    .filter((key) => JSON.stringify(definition[key]) !== JSON.stringify(base.definition[key]))
    .map((key) => ({ op: 'replace', path: `/${key}`, value: definition[key] }) as JsonPatch);
  const last = pending.at(-1);
  // Its identifier too: `persist` recognises by it the draft that this one replaces.
  // Of the assistant only when all of them are: the person made at least a part of a mixed change.
  const { author } = pending.slice(count).find((change) => !isProposed(change)) ?? last ?? {};
  const waiting = last && patches.length > 0 ? [{ ...last, author: author ?? last.author, patches }] : [];
  return { draft: { ...rest, base, pending: waiting, batch: null }, definition, found };
}
/** What the storage holds, when it is a draft that still gives a definition. */
function understand(found: unknown): Known | 'none' | 'unreadable' {
  const stored = found as Draft | undefined;
  if (stored?.base === undefined) return 'none';
  try {
    const draft = { ...stored, layout: stored.layout && sizeOf(stored.layout, true) ? stored.layout : null };
    if (isOld(draft)) return upgrade(draft);
    return { draft, definition: applyPatches(draft.base.definition, patchesOf(draft.pending)), found: draft };
  } catch {
    return 'unreadable';
  }
}
const storedAs = (base: DefinitionRecord, changes: readonly Waiting[], revision: number) => ({
  ...base,
  revision,
  // Not `replay`: 500 patches on a large definition would hold the page for 200 ms.
  definition: applyPatches(base.definition, patchesOf(changes)),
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
    /** Of a tab of this browser: that its page no longer exists. */
    isGone: (tab: string) => Promise<boolean>;
    /** The frozen lines of the last composed document: the same object until the next one. */
    layout: () => FrozenLayout | null;
  },
): Sync {
  const { api, drafts, now, newId, username, tab, isGone } = deps;
  const listeners = new Set<() => void>();

  let base: DefinitionRecord | null = null;
  let layout: FrozenLayout | null = null;
  // What `deps.layout` gave at the opening: the lines of the document shown before.
  let past: FrozenLayout | null = null;
  let pending: readonly Waiting[] = [];
  // The next send, or the current one. Written with each change, so that a send that cannot wait for
  // IndexedDB, at the closing, is known at the next opening.
  let batch: Batch | null = null;
  // The batch may have left: it stays as it is until its answer.
  let left = false;
  let inFlight = false;

  let status: SyncState['status'] = 'saved';
  let failure: FailureCode | null = null;
  let savedAt: string | null = null;
  let readOnly = true;
  const warnings = new Set<SyncState['warnings'][number]>();
  let hold: Hold = 'kept';
  // What the storage held, when it is `refused`.
  let seen: Partial<Draft> | undefined;
  // Changes since the opening. They are written, and stored by the service, in the order of their arrival.
  let added = 0;
  let written = 0;
  let accepted = 0;
  // Those to send now.
  let goal = 0;
  // Changes came faster than the local writes since the last send.
  let rushed = false;

  // An `open()` replaces the one before, whose late answers no longer count.
  let opening = 0;
  let opened = false;
  let closed = false;
  let writes: Promise<void> = Promise.resolve();
  // The local writes that have not ended.
  let writing = 0;
  let running: Promise<void> | null = null;
  let retryOpening: (() => Promise<void>) | null = null;
  let delay = RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const unwritten = () => added - Math.max(written, accepted);
  const stateOf = (): SyncState => ({
    status,
    failure,
    savedAt,
    revision: base?.revision ?? 0,
    pending: added - accepted,
    unwritten: unwritten(),
    readOnly,
    warnings: [...warnings],
  });
  let state = stateOf();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const publish = () => {
    state = stateOf();
    notify();
  };
  const composed = () => {
    const lines = deps.layout();
    return lines && lines !== past ? lines : layout;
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

  /** That the draft found is still this one, and not that of another tab. */
  function isOwn(): (found: unknown) => boolean {
    const known = hold === 'refused' ? seen : undefined;
    return (found) => {
      const draft = found as Partial<Draft> | undefined;
      if (!draft) return false;
      if (draft.tab === tab) return true;
      return known !== undefined && draft.tab === known.tab && draft.savedAt === known.savedAt;
    };
  }
  const draftOf = (base: DefinitionRecord): Draft => ({
    ...{ base, username, tab, pending: [...pending], batch, layout, savedAt: now() },
  });
  /** Writes the whole draft: IndexedDB keeps the order of the calls, and the next one makes up for a failure. */
  function persist(): Promise<void> {
    if (!base || hold === 'kept') return Promise.resolve();
    const [turn, upTo] = [opening, added];
    layout = composed();
    const write = hold === 'claimed' ? drafts.write(draftOf(base)) : Promise.reject(new Error('not claimed'));
    writing++;
    const ended = write.finally(() => {
      writing--;
    });
    writes = ended.then(
      (mine) => {
        if (turn !== opening) return;
        if (mine) {
          written = Math.max(written, upTo);
          warnings.delete('storage');
        } else lose();
        publish();
      },
      async () => {
        if (turn !== opening) return;
        warnings.add('storage');
        publish();
        if (pending.length > 0) return;
        // The service has everything: what the storage still holds would only make a needless conflict.
        const own = isOwn();
        const waits = (id: string) => pending.some((change) => change.id === id);
        await drafts
          .erase(
            id,
            username,
            tab,
            (found) => own(found) && !(found as Draft).pending?.some(({ id }) => waits(id)),
          )
          .catch(() => {});
      },
    );
    return writes;
  }

  /** As many changes of one author as one request takes. A change too large alone leaves alone: never cut. */
  function prepare(): void {
    if (left) return;
    let count = Math.min(1, pending.length);
    const isSame = (change: Waiting) => isProposed(change) === isProposed(pending[0] as Waiting);
    while (count < pending.length && isSame(pending[count] as Waiting) && fits(pending.slice(0, count + 1)))
      count++;
    // One identifier for one content, always: the service answers a known one without looking at the changes.
    if (count !== (batch?.count ?? 0)) batch = count === 0 ? null : { changeId: newId(), count };
  }
  /** Fixes the next batch. If the layout does not fit beside all the changes, only the last ones wait for it. */
  function freeze(): void {
    if (!batch || left) return;
    left = true;
    layout = composed();
    if (!layout || batch.count < pending.length || fits(pending, layout)) return;
    let first = 1;
    while (first < pending.length && !fits(pending.slice(first), layout)) first++;
    if (first < pending.length) batch = { changeId: newId(), count: first };
  }
  function requestOf({ changeId, count }: Batch, { revision, definition }: DefinitionRecord): ChangeRequest {
    const changes = pending.slice(0, count);
    const last = count === pending.length && layout !== null;
    const sent = last && layout && fits(changes, layout) ? layout : null;
    if (sent) warnings.delete('layout');
    else if (last) warnings.add('layout');
    return {
      changeId,
      baseRevision: revision,
      schemaVersion: definition.schemaVersion,
      // `toWellFormed`: the cut may fall inside a character, and the service would refuse the half.
      label: (changes.at(-1) as Waiting).label.slice(0, MAX_LABEL).toWellFormed(),
      assistant: isProposed(changes[0] as Waiting),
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
    failure = null;
    savedAt = now();
    if (status !== 'locked') status = pending.length > 0 ? 'saving' : 'saved';
    void persist();
    publish();
  }
  function fail(error: unknown): void {
    // Lost during the send: a failure of the network no longer matters.
    if (status === 'locked') return;
    const code = codeOf(error);
    failure = code;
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
    if (running) return running;
    const turn = opening;
    const mine = sendAll().finally(() => {
      if (turn !== opening) return;
      running = null;
      // Here and nowhere before: `add` plans nothing while a send runs.
      if (pending.length > 0 && sendable()) schedule(SEND_MS, sendNow);
    });
    running = mine;
    return mine;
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
        if (turn === opening) inFlight = false;
      }
      if (turn !== opening) return;
    }
  }
  async function sendNow(): Promise<void> {
    goal = added;
    rushed = false;
    if (running) {
      await running;
      // Tried just now: the next try is planned.
      if (status === 'offline') return;
    }
    if (sendable()) await run();
  }

  /** The unreadable draft no longer has to stay as it is. */
  function release(): void {
    if (warnings.delete('draft')) hold = warnings.has('storage') ? 'refused' : 'claimed';
  }

  type Start = Pick<SyncState, 'status' | 'readOnly'> &
    Pick<Draft, 'base' | 'layout'> & {
      hold: Hold;
      failure?: FailureCode;
      seen?: Partial<Draft> | undefined;
      warnings?: SyncState['warnings'];
      pending?: readonly Waiting[];
      batch?: Batch | null;
    };
  type Outcome = { opened: Opened; from: Start };
  function start(from: Start): void {
    ({ base, layout, status, readOnly, hold, seen, pending = [], batch = null } = from);
    left = batch !== null;
    failure = from.failure ?? null;
    prepare();
    warnings.clear();
    for (const warning of from.warnings ?? []) warnings.add(warning);
    [added, written, accepted, goal] = [pending.length, pending.length, 0, 0];
    savedAt = base.updatedAt;
    state = stateOf();
  }
  /** The definition and the right to change it, together: no event of the page comes in between. */
  function deliver({ opened: answer, from }: Outcome, resolve: (opened: Opened) => void): void {
    past = deps.layout();
    if (from.status !== 'offline') delay = RETRY_MS;
    start(from);
    opened = true;
    resolve(answer);
    // After those who wait for the definition.
    queueMicrotask(notify);
    if (readOnly || status === 'conflict' || status === 'rejected') return;
    void persist();
    if (pending.length > 0) void sendNow();
  }
  const openedFrom = ({ draft, definition }: Known, recovered: number): Opened => ({
    definition,
    layout: draft.layout ?? draft.base.layout,
    recovered,
    later: null,
  });

  /**
   * The last page here wrote its tab in the draft, and may hold the lock although it is gone: after a reload, its
   * last requests can arrive after the first ones of this page, or never. True once its lock is given back.
   */
  async function releaseGone(): Promise<boolean> {
    try {
      const last = ((await drafts.read(id, username)) as Partial<Draft> | undefined)?.tab;
      if (!last || last === tab || !(await isGone(last))) return false;
      await api.unlock(id, last);
      return true;
    } catch {
      return false;
    }
  }
  const replaced = (turn: number) => turn !== opening || closed;
  async function reach(takeOver: boolean, turn: number): Promise<Outcome> {
    const check = () => {
      if (replaced(turn)) throw new OpeningReplaced();
    };
    let { holder } = await api.lock(id, takeOver);
    if (holder === 'other-tab' && !replaced(turn) && (await releaseGone()))
      ({ holder } = await api.lock(id, takeOver));
    // Perhaps granted after the closing gave it back.
    if (closed) void api.unlock(id).catch(() => {});
    check();
    // Neither the draft nor its batch is touched: both belong to a tab that may be alive.
    const watch = async (): Promise<Outcome> => {
      const base = await api.read(id);
      const { definition, layout } = base;
      return {
        opened: { definition, layout, recovered: 0, later: null },
        from: { base, layout, status: 'locked', readOnly: true, hold: 'kept' },
      };
    };
    if (holder === 'other-tab') return watch();

    // What this tab wrote or erased before comes first.
    await writes;
    let claimed = true;
    const found = await drafts.claim(id, username, tab).catch(() => {
      claimed = false;
      return drafts.read(id, username).catch(() => undefined);
    });
    check();
    const understood = understand(found);
    let known = typeof understood === 'string' ? null : understood;
    const unreadable = understood === 'unreadable';
    const mine = {
      hold: unreadable ? 'kept' : claimed ? 'claimed' : 'refused',
      seen: found as Partial<Draft> | undefined,
      warnings: [...(claimed ? [] : (['storage'] as const)), ...(unreadable ? (['draft'] as const) : [])],
    } satisfies Partial<Start>;
    const recovered = known?.found.pending.length ?? 0;
    // Those that the service is not known to have. Of an older form, they may be one in `rest`, or undo each other.
    let waiting = recovered;
    let rest: readonly Waiting[] = known?.draft.pending ?? [];
    const stop = (kept: Known, status: 'conflict' | 'rejected', failure: FailureCode): Outcome => {
      const { base, layout } = kept.draft;
      return {
        opened: openedFrom(kept, recovered),
        from: { base, layout, pending: rest, status, failure, readOnly: false, ...mine },
      };
    };

    const sent = known?.found.batch;
    if (known && sent) {
      // As it was sent, form included: the service knows an identifier again before it looks at anything else.
      const { draft, found } = known;
      start({ ...found, ...mine, status: 'saving', readOnly: true, hold: 'kept' });
      notify();
      try {
        // Before revisions are compared: this batch may be what made the difference.
        const { revision } = await api.change(id, requestOf(sent, found.base));
        check();
        waiting -= sent.count;
        if (isOld(found)) {
          known = upgrade(found, sent.count, revision);
          rest = known.draft.pending;
        } else {
          draft.base = storedAs(draft.base, rest.slice(0, sent.count), revision);
          rest = rest.slice(sent.count);
        }
      } catch (error) {
        check();
        const code = codeOf(error);
        if (code === 'locked') return watch();
        // Of an older form, it never arrived: the revisions say whether its changes can still be sent.
        if (code === 'conflict' && !isOld(found)) return stop(known, 'conflict', code);
        if (FINAL.has(code)) return stop(known, 'rejected', code);
        if (code !== 'conflict') throw error;
      }
    }

    const base = await api.read(id);
    let { definition, layout } = base;
    if (known) {
      const same = base.revision === known.draft.base.revision;
      // Otherwise the lines of the draft are those of an older document.
      if (same) layout = known.draft.layout ?? layout;
      if (waiting > 0) {
        if (!same) return stop(known, 'conflict', 'conflict');
        try {
          definition = applyPatches(definition, patchesOf(rest));
        } catch (error) {
          if (error instanceof DefinitionError) return stop(known, 'conflict', 'conflict');
          throw error;
        }
      }
    }
    const status = rest.length > 0 ? 'saving' : 'saved';
    return {
      opened: { definition, layout, recovered, later: null },
      from: { base, layout, pending: rest, status, readOnly: false, ...mine },
    };
  }
  async function attempt(takeOver: boolean, turn: number): Promise<Outcome> {
    const outcome = await reach(takeOver, turn);
    if (replaced(turn)) throw new OpeningReplaced();
    // The service answers: the other infographics need no copy here.
    void drafts.strip(username, id).catch(() => {});
    return outcome;
  }

  /** The opening failed: what this device holds, read only, and tries again unless the refusal is final. */
  async function fallBack(error: unknown, takeOver: boolean, turn: number, shown?: Known): Promise<Outcome> {
    const found = await drafts.read(id, username).catch(() => undefined);
    if (replaced(turn)) throw new OpeningReplaced();
    const understood = understand(found);
    const known = typeof understood === 'string' ? shown : understood;
    if (!known) throw error;
    const code = codeOf(error);
    const from = { ...known.draft, failure: code, batch: null, readOnly: true, hold: 'kept' } as const;
    const opened = openedFrom(known, known.found.pending.length);
    if (code === 'too-recent') return { opened, from: { ...from, status: 'outdated' } };
    if (FINAL.has(code)) {
      // Deleted: no tab holds a lock any more, and `discard` needs the draft.
      const hold = await drafts.claim(id, username, tab).then(
        () => 'claimed' as const,
        () => 'refused' as const,
      );
      return { opened, from: { ...from, status: 'rejected', hold, seen: known.draft } };
    }
    const later = new Promise<Opened>((resolve) => {
      let trying: Promise<void> | null = null;
      const again = () => {
        stopTimer();
        trying ??= attempt(takeOver, turn)
          .catch((error) => {
            if (!FINAL.has(codeOf(error))) throw error;
            return fallBack(error, takeOver, turn, known);
          })
          .then(async (outcome) => {
            if (outcome.from.status !== 'locked') return outcome;
            // Shown until now, and no longer: what waits here is said, not only that another tab has the lock.
            const kept = understand(await drafts.read(id, username).catch(() => undefined));
            const pending = typeof kept === 'string' ? [] : kept.found.pending;
            return { ...outcome, from: { ...outcome.from, pending } };
          })
          .then(
            (outcome) => {
              if (replaced(turn)) return;
              retryOpening = null;
              deliver(outcome, resolve);
            },
            (error) => {
              if (replaced(turn)) return;
              failure = codeOf(error);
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
    return { opened: { ...opened, later }, from: { ...from, status: 'offline' } };
  }

  return {
    open({ takeOver = false } = {}) {
      const turn = ++opening;
      stopTimer();
      retryOpening = null;
      // The answers of the opening before no longer count: nothing waits for them.
      [running, inFlight, opened, readOnly, delay] = [null, false, false, true, RETRY_MS];
      publish();
      return new Promise((resolve, reject) => {
        attempt(takeOver, turn)
          .catch((error) => fallBack(error, takeOver, turn))
          .then((outcome) => {
            if (replaced(turn)) throw new OpeningReplaced();
            deliver(outcome, resolve);
          })
          .catch(reject);
      });
    },
    async add(change) {
      added++;
      if (readOnly) return publish();
      const { inverse: _, ...waiting } = change;
      pending = [...pending, waiting];
      // Only a change of the map can make it accepted: this one may be it. Nothing of the refused batch was stored.
      const isRetried = status === 'rejected' && failure === 'style-refused';
      if (isRetried) [left, failure] = [false, null];
      prepare();
      if (status === 'saved' || isRetried) status = 'saving';
      const write = persist();
      if (sendable() && !running) schedule(SEND_MS, sendNow);
      publish();
      await write;
      if (unwritten() > 0) rushed = true;
      // Offline, the next try is already planned.
      if (!rushed || status !== 'saving') return;
      // Written nowhere, and not only for the moment that the next local write takes: sent at once.
      const isAtRisk = unwritten() > 0 && (warnings.has('storage') || warnings.has('draft'));
      // Nor may they become more than the closing can send. Half of it: the next lines may be longer.
      if (isAtRisk || !fits(pending, composed(), MAX_KEEPALIVE_BYTES / 2)) void sendNow();
    },
    async flush() {
      if (retryOpening) return retryOpening();
      await sendNow();
      await writes;
    },
    async discard() {
      if (!opened || (status !== 'conflict' && status !== 'rejected')) return;
      release();
      const own = isOwn();
      // No answer and no write from before counts any more.
      opening++;
      stopTimer();
      [pending, batch, left, opened, readOnly, status] = [[], null, false, false, true, 'saved'];
      [added, written, accepted, goal] = [0, 0, 0, 0];
      publish();
      writes = drafts.erase(id, username, tab, own).catch(() => {});
      await writes;
    },
    async dropUnreadable() {
      if (!opened || !warnings.has('draft')) return;
      release();
      const turn = opening;
      if (hold === 'refused') await drafts.erase(id, username, tab, isOwn()).catch(() => {});
      if (turn === opening) await persist();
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
        layout = composed();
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
      // The page may be gone before IndexedDB ends: the next one would not know what has just left.
      if (base && hold === 'claimed' && !readOnly && (writing > 0 || warnings.has('storage')))
        drafts.leave(draftOf(base));
      calls.push(api.unlock(id).catch(() => {}));
      // Its answer writes the draft again: whoever empties the drafts next must come after.
      if (running) calls.push(running);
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
