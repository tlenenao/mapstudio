import {
  type Block,
  type Change,
  commit,
  createHistory,
  type History,
  type JsonPatch,
  newDefinition,
  replay,
} from '@mapstudio/core';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createDrafts, type Draft, type DraftStore } from './draft.ts';
import type { Opened } from './sync.ts';
import { createFakeService, type Fate } from './testing/service.ts';
import { ID, openTab, settle, type Tab } from './testing/tab.ts';

// More seeds, or one of them: SYNC_SEEDS=5000, SYNC_SEED=1234.
const SEEDS = process.env.SYNC_SEED
  ? [Number(process.env.SYNC_SEED)]
  : Array.from({ length: Number(process.env.SYNC_SEEDS ?? 400) }, (_, index) => index + 1);
const STEPS = 40;

function randomOf(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    chance: (share: number) => next() < share,
    below: (count: number) => Math.floor(next() * count),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

const markOf = (patches: readonly JsonPatch[]) => {
  const patch = patches.findLast(({ path }) => path === '/title/text');
  return patch && 'value' in patch ? String(patch.value) : '';
};
const blockOf = (id: string): Block => ({
  id,
  type: 'pictogram',
  mode: 'auto',
  alt: null,
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  icon: 'sun@1',
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.UTC(2026, 0, 1) });
});
afterEach(() => {
  vi.useRealTimers();
});

type Editor = { tab: Tab; history: History | null; adds: Change[] };
const seen = { stored: 0, taken: 0, conflicts: 0, announced: 0, recovered: 0, repeated: 0 };

async function play(seed: number): Promise<void> {
  const random = randomOf(seed);
  // Half of the runs have no cause of a real conflict: none may then be shown.
  const calm = seed % 2 === 0;
  globalThis.indexedDB = new IDBFactory();
  const service = createFakeService();
  const initial = newDefinition('page-1');
  service.seed(ID, initial);
  const store = createDrafts(createStore('test', 'drafts'));
  const readDraft = () => store.read(ID, 'demo') as Promise<Draft | undefined>;

  let trouble = 0;
  let slow = true;
  let full = false;
  let owner: string | null = null;
  let editors: Editor[] = [];
  let count = 0;
  const changes = new Map<string, Change>();
  // Said to be written nowhere, or given up by an explicit choice.
  const excused = new Set<string>();
  const inConflict = new Set<Tab>();

  service.fate = () => {
    const fate: Fate = random.chance(trouble)
      ? random.pick(['unreachable', 'lost', 'lost', 429, 503] as const)
      : 'served';
    const wait = slow ? random.pick([0, 0, 20, 3000]) : 0;
    return wait === 0 ? fate : new Promise((resolve) => setTimeout(() => resolve(fate), wait));
  };
  const drafts: DraftStore = {
    read: store.read,
    async claim(id, username, tab) {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      const found = await store.claim(id, username, tab);
      owner = tab;
      return found;
    },
    async write(draft) {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      return store.write(draft);
    },
  };

  /** What the page would announce if it went away now. */
  function excuse({ tab, adds }: Editor): void {
    const { unwritten } = tab.sync.getState();
    seen.announced += unwritten;
    if (unwritten > 0) for (const { patches } of adds.slice(-unwritten)) excused.add(markOf(patches));
  }
  function show(editor: Editor, opened: Opened): void {
    editor.history = createHistory(opened.definition);
    seen.recovered += opened.recovered;
    void opened.later?.then((later) => show(editor, later));
  }
  function open(editor: Editor, takeOver: boolean): void {
    excuse(editor);
    editor.adds = [];
    editor.history = null;
    if (takeOver) seen.taken++;
    editor.tab.sync.open({ takeOver }).then(
      (opened) => show(editor, opened),
      () => {},
    );
  }
  function edit(editor: Editor): void {
    if (!editor.history) return;
    // Shown read only from the start: the editor takes no change. A tab that has just lost its lock may still.
    const { readOnly, status } = editor.tab.sync.getState();
    if (readOnly && status !== 'locked') return;
    const mark = `m${++count}`;
    const info = { id: crypto.randomUUID(), at: new Date().toISOString(), label: mark } as const;
    const { history, emitted } = commit(
      editor.history,
      { ...info, author: { kind: 'person', name: 'demo' } },
      (draft) => {
        draft.title.text = mark;
        const blocks = draft.pages[0]?.blocks ?? [];
        if (blocks.length > 0 && random.chance(0.4)) blocks.splice(random.below(blocks.length), 1);
        else blocks.splice(random.below(blocks.length + 1), 0, blockOf(mark));
      },
    );
    if (!emitted) throw new Error('no change');
    editor.history = history;
    editor.adds.push(emitted);
    changes.set(mark, emitted);
    void editor.tab.sync.add(emitted);
  }
  function leave(editor: Editor): void {
    excuse(editor);
    editor.tab.kill();
    editors = editors.filter((other) => other !== editor);
  }
  const accepted = () => service.log.map(({ patches }) => patches);
  /** Never lost, never twice, whatever is on its way. */
  async function check(when: string): Promise<void> {
    const here = `seed ${seed}, ${when}`;
    const draft = await readDraft();
    // Changes grouped in one request are found one by one: each writes its own mark.
    const marks = accepted().flatMap((patches) =>
      patches.filter(({ path }) => path === '/title/text').map((patch) => markOf([patch])),
    );
    expect(new Set(marks).size, `${here}: stored twice`).toBe(marks.length);
    const safe = new Set([
      ...marks,
      ...(draft?.pending ?? []).map(({ patches }) => markOf(patches)),
      ...excused,
    ]);
    for (const { tab, adds } of editors) {
      const { unwritten, status } = tab.sync.getState();
      if (status === 'conflict') inConflict.add(tab);
      if (unwritten > 0) for (const { patches } of adds.slice(-unwritten)) safe.add(markOf(patches));
    }
    expect(
      [...changes.keys()].filter((mark) => !safe.has(mark)),
      `${here}: lost`,
    ).toEqual([]);
    const replayed = marks.reduce((definition, mark) => {
      const change = changes.get(mark);
      return replay(
        definition,
        change ? change.patches : [{ op: 'replace', path: '/title/text', value: mark }],
      );
    }, initial);
    expect(service.find(ID).definition, `${here}: not the replay`).toEqual(replayed);
  }

  const actions: [number, () => unknown][] = [
    [12, () => editors.length > 0 && edit(random.pick(editors))],
    [
      3,
      () => {
        if (editors.length >= 3) return;
        const editor: Editor = { tab: openTab(service, { drafts }), history: null, adds: [] };
        editors.push(editor);
        open(editor, random.chance(0.5));
      },
    ],
    [8, () => vi.advanceTimersByTimeAsync(random.pick([20, 1000, 5000, 31_000]))],
    [1, () => vi.advanceTimersByTimeAsync(16 * 60_000)],
    [3, () => editors.length > 0 && void random.pick(editors).tab.sync.flush()],
    // The page goes away while its last calls may be on their way.
    [
      2,
      async () => {
        if (editors.length === 0) return;
        const editor = random.pick(editors);
        excuse(editor);
        void editor.tab.sync.close();
        await settle(random.below(6));
        editor.tab.kill();
        editors = editors.filter((other) => other !== editor);
      },
    ],
    [2, () => editors.length > 0 && leave(random.pick(editors))],
    [2, () => (trouble = random.pick([0, 0.3, 1]))],
    [calm ? 0 : 1, () => (full = !full)],
    [
      calm ? 0 : 3,
      () => service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: `e${++count}` }]),
    ],
    // The buttons of the screens.
    [
      3,
      async () => {
        const editor = editors.find(({ tab }) => ['locked', 'conflict'].includes(tab.sync.getState().status));
        if (!editor) return;
        if (editor.tab.sync.getState().status === 'conflict') {
          expect(calm, `seed ${seed}: conflict without a cause`).toBe(false);
          await settle();
          for (const { patches } of (await readDraft())?.pending ?? []) excused.add(markOf(patches));
          excuse(editor);
          await editor.tab.sync.discard();
        }
        open(editor, true);
      },
    ],
  ];
  const wheel = actions.flatMap(([weight, action]) => Array.from({ length: weight }, () => action));
  for (let step = 0; step < STEPS; step++) {
    await random.pick(wheel)();
    await settle(random.pick([0, 1, 2, 5, 40]));
    await check(`step ${step}`);
  }

  // Everything works again, the tabs are gone, and one more opens.
  [trouble, full, slow] = [0, false, false];
  await vi.advanceTimersByTimeAsync(5000);
  await settle();
  // Written only by the last tab that claimed it.
  if (owner) expect((await readDraft())?.tab, `seed ${seed}: not the owner`).toBe(owner);
  for (const editor of [...editors]) leave(editor);
  const last = openTab(service, { drafts: store });
  const { definition } = await last.sync.open({ takeOver: true });
  await last.sync.flush();
  await check('end');
  const { status } = last.sync.getState();
  if (calm) expect(status, `seed ${seed}`).toBe('saved');
  if (status === 'saved') expect(service.find(ID).definition, `seed ${seed}`).toEqual(definition);
  else expect(status, `seed ${seed}`).toBe('conflict');
  seen.stored += service.log.length;
  seen.conflicts += inConflict.size;
  const ids = service.calls
    .filter(({ name }) => name === 'PATCH')
    .map(({ body }) => (body as { changeId: string }).changeId);
  seen.repeated += ids.length - new Set(ids).size;
}

test(
  'tabs, crashes, lost answers and takeovers: nothing lost, nothing twice',
  async () => {
    for (const seed of SEEDS) await play(seed);
    // The runs did meet what they are for.
    if (SEEDS.length >= 400)
      for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(5);
    if (process.env.SYNC_SEEDS) console.log(seen);
  },
  process.env.SYNC_SEEDS ? 600_000 : 60_000,
);
