import {
  type Change,
  type ChangeRequest,
  type Definition,
  type FrozenLayout,
  type JsonPatch,
  newDefinition,
} from '@mapstudio/core';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createDrafts, type Draft, type DraftStore } from './draft.ts';
import { OpeningReplaced } from './sync.ts';
import { createFakeService, type FakeService, type Fate } from './testing/service.ts';
import { changeOf, createNotes, ID, openTab, settle, type Tab, titled } from './testing/tab.ts';

let service: FakeService;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.UTC(2026, 0, 1) });
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal('localStorage', createNotes());
  service = createFakeService();
  service.seed(ID, newDefinition('page-1'));
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = async (ms: number) => {
  await settle();
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};
const spy = () => createDrafts(createStore('test', 'drafts'));
const stored = () => spy().read(ID, 'demo') as Promise<Draft>;
const title = () => service.find(ID).definition.title.text;
const sent = () =>
  service.calls.filter(({ name }) => name === 'PATCH').map(({ body }) => body as ChangeRequest);
/** The fates of the next PATCH, then `served`. */
const patches = (...fates: (Fate | Promise<Fate>)[]) => {
  service.fate = ({ name }) => (name === 'PATCH' ? (fates.shift() ?? 'served') : 'served');
};
const edited = async (...titles: string[]): Promise<Tab> => {
  const tab = openTab(service);
  await tab.sync.open();
  for (const text of titles) await tab.sync.add(titled(text));
  return tab;
};
function held<T>() {
  let release: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
// `count` paragraphs of `size` characters.
const layoutOf = (count: number, size: number): FrozenLayout => ({
  version: 1,
  paragraphs: Array.from({ length: count }, (_, index) => ({
    key: `k${index}`,
    height: 1,
    lines: [
      {
        runs: [{ text: 'x'.repeat(size) }],
        x: 0,
        width: 1,
        baseline: 1,
        wordSpacing: 0,
      } as FrozenLayout['paragraphs'][number]['lines'][number],
    ],
  })),
});
// A table whose source weighs nothing, and whose cells hold `size` characters in all.
const table = (id: string, rows: number, columns: number, cell: string): JsonPatch => ({
  op: 'add',
  path: '/tables/0',
  value: {
    id,
    name: 'Prix',
    columns: Array.from({ length: columns }, () => ({ name: 'c', kind: 'text' })),
    rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => cell)),
    source: 's',
    date: '2026-01-01',
  },
});
// A text of `size` characters, at the start of the page.
const text = (id: string, size: number, character = 'y'): JsonPatch => {
  const runs = Array.from({ length: Math.ceil(size / 5000) }, (_, i) => ({
    text: character.repeat(Math.min(5000, size - i * 5000)),
  }));
  return {
    op: 'add',
    path: '/pages/0/blocks/0',
    value: {
      ...{ id, type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
      text: [{ kind: 'body', align: 'left', runs }],
    },
  };
};

test('tells the revision that the service stored last', async () => {
  const tab = openTab(service);
  await tab.sync.open();
  expect(tab.sync.getState().revision).toBe(1);
  await tab.sync.add(titled('a'));
  expect(tab.sync.getState()).toMatchObject({ pending: 1, revision: 1 });
  await tab.sync.flush();
  expect(tab.sync.getState()).toMatchObject({ pending: 0, revision: 2 });
});
test('three changes in 10 seconds: three local writes, one send at 30 seconds', async () => {
  const drafts = spy();
  const write = vi.fn(drafts.write);
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  write.mockClear();
  for (const text of ['a', 'b', 'c']) {
    await tab.sync.add(titled(text));
    await pass(5000);
  }
  expect(write).toHaveBeenCalledTimes(3);
  expect(tab.sync.getState()).toMatchObject({ status: 'saving', pending: 3, unwritten: 0, readOnly: false });
  await pass(14_999);
  expect(sent()).toHaveLength(0);
  await pass(1);
  expect(sent()).toHaveLength(1);
  expect(title()).toBe('c');
  expect((await stored()).base).toMatchObject({ revision: 2, definition: { title: { text: 'c' } } });
  expect(await stored()).toMatchObject({ pending: [], batch: null });
  expect(tab.sync.getState()).toMatchObject({
    status: 'saved',
    pending: 0,
    savedAt: '2026-01-01T00:00:30.000Z',
  });
  await pass(300_000);
  expect(sent()).toHaveLength(1);
});
test('three changes faster than the local writes: grouped all the same', async () => {
  const tab = await edited();
  for (const text of ['a', 'b', 'c']) void tab.sync.add(titled(text));
  await settle();
  expect(tab.sync.getState()).toMatchObject({ status: 'saving', pending: 3, unwritten: 0, revision: 1 });
  await pass(29_999);
  expect(sent()).toHaveLength(0);
  await pass(1);
  expect(sent()).toHaveLength(1);
  expect(title()).toBe('c');
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0, revision: 2 });
});
test.each([
  ['hidden', (tab: Tab) => tab.sync.flush()],
  ['left or closed', (tab: Tab) => tab.sync.close()],
])('fast changes, then the page is %s: all of them leave at once', async (_, leave) => {
  for (const written of [true, false]) {
    const tab = await edited();
    const before = sent().length;
    for (const text of ['a', 'b', `c ${written}`]) void tab.sync.add(titled(text));
    if (written) await settle();
    expect(sent()).toHaveLength(before);
    void leave(tab);
    // No timer runs.
    await settle();
    expect(sent()).toHaveLength(before + 1);
    expect(title()).toBe(`c ${written}`);
    expect(await stored()).toMatchObject({ pending: [], batch: null });
    await tab.sync.close();
  }
});
// The closing could not take them.
test('fast changes that a closing page could not send do not wait', async () => {
  const tab = await edited();
  const block = (id: string) => changeOf([text(id, 12_000)]);
  void tab.sync.add(block('a'));
  await tab.sync.add(block('b'));
  await settle();
  expect(sent()).toHaveLength(0);
  await tab.sync.add(block('c'));
  await settle();
  expect(sent().map(({ patches }) => patches.length)).toEqual([3]);
  // The lines of the page leave with them.
  tab.layout = layoutOf(10, 4000);
  for (const text of ['d', 'e']) void tab.sync.add(titled(text));
  await settle();
  expect(title()).toBe('e');
});
test('fast changes that are written nowhere do not wait', async () => {
  const drafts = spy();
  let full = false;
  const write: DraftStore['write'] = async (draft) => {
    if (full) throw new DOMException('full', 'QuotaExceededError');
    return drafts.write(draft);
  };
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  full = true;
  for (const text of ['a', 'b', 'c']) void tab.sync.add(titled(text));
  await settle();
  expect(title()).toBe('c');
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0, unwritten: 0 });
});
test('an answer lost after the write: the same change is sent again, once', async () => {
  patches('lost');
  const tab = await edited('a');
  await pass(30_000);
  expect(tab.sync.getState().status).toBe('offline');
  await pass(1000);
  const [first, second] = sent();
  expect(second).toEqual(first);
  expect(service.log).toHaveLength(1);
  expect(tab.sync.getState().status).toBe('saved');
});
test('an answer lost, the tab closed, then opened again', async () => {
  patches('lost', 'unreachable');
  const tab = await edited('a');
  await pass(30_000);
  await tab.sync.close();
  const again = openTab(service);
  const opened = await again.sync.open();
  expect(opened).toMatchObject({ recovered: 1, definition: { title: { text: 'a' } } });
  expect(again.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
  expect(service.log).toHaveLength(1);
});
const retitled: JsonPatch[] = [{ op: 'replace', path: '/title/text', value: 'elsewhere' }];
test('an answer lost, then another revision, with more changes waiting: conflict', async () => {
  patches('lost');
  const tab = await edited('a');
  await pass(30_000);
  await tab.sync.add(titled('b'));
  tab.kill();
  service.elsewhere(ID, retitled);
  const before = await stored();
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({ definition: { title: { text: 'b' } } });
  expect(again.sync.getState()).toMatchObject({ status: 'conflict', pending: 1 });
  expect(await stored()).toEqual({ ...before, tab: again.id });
  await pass(300_000);
  expect(title()).toBe('elsewhere');
});
// The table of the plan said "conflict" here too, but everything is stored: there is nothing to choose.
test('an answer lost, then another revision, and nothing more waiting: no conflict', async () => {
  patches('lost');
  const tab = await edited('a');
  await pass(30_000);
  tab.kill();
  service.elsewhere(ID, retitled);
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({ definition: { title: { text: 'elsewhere' } } });
  expect(again.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
});
test('a send that never arrived, then another revision: conflict, draft untouched', async () => {
  const tab = await edited('a', 'b');
  tab.kill();
  service.elsewhere(ID, retitled);
  const before = await stored();
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({ definition: { title: { text: 'b' } } });
  expect(again.sync.getState()).toMatchObject({ status: 'conflict', pending: 2, readOnly: false });
  expect(await stored()).toEqual({ ...before, tab: again.id });
});
test.each([
  [400, () => changeOf([{ op: 'replace', path: '/pages/0/id', value: '?' }]), 'served' as Fate],
  [413, () => titled('a'), 413 as Fate],
  [500, () => titled('a'), 500 as Fate],
])('%i is final: one send, the draft stays, and what follows is still written', async (_, change, fate) => {
  patches(fate);
  const tab = await edited();
  await tab.sync.add(change());
  await pass(300_000);
  expect(sent()).toHaveLength(1);
  expect(tab.sync.getState()).toMatchObject({ status: 'rejected', pending: 1, unwritten: 0 });
  await tab.sync.add(titled('b'));
  await tab.sync.flush();
  await pass(300_000);
  expect(sent()).toHaveLength(1);
  expect((await stored()).pending).toHaveLength(2);
});
// A map that its layer does not allow: the person corrects it here, often in several changes.
test('a refused style waits for the next change, then everything leaves together', async () => {
  patches(422, 422);
  const tab = await edited('a');
  await pass(300_000);
  expect(sent()).toHaveLength(1);
  expect(tab.sync.getState()).toMatchObject({ status: 'rejected', failure: 'style-refused', pending: 1 });
  await tab.sync.add(titled('b'));
  expect(tab.sync.getState()).toMatchObject({ status: 'saving', failure: null, pending: 2 });
  await pass(30_000);
  expect(sent()).toHaveLength(2);
  expect(tab.sync.getState()).toMatchObject({ status: 'rejected', pending: 2 });
  patches('served');
  await tab.sync.add(titled('c'));
  await pass(30_000);
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', failure: null, pending: 0 });
  expect(service.definitions.get(ID)?.definition.title).toMatchObject({ text: 'c' });
});
test('a style corrected, then the page closed at once: the closing sends everything', async () => {
  patches(422);
  const tab = await edited('a');
  await pass(30_000);
  expect(tab.sync.getState().status).toBe('rejected');
  patches('served');
  void tab.sync.add(titled('b'));
  await tab.sync.close();
  expect(service.calls.at(-2)?.init.keepalive).toBe(true);
  expect(title()).toBe('b');
  expect(await stored()).toMatchObject({ pending: [], batch: null });
});
// Without it, the send is tried again every minute for ever, and "offline" would be a lie.
test('an infographic deleted elsewhere: final too, and the content is still shown', async () => {
  const tab = await edited('a');
  service.definitions.delete(ID);
  await pass(300_000);
  expect(tab.sync.getState().status).toBe('rejected');
  expect(sent()).toHaveLength(1);
  tab.kill();
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({ definition: { title: { text: 'a' } }, later: null });
  expect(again.sync.getState()).toMatchObject({ status: 'rejected', readOnly: true });
  expect((await stored()).pending).toHaveLength(1);
});
test('nothing here and nothing there: the failure goes to the screen', async () => {
  service.definitions.clear();
  await expect(openTab(service).sync.open()).rejects.toMatchObject({ code: 'not-found' });
  service.fate = () => 'unreachable';
  await expect(openTab(service).sync.open()).rejects.toMatchObject({ code: 'offline' });
});
test('a reload with two changes waiting', async () => {
  patches('unreachable');
  const tab = await edited('a', 'b');
  void tab.sync.close();
  await settle();
  tab.kill();
  expect(service.names().slice(-2)).toEqual(['PATCH', 'DELETE lock']);
  const again = openTab(service);
  const opened = await again.sync.open();
  expect(opened).toMatchObject({ recovered: 2, definition: { title: { text: 'b' } }, later: null });
  expect(again.sync.getState().readOnly).toBe(false);
  expect((await stored()).tab).toBe(again.id);
  await again.sync.add(titled('c'));
  expect((await stored()).pending).toHaveLength(1);
  await again.sync.flush();
  expect(title()).toBe('c');
  expect(service.log).toHaveLength(2);
});
test('a killed tab with a batch: read only, then taken over', async () => {
  patches('unreachable');
  const tab = await edited('a');
  await pass(30_000);
  tab.kill();
  const before = await stored();
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({
    definition: { title: { text: 'Sans titre' } },
    recovered: 0,
  });
  expect(again.sync.getState()).toMatchObject({ status: 'locked', readOnly: true });
  expect(await stored()).toEqual(before);
  service.calls.length = 0;
  expect(await again.sync.open({ takeOver: true })).toMatchObject({ definition: { title: { text: 'a' } } });
  expect(service.names()).toEqual(['PUT lock', 'PATCH', 'GET']);
  expect(sent()[0]?.changeId).toBe(before.batch?.changeId);
  expect(again.sync.getState()).toMatchObject({ status: 'saved', readOnly: false });
});
test('a second tab beside a first whose batch is on its way', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const first = await edited('a');
  await pass(30_000);
  const before = await stored();
  const second = openTab(service);
  await second.sync.open();
  await pass(60_000);
  expect(second.sync.getState().status).toBe('locked');
  expect(sent()).toHaveLength(1);
  expect(await stored()).toEqual(before);
  answer.release('served');
  await settle();
  expect(first.sync.getState().status).toBe('saved');
  await first.sync.add(titled('b'));
  await first.sync.flush();
  expect(title()).toBe('b');
});
test('a second tab takes over two changes not sent yet', async () => {
  const first = await edited('a', 'b');
  const second = openTab(service);
  expect(await second.sync.open({ takeOver: true })).toMatchObject({
    recovered: 2,
    definition: { title: { text: 'b' } },
  });
  const before = await stored();
  await first.sync.add(titled('lost'));
  expect(first.sync.getState()).toMatchObject({ status: 'locked', readOnly: true, unwritten: 1 });
  await first.sync.add(titled('lost too'));
  expect(first.sync.getState().unwritten).toBe(2);
  await first.sync.flush();
  await pass(60_000);
  expect(await stored()).toEqual(before);
  expect(title()).toBe('b');
});
test('a tab learns from the service that it was taken over', async () => {
  const first = await edited('a');
  service.elsewhere(ID, retitled);
  await pass(30_000);
  expect(first.sync.getState()).toMatchObject({ status: 'locked', pending: 1, unwritten: 0 });
  expect((await stored()).pending).toHaveLength(1);
});
test('the order of the calls of open()', async () => {
  const tab = await edited('a');
  tab.kill();
  service.calls.length = 0;
  const drafts = spy();
  const order: string[] = [];
  service.fate = ({ name }) => {
    order.push(name);
    return 'served';
  };
  const claim: DraftStore['claim'] = (...args) => {
    order.push('claim');
    return drafts.claim(...args);
  };
  await openTab(service, { drafts: { ...drafts, claim } }).sync.open({ takeOver: true });
  expect(order).toEqual(['PUT lock', 'claim', 'PATCH', 'GET']);
});
test('a silent service at the opening, then back', async () => {
  const tab = await edited('a');
  tab.kill();
  const before = await stored();
  service.find(ID).lock = null;
  service.calls.length = 0;
  service.fate = () => 'unreachable';
  const again = openTab(service);
  const opened = await again.sync.open();
  expect(opened).toMatchObject({ recovered: 1, definition: { title: { text: 'a' } } });
  expect(again.sync.getState()).toMatchObject({
    status: 'offline',
    readOnly: true,
    pending: 1,
    unwritten: 0,
  });
  await pass(10_000);
  expect(new Set(service.names())).toEqual(new Set(['PUT lock']));
  expect(service.calls).toHaveLength(4);
  expect(await stored()).toEqual(before);
  service.fate = () => 'served';
  service.calls.length = 0;
  await pass(60_000);
  expect(await opened.later).toMatchObject({
    recovered: 1,
    definition: { title: { text: 'a' } },
    later: null,
  });
  expect(service.names()).toEqual(['PUT lock', 'PATCH', 'GET']);
  expect(again.sync.getState()).toMatchObject({ status: 'saved', readOnly: false });
});
test('a silent service, then the lock of another tab', async () => {
  const tab = await edited('a');
  service.fate = () => 503;
  const again = openTab(service);
  const opened = await again.sync.open();
  service.fate = () => 'served';
  await again.sync.flush();
  expect(await opened.later).toMatchObject({ definition: { title: { text: 'Sans titre' } } });
  expect(again.sync.getState().status).toBe('locked');
  await tab.sync.flush();
  expect(title()).toBe('a');
});
test.each([
  ['a killed tab that could not send', true, 1],
  ['a tab that has sent everything', false, 0],
])('a silent service, then the lock of %s: says what waits here', async (_, silent, pending) => {
  const tab = await edited('a');
  if (silent) tab.kill();
  else await tab.sync.flush();
  const before = await stored();
  service.fate = () => 503;
  const again = openTab(service);
  const opened = await again.sync.open();
  service.fate = () => 'served';
  await again.sync.flush();
  await opened.later;
  expect(again.sync.getState()).toMatchObject({ status: 'locked', readOnly: true, pending, unwritten: 0 });
  // Only read: it belongs to the other tab.
  expect(await stored()).toEqual(before);
  expect(await again.sync.open({ takeOver: true })).toMatchObject({ definition: { title: { text: 'a' } } });
  expect(again.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
  expect(service.log).toHaveLength(1);
});
test('a silent service, then an infographic deleted meanwhile', async () => {
  (await edited('a')).kill();
  service.fate = () => 'unreachable';
  const again = openTab(service);
  const opened = await again.sync.open();
  service.fate = () => 'served';
  service.definitions.clear();
  await again.sync.flush();
  expect(await opened.later).toMatchObject({ definition: { title: { text: 'a' } } });
  expect(again.sync.getState().status).toBe('rejected');
});

test('a large layout goes with the last patches', async () => {
  const tab = await edited();
  tab.layout = layoutOf(270, 5000);
  for (const id of ['a', 'b', 'c']) await tab.sync.add(changeOf([text(id, 100_000)]));
  await tab.sync.flush();
  expect(sent().map(({ patches, layout }) => [patches.length, layout === null])).toEqual([
    [2, true],
    [1, false],
  ]);
  expect(service.find(ID).layout).toEqual(tab.layout);
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', warnings: [] });
});
test.each([
  ['2 MB', layoutOf(400, 5000)],
  ['2,001 paragraphs', layoutOf(2001, 1)],
])('a layout that the service would refuse (%s) stays here, and the screen says so', async (_, layout) => {
  const tab = await edited();
  tab.layout = layout;
  await tab.sync.add(titled('a'));
  await tab.sync.flush();
  expect(sent()[0]?.layout).toBeNull();
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', warnings: ['layout'] });
  tab.layout = layoutOf(1, 1);
  await tab.sync.add(titled('b'));
  await tab.sync.flush();
  expect(tab.sync.getState().warnings).toEqual([]);
});
test('the layout saved comes back as it is: that of the draft, or that of the service', async () => {
  const tab = await edited();
  tab.layout = layoutOf(1, 1);
  await tab.sync.add(titled('a'));
  tab.kill();
  expect((await openTab(service).sync.open({ takeOver: true })).layout).toEqual(tab.layout);
  globalThis.indexedDB = new IDBFactory();
  expect((await openTab(service).sync.open({ takeOver: true })).layout).toEqual(tab.layout);
});
test('more than 500 patches: several sends, never inside a change', async () => {
  const tab = await edited();
  const many = (count: number, text: string) =>
    changeOf(Array.from({ length: count }, () => ({ op: 'replace', path: '/title/text', value: text })));
  for (const [count, text] of [
    [300, 'a'],
    [200, 'b'],
    [1, 'c'],
    [499, 'd'],
    [2, 'e'],
  ] as const)
    await tab.sync.add(many(count, text));
  await tab.sync.flush();
  expect(sent().map(({ patches }) => patches.length)).toEqual([500, 500, 2]);
  expect(title()).toBe('e');
});
test('more than 105,000 values, all counted: several sends', async () => {
  const tab = await edited();
  // Two whole definitions of almost 50,000 values each, then small changes.
  const parts = (first: string) =>
    changeOf([
      { op: 'replace', path: '/tables', value: [] },
      ...['a', 'b', 'c', 'd'].map((id) => table(`${first}${id}`, 500, 20, 'x')),
    ]);
  for (const first of ['x', 'y', 'z']) await tab.sync.add(parts(first));
  await tab.sync.flush();
  expect(sent().map(({ patches }) => patches.length)).toEqual([10, 5]);
  expect(tab.sync.getState().status).toBe('saved');
});
test('more than 1.5 MB in one change: sent whole', async () => {
  const tab = await edited();
  await tab.sync.add(changeOf(['a', 'b', 'c', 'd'].map((id) => text(id, 400_000))));
  await tab.sync.add(titled('a'));
  await tab.sync.flush();
  expect(sent().map(({ patches }) => patches.length)).toEqual([4, 1]);
});
// The draft would otherwise say that all the changes had left under the identifier of the first part.
test('a batch made smaller for the layout, its answer lost, its draft not written: nothing is lost', async () => {
  const drafts = spy();
  let full = false;
  const write: DraftStore['write'] = async (draft) => {
    if (full) throw new DOMException('full', 'QuotaExceededError');
    return drafts.write(draft);
  };
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  for (const id of ['a', 'b', 'c']) await tab.sync.add(changeOf([text(id, 100_000)]));
  tab.layout = layoutOf(270, 5000);
  full = true;
  patches('lost');
  await pass(30_000);
  expect(service.log.map(({ patches }) => patches.length)).toEqual([2]);
  tab.kill();
  const again = openTab(service);
  await again.sync.open({ takeOver: true });
  await again.sync.flush();
  const here = (await stored()).pending.length;
  const there = service.find(ID).definition.pages[0]?.blocks.length ?? 0;
  expect(here === 3 || there === 3).toBe(true);
});
test('a label too long is cut', async () => {
  const tab = await edited();
  await tab.sync.add({ ...titled('a'), label: `${'x'.repeat(239)}😀` });
  await tab.sync.flush();
  expect(title()).toBe('a');
});

test('closing: what waits is sent with keepalive, then the lock is given back', async () => {
  const tab = await edited('a');
  await tab.sync.close();
  expect(service.names().slice(-2)).toEqual(['PATCH', 'DELETE lock']);
  expect(service.calls.at(-2)?.init.keepalive).toBe(true);
  expect(service.find(ID).lock).toBeNull();
  expect(await stored()).toMatchObject({ pending: [], batch: null });
  await tab.sync.close();
  await pass(300_000);
  expect(sent()).toHaveLength(1);
});
// What still runs in a page after `pagehide`: promises already settled, nothing else.
const lastTurns = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};
// The page is gone before an answer: nothing here may wait for one, nor for IndexedDB.
test('closing: both calls leave at once', async () => {
  const tab = await edited('a');
  service.fate = () => new Promise(() => {});
  void tab.sync.add(titled('b'));
  service.calls.length = 0;
  void tab.sync.close();
  await lastTurns();
  expect(service.names()).toEqual(['PATCH', 'DELETE lock']);
  expect(sent()[0]?.patches).toHaveLength(2);
});
test.each([
  ['is made all the same', true, 'saved'],
  // Otherwise the draft would not know the batch that left, and the page would find itself in conflict with itself.
  ['never is', false, 'saved'],
])('closing before the last local write, which %s', async (_, made, status) => {
  const drafts = spy();
  let closing = false;
  const write: DraftStore['write'] = (draft) => {
    if (closing && !made) return new Promise(() => {});
    return drafts.write(draft);
  };
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  await tab.sync.add(changeOf([text('a', 1)]));
  closing = true;
  void tab.sync.add(changeOf([text('b', 1)]));
  void tab.sync.close();
  await lastTurns();
  tab.kill();
  await settle();
  const again = openTab(service);
  await again.sync.open();
  expect(service.find(ID).definition.pages[0]?.blocks.map(({ id }) => id)).toEqual(['b', 'a']);
  expect(again.sync.getState().status).toBe(status);
});
test('closing before the last local write, and nothing arrives: the change is there on return', async () => {
  const drafts = spy();
  let closing = false;
  const write: DraftStore['write'] = (draft) => (closing ? new Promise(() => {}) : drafts.write(draft));
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  closing = true;
  service.fate = () => new Promise(() => {});
  void tab.sync.add(titled('last'));
  void tab.sync.close();
  await lastTurns();
  tab.kill();
  service.fate = () => 'served';
  service.find(ID).lock = null;
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({ definition: { title: { text: 'last' } }, recovered: 1 });
  await settle();
  expect(title()).toBe('last');
  expect(await stored()).toMatchObject({ pending: [], base: { definition: { title: { text: 'last' } } } });
});
/** A tab whose page is gone before the service hears of its last change, and of its lock. */
async function goneTooSoon() {
  const tab = await edited('a');
  tab.kill();
  return { tab, isGone: async (other: string) => other === tab.id };
}
test('the lock of a page that is gone is given back in its name, and its change is taken back', async () => {
  const { tab, isGone } = await goneTooSoon();
  service.calls.length = 0;
  const next = openTab(service, { isGone });
  expect(await next.sync.open()).toMatchObject({ definition: { title: { text: 'a' } }, recovered: 1 });
  await settle();
  expect(service.calls.slice(0, 3).map(({ name, tab }) => [name, tab])).toEqual([
    ['PUT lock', next.id],
    ['DELETE lock', tab.id],
    ['PUT lock', next.id],
  ]);
  expect(next.sync.getState()).toMatchObject({ status: 'saved', readOnly: false, pending: 0 });
  expect(title()).toBe('a');
});
test('the lock of another device stays, although the last page here is gone', async () => {
  const { isGone } = await goneTooSoon();
  service.find(ID).lock = { tab: 'elsewhere', expires: Date.now() + 1e6 };
  const next = openTab(service, { isGone });
  await next.sync.open();
  expect(next.sync.getState()).toMatchObject({ status: 'locked', readOnly: true });
  expect(service.find(ID).lock?.tab).toBe('elsewhere');
});
test('the lock of a page still open stays', async () => {
  const tab = await edited('a');
  const next = openTab(service);
  await next.sync.open();
  expect(next.sync.getState().status).toBe('locked');
  expect(service.find(ID).lock?.tab).toBe(tab.id);
});
// Found by the random runs. Under one identifier for both, the first tab took `b` for stored.
test('two tabs send the same draft, and one has a change more that is written nowhere', async () => {
  const drafts = spy();
  let full = false;
  const write: DraftStore['write'] = async (draft) => {
    if (full) throw new DOMException('full', 'QuotaExceededError');
    return drafts.write(draft);
  };
  const first = openTab(service, { drafts: { ...drafts, write } });
  await first.sync.open();
  await first.sync.add(titled('a'));
  full = true;
  const answer = held<Fate>();
  patches(answer.promise);
  await first.sync.add(titled('b'));
  await settle();
  await openTab(service).sync.open({ takeOver: true });
  answer.release('served');
  await settle();
  expect(title()).toBe('a');
  expect(first.sync.getState()).toMatchObject({ status: 'locked', unwritten: 1 });
});
test('closing with more than 64 KB: not tried, taken back at the next opening', async () => {
  const tab = await edited();
  await tab.sync.add(changeOf([text('a', 35_000, 'é')]));
  await tab.sync.close();
  expect(sent()).toHaveLength(0);
  expect(await openTab(service).sync.open()).toMatchObject({ recovered: 1 });
  expect(service.find(ID).definition.pages[0]?.blocks).toHaveLength(1);
});
test('closing while a send is on its way: no second one', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const tab = await edited('a');
  await pass(30_000);
  const closed = tab.sync.close();
  await settle();
  answer.release('served');
  await closed;
  expect(sent()).toHaveLength(1);
});
// Signing out empties the drafts next: a late answer would write the content of the page there again.
test('closing while a send is on its way: settles once its answer is written', async () => {
  const answer = held<void>();
  const { fetch } = service;
  // Served at once: only the answer is late.
  service.fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (init?.method === 'PATCH') await answer.promise;
    return response;
  };
  const tab = await edited('a');
  void tab.sync.flush();
  await settle();
  const signingOut = tab.sync.close().then(() => spy().strip('demo'));
  await settle();
  expect(service.names().slice(-2)).toEqual(['PATCH', 'DELETE lock']);
  answer.release();
  await signingOut;
  await settle();
  expect(title()).toBe('a');
  expect(await stored()).toEqual({ tab: tab.id });
});
// Otherwise the lock stays with a tab that no longer exists, for 15 minutes.
test('closing during the opening: the lock is given back', async () => {
  const answer = held<Fate>();
  service.fate = ({ name }) => (name === 'PUT lock' ? answer.promise : 'served');
  const tab = openTab(service);
  tab.sync.open().catch(() => {});
  await settle();
  void tab.sync.close();
  await settle();
  answer.release('served');
  await settle();
  expect(service.find(ID).lock).toBeNull();
});
test('killed between the local write and the send', async () => {
  const tab = await edited('a');
  tab.kill();
  expect(await openTab(service).sync.open({ takeOver: true })).toMatchObject({
    recovered: 1,
    definition: { title: { text: 'a' } },
  });
});
test('a change during a send waits for the next one', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const tab = await edited('a');
  await pass(30_000);
  await tab.sync.add(titled('b'));
  expect(await stored()).toMatchObject({ batch: { count: 1 }, pending: [{}, {}] });
  answer.release('served');
  await settle();
  expect(title()).toBe('a');
  expect(tab.sync.getState()).toMatchObject({ status: 'saving', pending: 1 });
  await pass(30_000);
  expect(sent().map(({ baseRevision }) => baseRevision)).toEqual([1, 2]);
  expect(title()).toBe('b');
});
const proposed = (text: string): Change => ({ ...titled(text), author: { kind: 'assistant' } });
const authors = () => sent().map(({ assistant, patches }) => [assistant, patches.length]);
test('one send never mixes the person and the assistant', async () => {
  const tab = openTab(service);
  await tab.sync.open();
  for (const change of [titled('a'), titled('b'), proposed('c'), titled('d')]) await tab.sync.add(change);
  await tab.sync.flush();
  expect(authors()).toEqual([
    [false, 2],
    [true, 1],
    [false, 1],
  ]);
  expect(title()).toBe('d');
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
});
test('a draft that is opened again still says what the assistant proposed', async () => {
  const tab = openTab(service);
  await tab.sync.open();
  await tab.sync.add(titled('a'));
  await tab.sync.add(proposed('b'));
  tab.kill();
  const again = openTab(service);
  await again.sync.open({ takeOver: true });
  await again.sync.flush();
  expect(authors()).toEqual([
    [false, 1],
    [true, 1],
  ]);
});
test('a draft whose changes lack an author opens, and is that of the person', async () => {
  const tab = await edited('a', 'b');
  await tab.sync.add(proposed('c'));
  tab.kill();
  const { pending, ...draft } = await stored();
  const old = pending.map(({ author, ...rest }) => (author.kind === 'person' ? rest : { author, ...rest }));
  await spy().write({ ...draft, pending: old as Draft['pending'], batch: null });
  const again = openTab(service);
  expect(await again.sync.open({ takeOver: true })).toMatchObject({ recovered: 3 });
  await again.sync.flush();
  expect(authors()).toEqual([
    [false, 2],
    [true, 1],
  ]);
  expect(title()).toBe('c');
});
// A database put back from a copy: same number, other content.
test('the same revision, but changes that no longer apply: conflict', async () => {
  patches('lost');
  const tab = await edited();
  await tab.sync.add(changeOf([text('a', 1)]));
  await pass(30_000);
  await tab.sync.add(changeOf([{ op: 'remove', path: '/pages/0/blocks/0' }]));
  tab.kill();
  service.find(ID).definition = newDefinition('page-1');
  const again = openTab(service);
  await again.sync.open({ takeOver: true });
  expect(again.sync.getState()).toMatchObject({ status: 'conflict', pending: 1 });
});
// Killed in between, the draft would still name the batch before, and open on a needless conflict.
test('a second send waits until the draft no longer names the first', async () => {
  const drafts = spy();
  let slow: Promise<void> | null = null;
  const write: DraftStore['write'] = async (draft) => {
    await slow;
    return drafts.write(draft);
  };
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  for (const id of ['a', 'b']) await tab.sync.add(changeOf([text(id, 1_000_000)]));
  const disk = held<void>();
  slow = disk.promise;
  const flushed = tab.sync.flush();
  await settle();
  expect(sent()).toHaveLength(1);
  disk.release();
  await flushed;
  expect(sent()).toHaveLength(2);
});
test('409', async () => {
  const tab = await edited('a');
  service.find(ID).revision = 5;
  await pass(300_000);
  expect(sent()).toHaveLength(1);
  expect(tab.sync.getState()).toMatchObject({ status: 'conflict', pending: 1 });
  expect((await stored()).pending).toHaveLength(1);
});
test('after a conflict, the version of the service on request only', async () => {
  const tab = await edited('a');
  tab.kill();
  service.elsewhere(ID, retitled);
  const again = openTab(service);
  await again.sync.open();
  await again.sync.discard();
  expect(await stored()).toEqual({ tab: again.id });
  expect(await again.sync.open()).toMatchObject({
    definition: { title: { text: 'elsewhere' } },
    recovered: 0,
  });
  expect(again.sync.getState()).toMatchObject({ status: 'saved', readOnly: false });
});
test('a tab that lost the draft cannot discard it', async () => {
  const first = await edited('a');
  await openTab(service).sync.open({ takeOver: true });
  service.fate = () => 'unreachable';
  await first.sync.add(titled('b'));
  const before = await stored();
  await first.sync.discard();
  expect(await stored()).toEqual(before);
});
test('offline, then back: 1, 2, 4… 60 seconds, the same change each time', async () => {
  const tab = await edited('a');
  const at: number[] = [];
  service.fate = ({ name }) => {
    if (name === 'PATCH') at.push(Date.now() / 1000);
    return ([429, 503, 408, 'unreachable'] as Fate[])[at.length % 4] ?? 503;
  };
  for (let second = 0; second < 300; second++) await pass(1000);
  expect(at.map((time, index) => time - (at[index - 1] ?? 0)).slice(1)).toEqual([
    1, 2, 4, 8, 16, 32, 60, 60, 60,
  ]);
  expect(new Set(sent().map(({ changeId }) => changeId)).size).toBe(1);
  expect(tab.sync.getState()).toMatchObject({ status: 'offline', pending: 1, unwritten: 0, readOnly: false });
  await tab.sync.add(titled('b'));
  service.fate = () => 'served';
  await tab.sync.flush();
  expect(tab.sync.getState().status).toBe('saved');
  expect(title()).toBe('b');
}, 20_000);
test('401: offline once the renewal has failed, nothing lost', async () => {
  const tab = await edited('a');
  service.fate = () => 401;
  await pass(30_000);
  expect(sent()).toHaveLength(2);
  expect(tab.sync.getState()).toMatchObject({ status: 'offline', pending: 1 });
  service.fate = () => 'served';
  await pass(1000);
  expect(tab.sync.getState().status).toBe('saved');
});

test('IndexedDB full: a send at each change, and the draft again once there is room', async () => {
  const drafts = spy();
  let full = false;
  const write: DraftStore['write'] = async (draft) => {
    if (full) throw new DOMException('full', 'QuotaExceededError');
    return drafts.write(draft);
  };
  const tab = openTab(service, { drafts: { ...drafts, write } });
  await tab.sync.open();
  full = true;
  const answer = held<Fate>();
  patches(answer.promise);
  await tab.sync.add(titled('a'));
  expect(tab.sync.getState()).toMatchObject({ warnings: ['storage'], pending: 1, unwritten: 1 });
  await settle();
  await tab.sync.add(titled('b'));
  answer.release('served');
  await settle();
  expect(title()).toBe('b');
  expect(sent()).toHaveLength(2);
  full = false;
  await tab.sync.add(titled('c'));
  expect(tab.sync.getState()).toMatchObject({ warnings: [], unwritten: 0, status: 'saving' });
  expect((await stored()).pending).toHaveLength(1);
});
test('no IndexedDB at all: the same, from the opening', async () => {
  const broken = async () => {
    throw new DOMException('no', 'InvalidStateError');
  };
  const tab = openTab(service, {
    drafts: { claim: broken, read: broken, write: broken, erase: broken, strip: broken, leave() {} },
  });
  expect(await tab.sync.open()).toMatchObject({ definition: { title: { text: 'Sans titre' } } });
  expect(tab.sync.getState()).toMatchObject({ warnings: ['storage'], readOnly: false });
  await tab.sync.add(titled('a'));
  await settle();
  expect(title()).toBe('a');
});
// The draft can be read but not claimed: it must be neither ignored nor written over.
test('IndexedDB full at the opening: the draft is still taken back', async () => {
  (await edited('a')).kill();
  const drafts = spy();
  const claim = async () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  const tab = openTab(service, { drafts: { ...drafts, claim } });
  expect(await tab.sync.open({ takeOver: true })).toMatchObject({ recovered: 1 });
  expect(title()).toBe('a');
  await tab.sync.add(titled('b'));
  await settle();
  expect(title()).toBe('b');
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', warnings: ['storage'] });
});
test('a draft that can no longer be read: kept, said, and the version of the service', async () => {
  const tab = await edited('a');
  tab.kill();
  const drafts = spy();
  const broken = await stored();
  broken.pending[0]?.patches.push({ op: 'remove', path: '/nowhere/x' });
  await drafts.write(broken);
  const again = openTab(service);
  expect(await again.sync.open({ takeOver: true })).toMatchObject({
    recovered: 0,
    definition: { title: { text: 'Sans titre' } },
  });
  expect(again.sync.getState()).toMatchObject({ warnings: ['draft'], readOnly: false, pending: 0 });
  await again.sync.add(titled('b'));
  await settle();
  expect(title()).toBe('b');
  expect(await stored()).toEqual({ ...broken, tab: again.id });
  await again.sync.dropUnreadable();
  await again.sync.add(titled('c'));
  expect(await stored()).toMatchObject({ pending: [{}], base: { revision: 2 } });
  expect(again.sync.getState().warnings).toEqual([]);
});
test('the state is the same object until it changes', async () => {
  const tab = openTab(service);
  const states = [tab.sync.getState()];
  const stop = tab.sync.subscribe(() => states.push(tab.sync.getState()));
  expect(tab.sync.getState()).toBe(states[0]);
  await tab.sync.open();
  await settle();
  expect(states.length).toBeGreaterThan(1);
  expect(tab.sync.getState()).toBe(states.at(-1));
  stop();
  const count = states.length;
  await tab.sync.add(titled('a'));
  expect(states).toHaveLength(count);
});

const full = async () => {
  throw new DOMException('full', 'QuotaExceededError');
};
const blocks = () => service.find(ID).definition.pages[0]?.blocks.map(({ id }) => id);
// The draft shown is older than the version of the service: a change made on it would hit another block.
test('back after a silent service: not editable before the definition is handed over', async () => {
  const first = await edited();
  for (const id of ['b', 'a']) await first.sync.add(changeOf([text(id, 1)]));
  await first.sync.close();
  first.kill();
  service.elsewhere(ID, [text('new', 1)]);
  service.fate = () => 'unreachable';
  const drafts = spy();
  const disk = held<void>();
  const write: DraftStore['write'] = async (draft) => {
    await disk.promise;
    return drafts.write(draft);
  };
  const tab = openTab(service, { drafts: { ...drafts, write } });
  const opened = await tab.sync.open();
  let shown = opened.definition;
  void opened.later?.then(({ definition }) => {
    shown = definition;
  });
  tab.sync.subscribe(() => {
    if (!tab.sync.getState().readOnly) expect(shown.pages[0]?.blocks).toHaveLength(3);
  });
  service.fate = () => 'served';
  void tab.sync.flush();
  await settle();
  // Removes the first block shown, if the screen may.
  const target = shown.pages[0]?.blocks[0]?.id;
  if (!tab.sync.getState().readOnly)
    void tab.sync.add(changeOf([{ op: 'remove', path: '/pages/0/blocks/0' }]));
  disk.release();
  await settle();
  await tab.sync.flush();
  expect([target, blocks()]).toEqual(['new', ['a', 'b']]);
});
test('indexedDB.open throws at once: the version of the service opens', async () => {
  globalThis.indexedDB = {
    open() {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    },
  } as unknown as IDBFactory;
  const tab = openTab(service);
  await tab.sync.open();
  expect(tab.sync.getState()).toMatchObject({ warnings: ['storage'], readOnly: false });
});
test('opened again during a slow send: the next change still leaves on its own', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const tab = await edited('a');
  await pass(30_000);
  await tab.sync.open({ takeOver: true });
  await tab.sync.add(titled('b'));
  await pass(1000);
  answer.release('served');
  await pass(60_000);
  expect(title()).toBe('b');
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
});
test('the layout of an emptied draft does not hide a newer one', async () => {
  const tab = await edited();
  tab.layout = layoutOf(1, 1);
  await tab.sync.add(titled('a'));
  await tab.sync.flush();
  const newer = layoutOf(2, 2);
  service.elsewhere(ID, retitled);
  service.find(ID).layout = newer;
  // The same tab too: the screen still holds the lines of the document before.
  expect((await tab.sync.open({ takeOver: true })).layout).toEqual(newer);
  await settle();
  expect((await stored()).layout).toEqual(newer);
  await tab.sync.close();
  tab.kill();
  service.elsewhere(ID, retitled);
  service.find(ID).layout = layoutOf(3, 3);
  expect((await openTab(service).sync.open()).layout).toEqual(layoutOf(3, 3));
});
const unreadable = async () => {
  (await edited('a')).kill();
  const broken = await stored();
  broken.pending[0]?.patches.push({ op: 'remove', path: '/nowhere/x' });
  await spy().write(broken);
  const tab = openTab(service);
  await tab.sync.open({ takeOver: true });
  return tab;
};
test('an unreadable draft is given up twice: the work done since stays', async () => {
  const tab = await unreadable();
  service.fate = () => 'unreachable';
  await tab.sync.add(titled('work'));
  await settle();
  // Not a conflict: there is nothing for `discard` to give up.
  await tab.sync.discard();
  expect(tab.sync.getState()).toMatchObject({ pending: 1, unwritten: 1, warnings: ['draft'] });
  await Promise.all([tab.sync.dropUnreadable(), tab.sync.dropUnreadable()]);
  expect(tab.sync.getState()).toMatchObject({ pending: 1, unwritten: 0, warnings: [] });
  expect((await stored()).pending).toHaveLength(1);
  service.fate = () => 'served';
  await pass(60_000);
  expect(title()).toBe('work');
});
test('a conflict beside an unreadable draft: one choice is enough', async () => {
  const tab = await unreadable();
  service.find(ID).revision = 5;
  await tab.sync.add(titled('work'));
  await settle();
  expect(tab.sync.getState().status).toBe('conflict');
  await tab.sync.discard();
  await tab.sync.open({ takeOver: true });
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', warnings: [], pending: 0 });
});
test('discarding without a conflict does nothing, even during a send', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const tab = await edited('a');
  void tab.sync.flush();
  await settle();
  await tab.sync.discard();
  await tab.sync.add(titled('b'));
  answer.release('served');
  await pass(60_000);
  expect(title()).toBe('b');
  expect(service.log).toHaveLength(2);
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0, unwritten: 0 });
});
test('a conflict discarded twice, the second time once opened again: the work done since stays', async () => {
  (await edited('a')).kill();
  service.elsewhere(ID, retitled);
  const tab = openTab(service);
  await tab.sync.open();
  const twice = [tab.sync.discard(), tab.sync.discard()];
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', readOnly: true, pending: 0, unwritten: 0 });
  const opening = tab.sync.open();
  await Promise.all([...twice, tab.sync.discard(), opening]);
  await tab.sync.add(titled('since'));
  await tab.sync.discard();
  expect(tab.sync.getState()).toMatchObject({ status: 'saving', pending: 1, unwritten: 0 });
  expect((await stored()).pending).toHaveLength(1);
});
test('a conflict while the storage is full: discarding works all the same', async () => {
  (await edited('a')).kill();
  service.elsewhere(ID, retitled);
  const tab = openTab(service, { drafts: { ...spy(), claim: full, write: full } });
  await tab.sync.open();
  expect(tab.sync.getState().status).toBe('conflict');
  await tab.sync.discard();
  expect(await tab.sync.open()).toMatchObject({ definition: { title: { text: 'elsewhere' } } });
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', warnings: ['storage'] });
});
test.each(['since a change', 'since the opening'])(
  'storage full %s, everything stored by the service: no conflict at the next opening',
  async (since) => {
    const drafts = spy();
    let isFull = false;
    const failing =
      <A extends unknown[], T>(call: (...args: A) => Promise<T>) =>
      (...args: A) =>
        isFull ? full() : call(...args);
    const options = {
      drafts: { ...drafts, claim: failing(drafts.claim), write: failing(drafts.write) },
    };
    let tab = openTab(service, options);
    await tab.sync.open();
    // `b` waits in the draft beside a batch on its way.
    patches('unreachable');
    await tab.sync.add(titled('a'));
    await tab.sync.flush();
    await tab.sync.add(titled('b'));
    isFull = true;
    if (since === 'since the opening') {
      tab.kill();
      tab = openTab(service, options);
      await tab.sync.open({ takeOver: true });
    }
    await tab.sync.add(titled('c'));
    await tab.sync.flush();
    await settle();
    expect(title()).toBe('c');
    tab.kill();
    const again = openTab(service);
    expect(await again.sync.open({ takeOver: true })).toMatchObject({ definition: { title: { text: 'c' } } });
    expect(again.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
  },
);
test('small changes add up to more than the service takes: final, the draft stays', async () => {
  const tab = await edited();
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
    await tab.sync.add(changeOf([text(id, 400_000)]));
    await tab.sync.flush();
  }
  expect(tab.sync.getState()).toMatchObject({ status: 'rejected', pending: 1, unwritten: 0 });
  expect(blocks()).toHaveLength(5);
  expect((await stored()).pending).toHaveLength(1);
});
test('a second opening replaces the first, which says so', async () => {
  const tab = openTab(service);
  const [first, second] = await Promise.allSettled([tab.sync.open(), tab.sync.open()]);
  expect(first).toMatchObject({ status: 'rejected', reason: expect.any(OpeningReplaced) });
  expect(second.status).toBe('fulfilled');
  service.fate = () => 'unreachable';
  const closed = tab.sync.open();
  await tab.sync.close();
  await expect(closed).rejects.toBeInstanceOf(OpeningReplaced);
});
test('a definition of a newer application: said, and not tried again', async () => {
  const tab = await edited('a');
  tab.kill();
  const before = await stored();
  const newer = { ...service.find(ID).definition, schemaVersion: 99 } as unknown as Definition;
  service.find(ID).definition = newer;
  service.find(ID).changes.set(before.batch?.changeId ?? '', 2);
  service.find(ID).lock = null;
  service.calls.length = 0;
  const again = openTab(service);
  expect(await again.sync.open()).toMatchObject({ definition: { title: { text: 'a' } }, later: null });
  expect(again.sync.getState()).toMatchObject({ status: 'outdated', readOnly: true });
  await pass(300_000);
  expect(service.names()).toEqual(['PUT lock', 'PATCH', 'GET']);
  await again.sync.discard();
  expect((await stored()).pending).toHaveLength(1);
  globalThis.indexedDB = new IDBFactory();
  await expect(openTab(service).sync.open({ takeOver: true })).rejects.toMatchObject({ code: 'too-recent' });
});
test('what undoes a change is not kept', async () => {
  const tab = await edited();
  await tab.sync.add({ ...titled('a'), inverse: titled('Sans titre').patches });
  expect((await stored()).pending[0]).not.toHaveProperty('inverse');
});

const OTHER = '00000000-0000-4000-8000-000000000002';
test('an emptied draft keeps its content for the last infographic opened only', async () => {
  service.seed(OTHER, newDefinition('page-1'));
  const tab = await edited('a');
  await tab.sync.flush();
  expect((await stored()).base.definition.title.text).toBe('a');
  // During an outage, nothing is given up.
  service.fate = () => 'unreachable';
  await openTab(service, { id: OTHER })
    .sync.open()
    .catch(() => {});
  await settle();
  expect(await stored()).toHaveProperty('base');
  service.fate = () => 'served';
  await openTab(service, { id: OTHER }).sync.open();
  await settle();
  expect(await stored()).toEqual({ tab: tab.id });
  expect(await spy().read(OTHER, 'demo')).toHaveProperty('base');
  // The first tab, still open, goes on as before.
  await tab.sync.add(titled('b'));
  expect(tab.sync.getState()).toMatchObject({ status: 'saving', unwritten: 0, readOnly: false });
  await openTab(service, { id: OTHER }).sync.open({ takeOver: true });
  await settle();
  expect((await stored()).pending).toHaveLength(1);
  await tab.sync.flush();
  expect(title()).toBe('b');
  expect(tab.sync.getState().status).toBe('saved');
});
test('a silent service, the draft shown given up by another tab, then an infographic deleted', async () => {
  await (await edited()).sync.close();
  service.fate = () => 'unreachable';
  const tab = openTab(service);
  const { later } = await tab.sync.open();
  await spy().strip('demo');
  service.fate = () => 'served';
  service.definitions.clear();
  await tab.sync.flush();
  expect((await later)?.definition.title.text).toBe('Sans titre');
  expect(tab.sync.getState()).toMatchObject({ status: 'rejected', readOnly: true });
});
// Found by the random runs: the screen would wait for the network instead of offering to take over.
test('taken over during a send that then fails: still locked, not offline', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const first = await edited('a');
  void first.sync.flush();
  await settle();
  await openTab(service).sync.open({ takeOver: true });
  await first.sync.add(titled('b'));
  answer.release('unreachable');
  await settle();
  expect(first.sync.getState()).toMatchObject({ status: 'locked', readOnly: true, unwritten: 1 });
});
test('a tab whose storage is full never erases what another tab has written since', async () => {
  const answer = held<Fate>();
  patches(answer.promise);
  const first = openTab(service, { drafts: { ...spy(), claim: full, write: full } });
  await first.sync.open();
  await first.sync.add(titled('a'));
  await settle();
  const second = openTab(service);
  await second.sync.open({ takeOver: true });
  service.find(ID).lock = { tab: first.id, expires: Date.now() + 60_000 };
  await second.sync.add(titled('b'));
  answer.release('served');
  await settle();
  expect(first.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
  expect(await stored()).toMatchObject({ tab: second.id, pending: [{}] });
});
test('opened again while a draft is being given up: claimed only afterwards', async () => {
  (await edited('a')).kill();
  service.elsewhere(ID, retitled);
  const drafts = spy();
  const disk = held<void>();
  const erase: DraftStore['erase'] = async (...args) => {
    await disk.promise;
    return drafts.erase(...args);
  };
  const tab = openTab(service, { drafts: { ...drafts, erase } });
  await tab.sync.open();
  void tab.sync.discard();
  const opening = tab.sync.open();
  await settle();
  disk.release();
  await opening;
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
});
