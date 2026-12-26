import {
  applyPatches,
  type ChangeRequest,
  type Definition,
  type DefinitionRecord,
  type JsonPatch,
  migrate,
  parseDefinition,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { VERSION_1 } from '../../../core/src/schema/testing/version-1.ts';
import { createDrafts, type Draft } from './draft.ts';
import { createFakeService, type FakeService } from './testing/service.ts';
import { ID, openTab, settle, titled } from './testing/tab.ts';

// What the first application left in the database and in the browser.
const BEFORE = VERSION_1.editor as unknown as Definition;
const NOW = parseDefinition(BEFORE);
const OLD_TAB = '00000000-0000-4000-8000-0000000000aa';
const SENT = '00000000-0000-4000-8000-0000000000bb';

let service: FakeService;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.UTC(2026, 0, 1) });
  globalThis.indexedDB = new IDBFactory();
  service = createFakeService();
  service.seed(ID, BEFORE);
});
afterEach(() => {
  vi.useRealTimers();
});
const drafts = () => createDrafts(createStore('test', 'drafts'));
const stored = () => drafts().read(ID, 'demo') as Promise<Draft>;
const sent = () =>
  service.calls.filter(({ name }) => name === 'PATCH').map(({ body }) => body as ChangeRequest);

const waiting = (...patches: JsonPatch[]) => ({
  ...{ id: crypto.randomUUID(), at: '2025-12-31T10:00:00.000Z', label: 'modifier', patches },
  author: { kind: 'person', name: 'demo' } as const,
});
const renamed = (value: string) => waiting({ op: 'replace', path: '/title/text', value });
// Every one of them names a place, or gives a block, that only exists in the old form.
const OLD_FORM = [
  waiting({ op: 'replace', path: '/pages/0/blocks/2/data/compare', value: 'previous-year' }),
  waiting(
    { op: 'replace', path: '/pages/0/blocks/5/fill', value: null },
    { op: 'add', path: '/pages/0/blocks/3/data/period', value: { kind: 'year', year: 2024 } },
  ),
  waiting({
    op: 'add',
    path: '/pages/0/blocks/6',
    value: { ...VERSION_1['every-type'].pages[0].blocks[4], id: 'prices' },
  } as JsonPatch),
  { ...renamed('Nouveau titre'), label: 'renommer' },
];
async function leave(changes: Partial<Draft> = {}): Promise<Draft> {
  const base: DefinitionRecord = {
    ...{ id: ID, revision: 1, updatedAt: '2025-12-31T09:00:00.000Z', definition: BEFORE, layout: null },
    ...{ access: 'own', owner: 'demo', editor: null, editingSince: null },
  };
  const draft = {
    ...{ base, username: 'demo', tab: OLD_TAB, pending: OLD_FORM, batch: null, layout: null },
    ...{ savedAt: '2025-12-31T10:00:00.000Z', ...changes },
  };
  await drafts().write(draft);
  return draft;
}
/** The first changes reached the service, and its answer was lost. */
function arrived(pending: Draft['pending'], count: number): void {
  const at = service.find(ID);
  at.definition = applyPatches(
    BEFORE,
    pending.slice(0, count).flatMap(({ patches }) => patches),
  );
  at.revision = 2;
  at.changes.set(SENT, 2);
}
const UNDONE = [renamed('X'), renamed('Sans titre')];
const expected = (): Definition => {
  const definition = structuredClone(NOW);
  const [, , kpi, chart, , shape] = definition.pages[0]?.blocks ?? [];
  if (kpi?.type !== 'kpi' || chart?.type !== 'chart' || shape?.type !== 'shape') throw new Error('fixture');
  if (kpi.data.from === 'catalogue') kpi.data.request.compare = 'previous-year';
  if (chart.data.from === 'catalogue') chart.data.request.period = { kind: 'year', year: 2024 };
  shape.paint = { kind: 'solid', color: null };
  const every = parseDefinition(VERSION_1['every-type']);
  const table = every.pages[0]?.blocks[4];
  if (table?.type !== 'table') throw new Error('fixture');
  definition.pages[0]?.blocks.push({
    ...table,
    id: 'prices',
    data: { from: 'table', table: 'prices', columns: [0, 1] },
  });
  definition.tables = every.tables.map((typed) => ({ ...typed, id: 'prices' }));
  definition.title.text = 'Nouveau titre';
  return definition;
};

test('a draft written before the update keeps its waiting changes, and sends them', async () => {
  await leave();
  const tab = openTab(service);
  const opened = await tab.sync.open();
  expect(opened.definition).toEqual(expected());
  expect(opened.recovered).toBe(OLD_FORM.length);
  await tab.sync.flush();
  expect(service.find(ID).definition).toEqual(expected());
  expect(sent()).toMatchObject([{ schemaVersion: SCHEMA_VERSION, baseRevision: 1, label: 'renommer' }]);
  // One patch for each part that differs, and none on the version.
  expect(
    sent()[0]
      ?.patches.map(({ path }) => path)
      .sort(),
  ).toEqual(['/pages', '/tables', '/title']);
  expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0, readOnly: false });
  expect(await stored()).toMatchObject({
    pending: [],
    base: { definition: { schemaVersion: SCHEMA_VERSION } },
  });
  await tab.sync.add(titled('Ensuite'));
  await tab.sync.flush();
  expect(service.find(ID).definition).toEqual({ ...expected(), title: { mode: 'auto', text: 'Ensuite' } });
});
test('a draft of version 2 keeps its maps, with the changes that wait on them', async () => {
  const before = migrate(VERSION_1['every-type'], undefined, 2) as Definition;
  const [map] = VERSION_1['every-type'].pages[0].blocks.filter(({ type }) => type === 'map');
  const extent = { x: 9, y: 8, wkid: 3857, scale: 7000 };
  const pending = [
    waiting({ op: 'replace', path: '/pages/0/blocks/3/extent', value: extent }),
    waiting({
      op: 'add',
      path: '/pages/0/blocks/9',
      value: { ...map, id: 'map-2', style: null },
    } as JsonPatch),
  ];
  service.seed(ID, before);
  await leave({ base: { ...service.find(ID), id: ID, access: 'own' }, pending });
  const tab = openTab(service);
  const { definition } = await tab.sync.open();
  await tab.sync.flush();
  expect(service.find(ID).definition).toEqual(definition);
  expect(definition.schemaVersion).toBe(SCHEMA_VERSION);
  const maps = definition.pages[0]?.blocks.filter(({ type }) => type === 'map');
  expect(maps).toMatchObject([
    { id: 'map-1', extent, layers: [] },
    { id: 'map-2', extent: map?.extent, layers: [] },
  ]);
});
test('the joined change keeps the identifier and the label of the last one', async () => {
  await leave();
  service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
  const tab = openTab(service);
  await tab.sync.open();
  await tab.sync.flush();
  const { id, label } = OLD_FORM.at(-1) as Draft['pending'][number];
  const { pending, base } = await stored();
  expect(base.definition.schemaVersion).toBe(SCHEMA_VERSION);
  expect(pending).toMatchObject([{ id, label }]);
});
test.each([
  ['person', 'the last one only', OLD_FORM.length - 1],
  ['assistant', 'all of them', 0],
])('the joined change is of the %s when the assistant proposed %s', async (kind, _, first) => {
  const pending = OLD_FORM.map((change, i) =>
    i < first ? change : { ...change, author: { kind: 'assistant' as const } },
  );
  await leave({ pending });
  await openTab(service).sync.open();
  expect((await stored()).pending).toMatchObject([{ author: { kind } }]);
});

describe('a send that had left before the update', () => {
  test('never arrived: asked again as it was, then sent in the new form', async () => {
    const { pending } = await leave({ batch: { changeId: SENT, count: 2 } });
    const tab = openTab(service);
    await tab.sync.open();
    await tab.sync.flush();
    expect(service.find(ID).definition).toEqual(expected());
    const [first, second, ...more] = sent();
    expect(first).toMatchObject({ changeId: SENT, baseRevision: 1, schemaVersion: 1, label: 'modifier' });
    expect(first?.patches).toEqual(pending.slice(0, 2).flatMap(({ patches }) => patches));
    expect(second).toMatchObject({ baseRevision: 1, schemaVersion: SCHEMA_VERSION });
    expect(second?.changeId).not.toBe(SENT);
    expect(more).toEqual([]);
    expect(service.log).toHaveLength(1);
  });
  test('arrived, for the first changes: only the others leave', async () => {
    await leave({ batch: { changeId: SENT, count: 1 } });
    arrived(OLD_FORM, 1);
    const tab = openTab(service);
    const { definition, recovered } = await tab.sync.open();
    expect([definition, recovered]).toEqual([expected(), OLD_FORM.length]);
    await tab.sync.flush();
    expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
    expect(service.find(ID)).toMatchObject({ revision: 3, definition: expected() });
    expect(sent()[1]).toMatchObject({ baseRevision: 2, schemaVersion: SCHEMA_VERSION });
    expect(service.log).toHaveLength(1);
  });
  test('arrived whole, the page closed just after: saved, and no conflict with oneself', async () => {
    await leave({ batch: { changeId: SENT, count: OLD_FORM.length } });
    arrived(OLD_FORM, OLD_FORM.length);
    const tab = openTab(service);
    expect((await tab.sync.open()).definition).toEqual(expected());
    await tab.sync.flush();
    expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0, readOnly: false });
    expect(service.log).toEqual([]);
    expect(await stored()).toMatchObject({ pending: [], batch: null, base: { revision: 2 } });
  });
  test('arrived, then undone here: the undoing leaves too', async () => {
    await leave({ pending: UNDONE, batch: { changeId: SENT, count: 1 } });
    arrived(UNDONE, 1);
    const tab = openTab(service);
    expect((await tab.sync.open()).definition).toEqual(NOW);
    await tab.sync.flush();
    expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
    expect(service.find(ID)).toMatchObject({ revision: 3, definition: NOW });
  });
  test('never arrived, and undone here: nothing more to send', async () => {
    await leave({ pending: UNDONE, batch: { changeId: SENT, count: 1 } });
    const tab = openTab(service);
    expect((await tab.sync.open()).definition).toEqual(NOW);
    await tab.sync.flush();
    expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
    expect(service.find(ID)).toMatchObject({ revision: 1 });
  });
  test('never arrived, and changed elsewhere: a conflict, and nothing is lost', async () => {
    const before = await leave({ batch: { changeId: SENT, count: 1 } });
    service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'Ailleurs' }]);
    const tab = openTab(service);
    expect((await tab.sync.open()).definition).toEqual(expected());
    await tab.sync.flush();
    expect(tab.sync.getState()).toMatchObject({ status: 'conflict', pending: 1, unwritten: 0 });
    expect(service.find(ID).definition.title.text).toBe('Ailleurs');
    expect(await stored()).toEqual({ ...before, tab: tab.id });
    // Goes on working beside the conflict, then the tab crashes: everything is still there.
    await tab.sync.add(titled('Encore'));
    tab.kill();
    service.find(ID).lock = null;
    const again = openTab(service);
    expect((await again.sync.open()).definition).toEqual({
      ...expected(),
      title: { mode: 'auto', text: 'Encore' },
    });
    expect(again.sync.getState()).toMatchObject({ status: 'conflict', pending: 2 });
    await again.sync.discard();
    expect((await again.sync.open()).definition.title.text).toBe('Ailleurs');
  });
  test('arrived, then changed elsewhere: a conflict for the others, none without any', async () => {
    for (const count of [1, OLD_FORM.length]) {
      service.seed(ID, BEFORE);
      await leave({ batch: { changeId: SENT, count } });
      arrived(OLD_FORM, count);
      service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'Ailleurs' }]);
      const tab = openTab(service);
      const { definition } = await tab.sync.open({ takeOver: true });
      const isWhole = count === OLD_FORM.length;
      expect(definition.title.text).toBe(isWhole ? 'Ailleurs' : 'Nouveau titre');
      expect(tab.sync.getState().status).toBe(isWhole ? 'saved' : 'conflict');
      globalThis.indexedDB = new IDBFactory();
    }
  });
  test.each(['unreachable', 'lost', 401] as const)(
    'without an answer (%s): kept as it is, then asked again',
    async (fate) => {
      const before = await leave({ pending: UNDONE, batch: { changeId: SENT, count: 1 } });
      arrived(UNDONE, 1);
      service.fate = ({ name }) => (name === 'PATCH' ? fate : 'served');
      const tab = openTab(service);
      const opened = await tab.sync.open();
      expect([opened.definition, opened.recovered]).toEqual([NOW, 2]);
      expect(tab.sync.getState()).toMatchObject({ status: 'offline', readOnly: true });
      expect(await stored()).toEqual({ ...before, tab: tab.id });
      service.fate = () => 'served';
      await tab.sync.flush();
      expect((await opened.later)?.definition).toEqual(NOW);
      await tab.sync.flush();
      expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
      expect(service.find(ID)).toMatchObject({ revision: 3, definition: NOW });
    },
  );
  test('asked by two tabs at once: written once', async () => {
    for (const rounds of [0, 1, 2, 3, 5, 8, 13, 21, 34]) {
      service.seed(ID, BEFORE);
      service.log.length = 0;
      await leave({ batch: { changeId: SENT, count: 1 } });
      arrived(OLD_FORM, 1);
      const [one, two] = [openTab(service), openTab(service)];
      const first = one.sync.open({ takeOver: true }).catch(() => null);
      await settle(rounds);
      const second = await two.sync.open({ takeOver: true });
      await first;
      await Promise.all([one.sync.flush(), two.sync.flush()]);
      await settle();
      expect(second.definition, `${rounds}`).toEqual(expected());
      expect(service.find(ID).definition, `${rounds}`).toEqual(expected());
      expect(service.log, `${rounds}`).toHaveLength(1);
      expect(one.sync.getState().status, `${rounds}`).not.toBe('conflict');
      globalThis.indexedDB = new IDBFactory();
    }
  });
});
test('an undone change that had not left, and another revision: said, never dropped in silence', async () => {
  const before = await leave({ pending: UNDONE });
  service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'X' }]);
  const tab = openTab(service);
  expect((await tab.sync.open()).definition).toEqual(NOW);
  expect(tab.sync.getState()).toMatchObject({ status: 'conflict' });
  expect(await stored()).toEqual({ ...before, tab: tab.id });
});
test('another revision on the service: the usual conflict, with the changes on the screen', async () => {
  const before = await leave();
  service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'Ailleurs' }]);
  const tab = openTab(service);
  expect((await tab.sync.open()).definition).toEqual(expected());
  expect(tab.sync.getState()).toMatchObject({ status: 'conflict', pending: 1 });
  expect(service.find(ID).definition.title.text).toBe('Ailleurs');
  expect(await stored()).toEqual({ ...before, tab: tab.id });
});
test('read only beside the old tab, whose draft stays as it is until it is taken over', async () => {
  const before = await leave({ batch: { changeId: SENT, count: 1 } });
  service.find(ID).lock = { tab: OLD_TAB, expires: Date.now() + 60_000 };
  const tab = openTab(service);
  expect(await tab.sync.open()).toMatchObject({ definition: NOW, recovered: 0 });
  expect(tab.sync.getState()).toMatchObject({ status: 'locked', readOnly: true });
  expect(await stored()).toEqual(before);
  expect((await tab.sync.open({ takeOver: true })).definition).toEqual(expected());
  await tab.sync.flush();
  expect(service.find(ID).definition).toEqual(expected());
});
test('without network, the draft is shown read only, and kept; then sent', async () => {
  const before = await leave();
  service.fate = () => 'unreachable';
  const tab = openTab(service);
  const opened = await tab.sync.open();
  expect(opened.definition).toEqual(expected());
  expect(tab.sync.getState()).toMatchObject({ status: 'offline', readOnly: true });
  expect(await stored()).toEqual(before);
  service.fate = () => 'served';
  await tab.sync.flush();
  expect((await opened.later)?.definition).toEqual(expected());
  await tab.sync.flush();
  expect(service.find(ID).definition).toEqual(expected());
});
test.each([true, false])(
  'a crash at any moment of the opening loses and doubles nothing (arrived: %s)',
  async (hasArrived) => {
    await leave({ batch: { changeId: SENT, count: 1 } });
    if (hasArrived) arrived(OLD_FORM, 1);
    for (const rounds of [0, 1, 2, 3, 5, 8, 13, 21, 34]) {
      const tab = openTab(service);
      void tab.sync.open({ takeOver: true });
      await settle(rounds);
      tab.kill();
    }
    const last = openTab(service);
    expect((await last.sync.open({ takeOver: true })).definition).toEqual(expected());
    await last.sync.flush();
    expect(service.find(ID).definition).toEqual(expected());
    expect(service.log).toHaveLength(1);
  },
);
test('a full storage at the opening: the changes leave, and only then the old draft goes', async () => {
  await leave();
  const { claim: _, write: __, ...rest } = drafts();
  const full = async () => {
    throw new Error('QuotaExceededError');
  };
  service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
  const tab = openTab(service, { drafts: { ...rest, claim: full, write: full } });
  expect((await tab.sync.open()).definition).toEqual(expected());
  await settle();
  expect((await stored()).pending).toHaveLength(OLD_FORM.length);
  service.fate = () => 'served';
  await tab.sync.flush();
  await settle();
  expect(service.find(ID).definition).toEqual(expected());
  expect(await stored()).not.toHaveProperty('pending');
});
test('nothing waiting, or changes that end where they began: nothing to send', async () => {
  for (const pending of [[], [renamed('A'), renamed('Sans titre')]]) {
    await leave({ pending, batch: null });
    const tab = openTab(service);
    expect(await tab.sync.open({ takeOver: true })).toMatchObject({
      ...{ definition: NOW, recovered: pending.length },
    });
    await tab.sync.flush();
    expect(tab.sync.getState()).toMatchObject({ status: 'saved', pending: 0 });
    globalThis.indexedDB = new IDBFactory();
  }
  expect(sent()).toEqual([]);
});
test('an old draft that no longer gives a definition stays, and is said', async () => {
  const before = await leave({ pending: [waiting({ op: 'remove', path: '/nothing/here' })] });
  const tab = openTab(service);
  expect((await tab.sync.open()).definition).toEqual(NOW);
  expect(tab.sync.getState().warnings).toEqual(['draft']);
  expect(await stored()).toEqual({ ...before, tab: tab.id });
});
