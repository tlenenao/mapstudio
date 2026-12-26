import { type Change, type FrozenLayout, newDefinition, newMapBlock } from '@mapstudio/core';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { beforeEach, expect, test, vi } from 'vitest';
import { createApiClient } from './api.ts';
import { createDrafts, type Draft, type DraftStore } from './draft.ts';
import { savings, signInAgain, signOut } from './leave.ts';
import { createFakeService, type FakeService, type Fate } from './testing/service.ts';
import { changeOf, ID, openTab, settle, titled } from './testing/tab.ts';
import { openSaving, type Saving } from './useSync.ts';

let service: FakeService;
beforeEach(() => {
  savings.clear();
  vi.stubGlobal('location', new URL('https://app.example/e/x'));
  vi.stubGlobal('history', {
    state: null,
    replaceState: (_state: unknown, _title: string, address: string) => {
      location.href = new URL(address, location.href).href;
    },
  });
  globalThis.indexedDB = new IDBFactory();
  service = createFakeService();
  service.seed(ID, newDefinition('page-1'));
});

const drafts = () => createDrafts(createStore('test', 'drafts'));
const stored = () => drafts().read(ID, 'demo') as Promise<Draft>;
const elsewhere = () => service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'ailleurs' }]);
const fresh = async () => ({ token: 'secret-token', username: 'demo', expiresAt: 0 });
function begin(store: DraftStore = drafts()): Saving {
  const tab = crypto.randomUUID();
  return openSaving(ID, {
    api: createApiClient({ auth: { freshToken: fresh, refresh: fresh }, fetch: service.fetch, tab }),
    drafts: store,
    now: () => new Date().toISOString(),
    newId: () => crypto.randomUUID(),
    username: 'demo',
    tab,
    isGone: async () => false,
  });
}
const full = async () => {
  throw new DOMException('full', 'QuotaExceededError');
};
/** As the editor does: the definition changes, then the change is handed over. */
async function write(saving: Saving, title: string): Promise<void> {
  const change: Change = titled(title);
  const shown = saving.getView().content?.definition ?? newDefinition('page-1');
  await saving.add(change, { ...shown, title: { ...shown.title, text: title } });
}
const titleOf = (id = ID) => service.find(id).definition.title.text;
const fail = (name: string, fate: Fate) => {
  service.fate = (call) => (call.name === name ? fate : 'served');
};
/** Opened with a change that never left this device, after another device changed the infographic. */
async function inConflict(): Promise<Saving> {
  const first = begin();
  await settle();
  fail('PATCH', 'unreachable');
  await write(first, 'mine');
  await first.close();
  service.fate = () => 'served';
  elsewhere();
  const saving = begin();
  await settle();
  expect(saving.getView()).toMatchObject({ content: { recovered: 0 }, state: { status: 'conflict' } });
  return saving;
}
const layoutOf = (count: number): FrozenLayout => ({
  version: 1,
  paragraphs: Array.from({ length: count }, (_, index) => ({ key: `k${index}`, height: 1, lines: [] })),
});

test('the definition and the right to change it come in one view', async () => {
  const saving = begin();
  const views = [saving.getView()];
  saving.subscribe(() => views.push(saving.getView()));
  expect(saving.getView()).toMatchObject({ phase: 'opening', content: null, state: { readOnly: true } });
  await settle();
  expect(saving.getView()).toMatchObject({ phase: 'open', state: { readOnly: false, status: 'saved' } });
  await openTab(service).sync.open({ takeOver: true });
  await write(saving, 'a');
  expect(saving.getView().state.status).toBe('locked');
  const before = saving.getView().content?.key;
  await saving.open({ takeOver: true });
  const { key } = saving.getView().content ?? {};
  expect(key).not.toBe(before);
  // Never editable on what was shown before.
  const editable = views.filter(({ state }) => !state.readOnly);
  expect(editable.every(({ content }) => content !== null)).toBe(true);
  const taken = views.findIndex(({ content }) => content?.key === key);
  const lost = views.findIndex(({ state }) => state.status === 'locked');
  expect(views.slice(lost, taken).every(({ state }) => state.readOnly)).toBe(true);
});
test('a silent service: the draft, then what the service holds, under a new key', async () => {
  const first = begin();
  await settle();
  fail('PATCH', 'unreachable');
  await write(first, 'a');
  await first.close();
  service.fate = () => 'unreachable';
  const saving = begin();
  await settle();
  const { content, state } = saving.getView();
  expect(state).toMatchObject({ status: 'offline', readOnly: true });
  // Shown, not taken back yet.
  expect(content).toMatchObject({ recovered: 0, definition: { title: { text: 'a' } } });
  service.fate = () => 'served';
  await saving.flush();
  await settle();
  expect(saving.getView()).toMatchObject({ content: { recovered: 1 }, state: { readOnly: false } });
  expect(saving.getView().content?.key).not.toBe(content?.key);
  expect(titleOf()).toBe('a');
});
test('the version saved cannot be opened after a conflict: said, and offered again', async () => {
  const saving = await inConflict();
  const views: string[] = [];
  saving.subscribe(() => {
    const { phase, state } = saving.getView();
    views.push(`${phase} ${state.status}`);
  });
  // Read, then out of reach.
  service.fate = ({ name }) => (name === 'GET' ? 'served' : 'unreachable');
  await saving.revert();
  expect(saving.getView()).toMatchObject({ phase: 'failed', failure: 'offline', state: { readOnly: true } });
  // `open saved` would show « Enregistré ».
  expect(views).not.toContain('open saved');
  service.fate = () => 'served';
  await saving.open();
  expect(saving.getView()).toMatchObject({
    phase: 'open',
    failure: null,
    content: { definition: { title: { text: 'ailleurs' } } },
  });
});
test('the version saved cannot be read: nothing is given up for it', async () => {
  const saving = await inConflict();
  service.fate = () => 'unreachable';
  await expect(saving.revert()).rejects.toMatchObject({ code: 'offline' });
  expect(saving.getView()).toMatchObject({ phase: 'open', state: { status: 'conflict', pending: 1 } });
  expect(await stored()).toMatchObject({ pending: [{}] });
});
test('the version saved is read only after the person has left: nothing is given up', async () => {
  const saving = await inConflict();
  const answer = Promise.withResolvers<Fate>();
  service.fate = ({ name }) => (name === 'GET' ? answer.promise : 'served');
  const reverting = saving.revert();
  await settle();
  await saving.close();
  answer.resolve('served');
  await reverting;
  await settle();
  expect(await stored()).toMatchObject({ pending: [{}] });
});
test('deleted elsewhere while a change waits: the only copy left is never given up', async () => {
  const saving = begin();
  await settle();
  await write(saving, 'mine');
  service.definitions.clear();
  await saving.flush();
  expect(saving.getView().state).toMatchObject({ status: 'rejected', failure: 'not-found' });
  await expect(saving.revert()).rejects.toMatchObject({ code: 'not-found' });
  expect(await stored()).toMatchObject({ pending: [{}] });
  expect(titleOf(await saving.copy())).toBe('mine');
  expect(await stored()).not.toHaveProperty('pending');
});
test('deleted after a conflict: known once the version saved is asked for', async () => {
  const saving = await inConflict();
  service.definitions.clear();
  await expect(saving.revert()).rejects.toMatchObject({ code: 'not-found' });
  expect(saving.getView()).toMatchObject({
    phase: 'open',
    failure: 'not-found',
    state: { status: 'conflict', pending: 1 },
  });
  expect(await stored()).toMatchObject({ pending: [{}] });
});
test('another device takes over while a change waits here: it is counted, and kept', async () => {
  const saving = begin();
  await settle();
  await write(saving, 'mine');
  const other = openTab(service, { drafts: createDrafts(createStore('device', 'drafts')) });
  await other.sync.open({ takeOver: true });
  await saving.flush();
  expect(saving.getView().state).toMatchObject({ status: 'locked', pending: 1, unwritten: 0 });
  expect(await stored()).toMatchObject({ pending: [{}] });
  // Signed in again, it asks before evicting the other.
  const auth = authOf();
  await signInAgain(auth, '/e/x');
  expect(auth.signIn).toHaveBeenCalledWith('/e/x');
});
test('says why the last call failed, until one succeeds', async () => {
  const saving = begin();
  await settle();
  expect(saving.getView().state.failure).toBeNull();
  service.fate = () => 401;
  await write(saving, 'a');
  await saving.flush();
  expect(saving.getView().state).toMatchObject({ status: 'offline', failure: 'unauthenticated' });
  service.fate = () => 'served';
  await saving.flush();
  expect(saving.getView().state).toMatchObject({ status: 'saved', failure: null });
});
test('says why the opening shows only what this device has', async () => {
  const first = begin();
  await settle();
  fail('PATCH', 'unreachable');
  await write(first, 'mine');
  await first.close();
  const reopened = async (fate: Fate, name?: string) => {
    service.fate = (call) => (!name || call.name === name ? fate : 'served');
    const saving = begin();
    await settle();
    return saving;
  };
  const refused = await reopened(413, 'PATCH');
  expect(refused.getView().state).toMatchObject({ status: 'rejected', failure: 'too-large' });
  service.fate = () => 'served';
  await refused.close();
  const silent = await reopened('unreachable');
  expect(silent.getView().state).toMatchObject({ status: 'offline', failure: 'offline' });
  service.fate = () => 401;
  await silent.flush();
  expect(silent.getView().state).toMatchObject({ status: 'offline', failure: 'unauthenticated' });
  service.fate = () => 'served';
  service.definitions.clear();
  await silent.close();
  const deleted = await reopened('served');
  expect(deleted.getView().state).toMatchObject({ status: 'rejected', failure: 'not-found', pending: 1 });
});
test('opened twice at once: the first is not a failure', async () => {
  const saving = begin();
  await settle();
  const phases: string[] = [];
  saving.subscribe(() => phases.push(saving.getView().phase));
  await Promise.all([saving.open(), saving.open()]);
  await settle();
  expect(phases).not.toContain('failed');
  expect(saving.getView().phase).toBe('open');
});
test('an infographic that does not exist', async () => {
  service.definitions.clear();
  const saving = begin();
  await settle();
  expect(saving.getView()).toMatchObject({ phase: 'failed', failure: 'not-found', content: null });
});

test('a conflict kept in a copy: the draft goes only once the copy exists', async () => {
  const saving = await inConflict();
  fail('POST /', 'lost');
  await expect(saving.copy()).rejects.toMatchObject({ code: 'offline' });
  expect(await stored()).toMatchObject({ pending: [{}] });
  expect(saving.getView()).toMatchObject({ phase: 'open', state: { status: 'conflict' } });
  service.fate = () => 'served';
  const copy = await saving.copy();
  expect(titleOf(copy)).toBe('mine');
  expect(titleOf()).toBe('ailleurs');
  expect(await stored()).not.toHaveProperty('pending');
  // Not « Enregistré »: the screen is about to leave.
  expect(saving.getView().phase).toBe('opening');
});
test('a copy whose lines are refused is made without them', async () => {
  const saving = await inConflict();
  saving.composed(layoutOf(2001));
  expect(service.find(await saving.copy()).layout).toBeNull();
  expect(service.names().filter((name) => name === 'POST /')).toHaveLength(2);
});
test('a copy whose map is refused is made without it, and with all the rest', async () => {
  const definition = newDefinition('page-1');
  const maps = ['map-1', 'map-2'].map((id, order) =>
    newMapBlock(id, { mode: 'grid', slot: 'main', order, span: null }, `${order}`.repeat(32)),
  );
  definition.pages[0]?.blocks.push(...maps);
  service.seed(ID, definition, layoutOf(1));
  const served = service.fetch;
  const asked: { from?: string }[] = [];
  service.fetch = async (url, init) => {
    if (init?.method !== 'POST' || !String(url).endsWith('/api/definitions')) return served(url, init);
    asked.push(JSON.parse(String(init.body)));
    return String(init.body).includes('map-2')
      ? Response.json(
          { error: 'style-refused', block: 'map-2', path: '/webmap', kind: 'protected' },
          { status: 422 },
        )
      : served(url, init);
  };
  const saving = begin();
  await settle();
  await write(saving, 'mine');
  const copy = service.find(await saving.copy());
  expect(copy.definition.title.text).toBe('mine');
  expect(copy.definition.pages[0]?.blocks.map(({ id }) => id)).toEqual(['map-1']);
  // Its lines were those of the whole page.
  expect(copy.layout).toBeNull();
  // What was saved already is not judged again.
  expect(asked.map(({ from }) => from)).toEqual([ID, ID]);
});
test('a copy takes the lines saved with what it copies, never those of what was shown before', async () => {
  service.seed(ID, newDefinition('page-1'), layoutOf(1));
  const saving = begin();
  await settle();
  // Nothing was composed here yet.
  expect(service.find(await saving.copy()).layout).toEqual(layoutOf(1));
  saving.composed(layoutOf(2));
  expect(service.find(await saving.copy()).layout).toEqual(layoutOf(2));
  elsewhere();
  service.find(ID).layout = layoutOf(3);
  await saving.open({ takeOver: true });
  expect(service.find(await saving.copy()).layout).toEqual(layoutOf(3));
});
test('a tab taken over keeps in a copy what is written nowhere, and leaves the draft of the other', async () => {
  const saving = begin();
  await settle();
  const other = openTab(service);
  await other.sync.open({ takeOver: true });
  await other.sync.add(titled('theirs'));
  await write(saving, 'mine');
  expect(saving.getView().state).toMatchObject({ status: 'locked', unwritten: 1 });
  expect(titleOf(await saving.copy())).toBe('mine');
  expect(await stored()).toMatchObject({ tab: other.id, pending: [{}] });
});

test('the same infographic opened again at once: its lock is given back first', async () => {
  const first = begin();
  await settle();
  await write(first, 'a');
  void first.close();
  const second = begin();
  await settle();
  expect(service.names().filter((name) => /lock/.test(name))).toEqual([
    'PUT lock',
    'DELETE lock',
    'PUT lock',
  ]);
  expect(second.getView()).toMatchObject({ phase: 'open', state: { status: 'saved', readOnly: false } });
  expect(second.getView().content?.definition.title.text).toBe('a');
});
test('closed while the page stays: what waits is sent, even above the 64 KB of a page that goes', async () => {
  const saving = begin();
  await settle();
  const value = 'x'.repeat(190);
  const patches = Array.from({ length: 400 }, () => ({ op: 'replace', path: '/title/text', value }) as const);
  await saving.add(changeOf(patches), newDefinition('page-1'));
  expect(savings.size).toBe(1);
  await saving.close();
  expect(titleOf()).toBe(value);
  expect(savings.size).toBe(0);
});
// The double mounting of React in development.
test('closed before it opened: never takes the lock', async () => {
  const first = begin();
  await first.close();
  await settle();
  expect(service.names().filter((name) => name === 'PUT lock')).toEqual([]);
});

const authOf = () => ({
  getState: () => ({ status: 'signed-in' as const, username: 'demo' }),
  signOut: vi.fn(async () => {}),
  signIn: vi.fn(async (_returnTo: string) => {}),
});
test('signing out: sends, closes, empties the drafts, then ends the session', async () => {
  const saving = begin();
  await settle();
  await write(saving, 'a');
  const auth = authOf();
  auth.signOut.mockImplementation(async () => {
    expect(titleOf()).toBe('a');
    expect(service.find(ID).lock).toBeNull();
    expect(await stored()).toEqual({ tab: expect.any(String) });
  });
  expect(await signOut(auth, { mayLose: () => false, drafts: drafts() })).toBe(true);
  expect(auth.signOut).toHaveBeenCalledOnce();
});
test('signing out with a change written nowhere: only if the person accepts', async () => {
  const saving = begin({ ...drafts(), claim: full, write: full });
  await settle();
  service.fate = () => 'unreachable';
  await write(saving, 'a');
  const auth = authOf();
  expect(await signOut(auth, { mayLose: () => false, drafts: drafts() })).toBe(false);
  expect(auth.signOut).not.toHaveBeenCalled();
  await write(saving, 'b');
  service.fate = () => 'served';
  await saving.flush();
  expect(titleOf()).toBe('b');
});
test('signing out while the service is silent: one last try, not three', async () => {
  const saving = begin();
  await settle();
  service.fate = () => 'unreachable';
  await write(saving, 'a');
  await saving.flush();
  expect(saving.getView().state.status).toBe('offline');
  const before = service.calls.length;
  expect(await signOut(authOf(), { mayLose: () => false, drafts: drafts() })).toBe(true);
  expect(service.names().slice(before)).toEqual(['PATCH', 'DELETE lock']);
  expect(await stored()).toMatchObject({ pending: [{}] });
});
/** Offline, with one change above the 64 KB of a page that goes, written nowhere. The service is back. */
async function writtenNowhere(): Promise<Saving> {
  const saving = begin({ ...drafts(), claim: full, write: full });
  await settle();
  fail('PATCH', 'unreachable');
  const big = Array.from({ length: 400 }, () => {
    return { op: 'replace', path: '/title/text', value: 'x'.repeat(190) } as const;
  });
  await saving.add(changeOf(big), newDefinition('page-1'));
  await settle();
  expect(saving.getView().state).toMatchObject({ status: 'offline', unwritten: 1 });
  service.fate = () => 'served';
  return saving;
}
test('closed offline with a change written nowhere: it is sent whole', async () => {
  const saving = await writtenNowhere();
  await saving.close();
  expect(titleOf()).toBe('x'.repeat(190));
});
test('signing out offline with a change written nowhere: sent before asking', async () => {
  await writtenNowhere();
  const mayLose = vi.fn(() => false);
  expect(await signOut(authOf(), { mayLose, drafts: drafts() })).toBe(true);
  expect(mayLose).not.toHaveBeenCalled();
  expect(titleOf()).toBe('x'.repeat(190));
});
test('signing out ends even when no answer comes, and a late one leaves no content', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const saving = begin();
    await settle();
    const answer = Promise.withResolvers<Fate>();
    service.fate = () => answer.promise;
    await write(saving, 'a');
    const auth = authOf();
    const leaving = signOut(auth, { mayLose: () => false, drafts: drafts() });
    for (let i = 0; i < 4; i++) {
      await settle();
      vi.advanceTimersByTime(10_000);
    }
    await settle();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(await leaving).toBe(true);
    expect(await stored()).toMatchObject({ pending: [{}] });
    answer.resolve('served');
    await settle();
    expect(titleOf()).toBe('a');
    expect(await stored()).toEqual({ tab: expect.any(String) });
  } finally {
    vi.useRealTimers();
  }
});
test('read only as soon as the person leaves: a change would be written nowhere', async () => {
  const saving = begin();
  await settle();
  const answer = Promise.withResolvers<Fate>();
  service.fate = ({ name }) => (name === 'DELETE lock' ? answer.promise : 'served');
  const auth = authOf();
  const leaving = signOut(auth, { mayLose: () => false, drafts: drafts() });
  await settle();
  expect(saving.getView().state.readOnly).toBe(true);
  // Its token still gives the lock back.
  expect(auth.signOut).not.toHaveBeenCalled();
  answer.resolve('served');
  expect(await leaving).toBe(true);
});
test('signing out without any storage', async () => {
  const auth = authOf();
  expect(await signOut(auth, { mayLose: () => false, drafts: { ...drafts(), strip: full } })).toBe(true);
  expect(auth.signOut).toHaveBeenCalledOnce();
});
test('signing in again: what waits is written here first', async () => {
  const slow = drafts();
  const disk = Promise.withResolvers<void>();
  let held = false;
  const saving = begin({
    ...slow,
    write: async (draft) => {
      if (held) await disk.promise;
      return slow.write(draft);
    },
  });
  await settle();
  held = true;
  service.fate = () => 401;
  void write(saving, 'a');
  const auth = authOf();
  const signing = signInAgain(auth, '/e/x');
  await settle();
  expect(auth.signIn).not.toHaveBeenCalled();
  disk.resolve();
  await signing;
  expect(auth.signIn).toHaveBeenCalledWith('/e/x#edited');
  expect(await stored()).toMatchObject({ pending: [{}] });
});
test('signing in again does not wait for ever', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const saving = begin();
    await settle();
    service.fate = () => new Promise<Fate>(() => {});
    await write(saving, 'a');
    const auth = authOf();
    void signInAgain(auth, '/e/x');
    await settle();
    vi.advanceTimersByTime(10_000);
    await settle();
    expect(auth.signIn).toHaveBeenCalledWith('/e/x#edited');
  } finally {
    vi.useRealTimers();
  }
});
// The session is lost: the lock cannot be given back, and stays with a page that no longer exists.
test('back from the sign-in: the page takes its own lock again, once, and its changes', async () => {
  const first = begin();
  await settle();
  service.fate = () => 401;
  await write(first, 'a');
  const auth = authOf();
  await signInAgain(auth, '/e/x');
  first.leavePage();
  await settle();
  savings.clear();
  service.fate = () => 'served';
  expect(service.find(ID).lock).not.toBeNull();
  location.href = new URL(auth.signIn.mock.calls[0]?.[0] ?? '', location.href).href;
  const second = begin();
  await settle();
  expect(second.getView()).toMatchObject({ content: { recovered: 1 }, state: { readOnly: false } });
  expect(location.href).toBe('https://app.example/e/x');
  // Another tab, since: asked as usual.
  await openTab(service).sync.open({ takeOver: true });
  await second.open();
  expect(second.getView().state.status).toBe('locked');
});
test('a page that only read asks as usual on return', async () => {
  await openTab(service).sync.open({ takeOver: true });
  const saving = begin();
  await settle();
  expect(saving.getView().state.status).toBe('locked');
  const auth = authOf();
  await signInAgain(auth, '/e/x');
  expect(auth.signIn).toHaveBeenCalledWith('/e/x');
});
test('nothing waits: on return, another device is not evicted', async () => {
  begin();
  await settle();
  const auth = authOf();
  await signInAgain(auth, '/e/x');
  expect(auth.signIn).toHaveBeenCalledWith('/e/x');
});
