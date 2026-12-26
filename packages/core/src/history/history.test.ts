import { expect, test } from 'vitest';
import {
  type Block,
  type BlockOf,
  type Definition,
  MAX_PATCHES,
  neutralRequest,
  newDefinition,
} from '../schema/index.ts';
import {
  applyPatches,
  type ChangeInfo,
  commit,
  createHistory,
  edit,
  type History,
  type JsonPatch,
  patchSchema,
  redo,
  undo,
} from './index.ts';

const kpi = (id: string): Block => ({
  id,
  type: 'kpi',
  mode: 'auto',
  alt: null,
  group: null,
  label: null,
  kind: 'figure',
  target: null,
  placement: { mode: 'grid', slot: 'hero', order: 0, span: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
});
const info = (id: string, ms: number, mergeKey?: string): ChangeInfo => ({
  id,
  at: new Date(Date.UTC(2026, 0, 1) + ms).toISOString(),
  author: { kind: 'person', name: 'demo' },
  label: 'modifier',
  ...(mergeKey === undefined ? {} : { mergeKey }),
});
const blocksOf = (definition: Definition) => definition.pages[0]?.blocks ?? [];
const three = commit(createHistory(newDefinition('page-1')), info('c0', 0), (draft) => {
  blocksOf(draft).push(kpi('a'), kpi('b'), kpi('c'));
}).history;
const title = (history: History, text: string, change: ChangeInfo) =>
  commit(history, change, (draft) => {
    draft.title.text = text;
  });

test('emitted patches rebuild the same definition elsewhere, after JSON', () => {
  const { history, emitted } = commit(three, info('c1', 1), (draft) => {
    blocksOf(draft).splice(0, 1);
  });
  const received = JSON.parse(JSON.stringify(emitted?.patches));
  expect(received.map(patchSchema.parse)).toEqual(received);
  expect(applyPatches(three.definition, received)).toEqual(history.definition);
  expect(blocksOf(three.definition).length).toBe(3);
});
test('undo and redo', () => {
  const removed = commit(three, info('c1', 1), (draft) => {
    blocksOf(draft).splice(0, 1);
  }).history;
  const undone = undo(removed, info('c2', 2));
  expect(undone.history.definition).toEqual(three.definition);
  expect(undone.emitted?.label).toBe('Annuler : modifier');
  const redone = redo(undone.history, info('c3', 3));
  expect(redone.history.definition).toEqual(removed.definition);
  // A new change after an undo drops what could be redone.
  expect(title(undone.history, 'A', info('c4', 4)).history.future).toEqual([]);
});
test('nothing to undo, to redo or to change', () => {
  const empty = createHistory(newDefinition('page-1'));
  expect(undo(empty, info('c1', 1))).toEqual({ history: empty, emitted: null });
  expect(redo(empty, info('c1', 1))).toEqual({ history: empty, emitted: null });
  expect(title(empty, 'Sans titre', info('c1', 1)).emitted).toBe(null);
});
test('typing makes one step to undo, but every change is emitted', () => {
  const a = title(three, 'A', info('c1', 5000, 'title'));
  const ab = title(a.history, 'AB', info('c2', 5500, 'title'));
  expect(ab.emitted?.patches).toEqual([{ op: 'replace', path: '/title/text', value: 'AB' }]);
  expect(ab.history.past.length).toBe(2);
  expect(undo(ab.history, info('c3', 5600)).history.definition).toEqual(three.definition);
  // One second later, or for another field, a new step starts.
  expect(title(ab.history, 'ABC', info('c4', 6500, 'title')).history.past.length).toBe(3);
  expect(title(ab.history, 'ABC', info('c5', 5700, 'other')).history.past.length).toBe(3);
});
test('a letter typed then erased leaves no step, but both are sent', () => {
  const a = title(three, 'A', info('c1', 5000, 'title')).history;
  const start = three.definition.title.text;
  const back = title(a, start, info('c2', 5500, 'title'));
  expect(back.emitted?.patches).toEqual([{ op: 'replace', path: '/title/text', value: start }]);
  expect(back.history.definition).toEqual(three.definition);
  expect(back.history.past).toEqual(three.past);
  // Not merged: a step like any other.
  expect(title(a, start, info('c3', 6500, 'title')).history.past.length).toBe(3);
});
test('a key held down over many blocks is one step, that never grows, and undoes them all', () => {
  const rect = { x: 0, y: 0, width: 10, height: 10 };
  const start = commit(three, info('c1', 1), (draft) => {
    for (const block of blocksOf(draft))
      block.placement = {
        ...{ mode: 'free', rect: { ...rect }, rotation: 0, z: 0 },
        ...{ slot: null, density: null },
      };
  }).history;
  const press = (history: History, i: number, by: number) =>
    commit(history, info(`k${i}`, 5000 + i * 33, 'move'), (draft) => {
      for (const { placement } of blocksOf(draft))
        if (placement.mode === 'free') Object.assign(placement.rect, { x: placement.rect.x + by });
    });
  let held = start;
  for (let i = 0; i < 200; i++) {
    const { history, emitted } = press(held, i, 1);
    expect(emitted?.patches).toHaveLength(3);
    held = history;
  }
  expect(held.past).toHaveLength(start.past.length + 1);
  const undone = undo(held, info('u', 20_000));
  expect(undone.emitted?.patches).toHaveLength(3);
  expect(undone.history.definition).toEqual(start.definition);
  expect(redo(undone.history, info('r', 20_001)).history.definition).toEqual(held.definition);
  // There and back: nothing to undo.
  const back = press(press(start, 1, 1).history, 2, -1).history;
  expect(back.definition).toEqual(start.definition);
  expect(back.past).toEqual(start.past);
});
test('undoing a long run of typing stays small enough to be saved', () => {
  let history = three;
  for (let i = 1; i <= 1000; i++)
    history = title(history, `Titre ${i}`, info(`k${i}`, i * 200, 'title')).history;
  expect(history.past.length).toBe(1 + 1000 / 50);
  for (let i = 0; i < 20; i++) {
    const { emitted, history: undone } = undo(history, info(`u${i}`, 300_000 + i));
    expect(emitted?.patches.length).toBe(1);
    history = undone;
  }
  expect(history.definition).toEqual(three.definition);
});
test('undoing or redoing merged typing sends the text once, however long it is', () => {
  const write = (text: string) => (draft: Definition) => {
    const block = blocksOf(draft).at(-1) as BlockOf<'text'>;
    block.text = [{ kind: 'body', align: 'left', runs: Array.from({ length: 10 }, () => ({ text })) }];
  };
  const start = commit(three, info('c1', 0), (draft) => {
    const { id, mode, alt, group, placement } = kpi('t');
    blocksOf(draft).push({ id, mode, alt, group, placement, type: 'text', role: 'body', text: [] });
    write('a')(draft);
  }).history;
  let typed = start;
  for (let i = 0; i < 50; i++)
    typed = commit(typed, info(`k${i}`, 5000 + i, 'text'), write('b'.repeat(4000 + i))).history;
  expect(typed.past.length).toBe(start.past.length + 1);
  const undone = undo(typed, info('u', 6000));
  const redone = redo(undone.history, info('r', 7000));
  for (const { emitted } of [undone, redone]) {
    expect([emitted?.patches.length, emitted?.inverse.length]).toEqual([1, 1]);
    expect(JSON.stringify(emitted).length).toBeLessThan(45_000);
  }
  // The history itself keeps every patch.
  expect(redone.history).toEqual(typed);
  const service = applyPatches(typed.definition, undone.emitted?.patches ?? []);
  expect(service).toEqual(start.definition);
  expect(applyPatches(service, redone.emitted?.patches ?? [])).toEqual(typed.definition);
});
test('undoing merged changes of several paths sends them all', () => {
  const both = (text: string) => (draft: Definition) => {
    draft.title.text = text;
    (blocksOf(draft)[0] as BlockOf<'kpi'>).label = text;
  };
  const a = commit(three, info('c1', 0, 'both'), both('A')).history;
  const ab = commit(a, info('c2', 1, 'both'), both('B')).history;
  const { emitted } = undo(ab, info('c3', 2));
  expect(emitted?.patches.length).toBe(4);
  expect(applyPatches(ab.definition, emitted?.patches ?? [])).toEqual(three.definition);
});
test('undoing a merged addition and removal at the same place sends both', () => {
  const added = commit(three, info('c1', 0, 'blocks'), (draft) => {
    blocksOf(draft).push(kpi('d'));
  }).history;
  const removed = commit(added, info('c2', 1, 'blocks'), (draft) => {
    blocksOf(draft).pop();
  }).history;
  expect(removed.past.length).toBe(2);
  const { emitted } = undo(removed, info('c3', 2));
  expect(emitted?.patches.map(({ op }) => op)).toEqual(['add', 'remove']);
  expect(applyPatches(removed.definition, emitted?.patches ?? [])).toEqual(three.definition);
});
test('emptying an optional field survives JSON, and so does undoing it', () => {
  const requestOf = (draft: Definition) => {
    const { data } = blocksOf(draft)[0] as Extract<Block, { type: 'kpi' }>;
    if (data.from !== 'catalogue') throw new Error('not of the catalogue');
    return data.request;
  };
  const dated = commit(three, info('c1', 1), (draft) => {
    requestOf(draft).period = { kind: 'year', year: 2024 };
  }).history;
  const emptied = commit(dated, info('c2', 2), (draft) => {
    // What a form does when the author clears the field.
    Object.assign(requestOf(draft), { period: undefined });
  });
  expect(emptied.emitted?.patches).toEqual([{ op: 'remove', path: '/pages/0/blocks/0/data/request/period' }]);
  const received = JSON.parse(JSON.stringify(emptied.emitted?.patches)).map(patchSchema.parse);
  expect(applyPatches(dated.definition, received)).toEqual(three.definition);
  const undone = undo(emptied.history, info('c3', 3)).emitted;
  expect(applyPatches(three.definition, undone?.patches ?? [])).toEqual(dated.definition);
});
test.each<JsonPatch>([
  { op: 'replace', path: '/pages/0/blocks/length', value: 100_000 },
  { op: 'replace', path: '/pages/0/blocks/20000000', value: null },
  { op: 'replace', path: '/pages/0/blocks/3', value: null },
  { op: 'add', path: '/pages/0/blocks/4', value: null },
  { op: 'remove', path: '/pages/0/blocks/-1' },
  { op: 'remove', path: '/pages/0/blocks/length' },
])('refuses an index that does not exist: $op $path', (patch) => {
  expect(() => applyPatches(three.definition, [patch])).toThrow('index out of range');
});
test('a patch may address what the previous one added', () => {
  const next = applyPatches(three.definition, [
    { op: 'add', path: '/pages/0/blocks/3', value: JSON.parse(JSON.stringify(kpi('d'))) },
    { op: 'replace', path: '/pages/0/blocks/3/id', value: 'e' },
  ]);
  expect(blocksOf(next).map(({ id }) => id)).toEqual(['a', 'b', 'c', 'e']);
});
test('untouched blocks keep their identity', () => {
  const { history } = title(three, 'A', info('c1', 1));
  expect(blocksOf(history.definition)[0]).toBe(blocksOf(three.definition)[0]);
  expect(undo(history, info('c2', 2)).history.definition.pages[0]).toBe(three.definition.pages[0]);
});
test('a change that breaks the schema throws and leaves the history as it was', () => {
  expect(() => title(three, '', info('c1', 1))).toThrow('at /title/text');
  expect(three.definition.title.text).toBe('Sans titre');
});
test.each(['/__proto__/x', '/constructor/prototype/x', '/pages/0/blocks/9/id', '/nope/x', '/token'])(
  'refuses a patch on %s',
  (path) => {
    expect(() => applyPatches(newDefinition('page-1'), [{ op: 'add', path, value: 1 }])).toThrow(
      'definition invalid',
    );
  },
);
test.each([
  { op: 'move', from: '/a', path: '/b' },
  { op: 'replace', path: '', value: {} },
  { op: 'add', path: '/a~2', value: 1 },
  { op: 'remove', path: '/a', value: 1 },
])('the patch schema refuses %o', (patch) => {
  expect(patchSchema.safeParse(patch).success).toBe(false);
});

// What the service does with a change: JSON, the schema of patches, then the checked application.
const received = (patches: readonly JsonPatch[] = []) =>
  JSON.parse(JSON.stringify(patches)).map((patch: unknown) => patchSchema.parse(patch)) as JsonPatch[];
type Table = Definition['tables'][number];
const table = (id: string, rows: number, columns: number): Table => ({
  id,
  name: 'Prix',
  columns: Array.from({ length: columns }, (_, i) => ({ name: `c${i}`, kind: 'text' })),
  rows: Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => `${r}-${c}`)),
  source: 'Saisie manuelle',
  date: '2026-01-15',
});
const withTable = (rows: number, columns: number) =>
  commit(createHistory(newDefinition('page-1')), info('t0', 0), (draft) => {
    draft.tables.push(table('t', rows, columns));
  }).history;
const tableOf = (draft: Definition) => draft.tables[0] as Table;

// Mulberry32: the same sequence at each run.
const randomFrom = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
};
test.each(Array.from({ length: 40 }, (_, seed) => seed))('random edits, undos and redos, seed %i', (seed) => {
  const random = randomFrom(seed);
  const first = newDefinition('page-1');
  const initial = structuredClone(first);
  let history = createHistory(first);
  let service = structuredClone(first);
  let clock = 0;
  let count = 0;
  const someTable = (draft: Definition) => draft.tables[random(draft.tables.length || 1)];
  const some = (draft: Definition) => blocksOf(draft)[random(blocksOf(draft).length || 1)];
  const recipes: ((draft: Definition) => void)[] = [
    (draft) => {
      draft.title.text = `T${random(3)}`;
    },
    (draft) => {
      blocksOf(draft).splice(random(blocksOf(draft).length + 1), 0, kpi(`k${count}`), kpi(`l${count}`));
    },
    (draft) => {
      if (draft.tables.length === 10) draft.tables.splice(random(10), 1 + random(3));
      draft.tables.push(table(`t${count}`, 1 + random(4), 2));
    },
    (draft) => {
      blocksOf(draft).splice(random(4), 1 + random(2));
    },
    (draft) => {
      blocksOf(draft).reverse();
    },
    // A block changed, moved and followed by a removal, in one recipe.
    (draft) => {
      const blocks = blocksOf(draft);
      const block = blocks.shift();
      if (!block) return;
      block.alt = `alt ${count}`;
      blocks.pop();
      blocks.splice(random(3), 0, block);
      const other = some(draft);
      if (other) other.alt = null;
    },
    (draft) => {
      const block = some(draft);
      if (block?.type === 'kpi' && block.data.from === 'catalogue')
        Object.assign(block.data.request, {
          period: random(2) ? { kind: 'year', year: 2000 + random(9) } : undefined,
        });
    },
    (draft) => {
      const block = some(draft);
      if (block?.type === 'kpi' && block.data.from === 'catalogue') delete block.data.request.period;
    },
    (draft) => {
      const block = someTable(draft);
      if (!block) return;
      block.rows.splice(random(3), random(2), ['~/', 'x'], [null, `${count}`]);
      block.rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    },
    (draft) => {
      const block = someTable(draft);
      if (!block) return;
      block.columns.shift();
      block.columns.push({ name: 'n', kind: 'text' });
      for (const row of block.rows) row.push(row.shift() ?? null);
    },
  ];
  for (; count < 120; count++) {
    clock += random(1500);
    const action = random(10);
    const change = info(`c${count}`, clock, random(2) ? `key-${random(2)}` : undefined);
    const recipe = recipes[random(recipes.length)] as (draft: Definition) => void;
    const step = action < 6 ? commit(history, change, recipe) : (action < 8 ? undo : redo)(history, change);
    if (step.emitted) {
      const before = service;
      // The limits on the number of patches count one side only.
      expect(step.emitted.inverse.length).toBe(step.emitted.patches.length);
      service = applyPatches(service, received(step.emitted.patches));
      expect(applyPatches(service, received(step.emitted.inverse))).toEqual(before);
    }
    history = step.history;
    expect(service).toEqual(history.definition);
  }
  while (history.past.length > 0) {
    const step = undo(history, info('u', clock));
    service = applyPatches(service, received(step.emitted?.patches));
    history = step.history;
    expect(service).toEqual(history.definition);
  }
  expect(history.definition).toEqual(initial);
  while (history.future.length > 0) {
    const step = redo(history, info('r', clock));
    service = applyPatches(service, received(step.emitted?.patches));
    history = step.history;
  }
  expect(service).toEqual(history.definition);
});

test('a merged step is undone whole after a redo, even when typing goes on', () => {
  const ab = title(title(three, 'A', info('c1', 0, 'title')).history, 'AB', info('c2', 100, 'title')).history;
  const redone = redo(undo(ab, info('c3', 200)).history, info('c4', 300)).history;
  expect(redone).toEqual(ab);
  expect(undo(redone, info('c5', 400)).history.definition).toEqual(three.definition);
  const typed = title(redone, 'ABC', info('c6', 500, 'title')).history;
  const undone = undo(typed, info('c7', 600));
  expect(undone.history.definition).toEqual(three.definition);
  expect(applyPatches(typed.definition, received(undone.emitted?.patches))).toEqual(three.definition);
});
test('typing after an undo starts a new step', () => {
  const a = title(three, 'A', info('c1', 0, 'title')).history;
  const undone = undo(title(a, 'B', info('c2', 100)).history, info('c3', 200)).history;
  expect(title(undone, 'AB', info('c4', 300, 'title')).history.past.length).toBe(3);
});
test('a clock that goes back, or a date that is not one, starts a new step', () => {
  const a = title(three, 'A', info('c1', 5000, 'title')).history;
  expect(title(a, 'AB', info('c2', 5000, 'title')).history.past.length).toBe(2);
  expect(title(a, 'AB', info('c2', 4999, 'title')).history.past.length).toBe(3);
  const undated = { ...info('c2', 5100, 'title'), at: 'yesterday' };
  const after = title(a, 'AB', undated).history;
  expect(after.past.length).toBe(3);
  expect(title(after, 'ABC', info('c3', 5200, 'title')).history.past.length).toBe(4);
});
test('a recipe that throws changes nothing', () => {
  const before = structuredClone(three);
  expect(() =>
    commit(three, info('c1', 1), (draft) => {
      draft.title.text = 'lost';
      blocksOf(draft).pop();
      throw new Error('recipe failed');
    }),
  ).toThrow('recipe failed');
  expect(three).toEqual(before);
});
test('writing what is already there is not a change, and keeps what could be redone', () => {
  const undone = undo(title(three, 'A', info('c1', 1)).history, info('c2', 2)).history;
  const same: ((draft: Definition) => void)[] = [
    () => {},
    (draft) => {
      draft.title = { ...draft.title };
    },
    (draft) => {
      const { data } = blocksOf(draft)[0] as BlockOf<'kpi'>;
      Object.assign('request' in data ? data.request : {}, { period: undefined });
    },
  ];
  for (const recipe of same)
    expect(commit(undone, info('c3', 3), recipe)).toEqual({ history: undone, emitted: null });
});
test('a change never needs more patches than the service takes', () => {
  // Moving a column: thousands of cells, and rows that no longer match the columns halfway.
  const before = withTable(200, 10);
  const { history, emitted } = commit(before, info('c1', 1), (draft) => {
    const { columns, rows } = tableOf(draft);
    columns.shift();
    for (const row of rows) row.shift();
    draft.title.text = 'Neuf colonnes';
  });
  expect(emitted?.patches.map(({ path }) => path).sort()).toEqual(['/tables', '/title']);
  expect(applyPatches(before.definition, received(emitted?.patches))).toEqual(history.definition);
  const undone = undo(history, info('c2', 2));
  expect(undone.emitted?.patches.length).toBe(2);
  expect(undone.history.definition).toEqual(before.definition);
  expect(applyPatches(history.definition, received(undone.emitted?.patches))).toEqual(before.definition);
});
test('one patch over the limit, and the change is written in larger parts', () => {
  const emptyCells = (retitle: boolean) =>
    commit(withTable(MAX_PATCHES / 2, 2), info('c1', 1), (draft) => {
      for (const row of tableOf(draft).rows) row.fill(null);
      if (retitle) draft.title.text = 'A';
    }).emitted?.patches.length;
  expect(emptyCells(false)).toBe(MAX_PATCHES);
  expect(emptyCells(true)).toBe(2);
});

const nested = (depth: number) => {
  let value: unknown = 1;
  for (let i = 0; i < depth; i++) value = [value];
  return value;
};
test('the patch schema refuses a value too deep, too large or unreadable, without overflowing', () => {
  const accepts = (value: unknown, path = '/x') => patchSchema.safeParse({ op: 'add', path, value }).success;
  expect(accepts(nested(40))).toBe(true);
  expect(accepts(nested(41))).toBe(false);
  expect(accepts(nested(100_000))).toBe(false);
  expect(accepts(Array.from({ length: 50_000 }, () => 0))).toBe(true);
  expect(accepts(Array.from({ length: 50_001 }, () => 0))).toBe(false);
  expect(accepts('a\u0000')).toBe(false);
  expect(accepts(1, '/a\u0000')).toBe(false);
  expect(accepts(1, `/${'a'.repeat(499)}`)).toBe(true);
  expect(accepts(1, `/${'a'.repeat(500)}`)).toBe(false);
  expect(accepts(undefined)).toBe(false);
  // Keys too: PostgreSQL would refuse to store the patch.
  expect(accepts({ a: [{ 'b\u0000': 1 }] })).toBe(false);
  expect(accepts({ '\ud800': 1 })).toBe(false);
  expect(accepts({ 'é 😀': 1 })).toBe(true);
});
test('the largest value that a definition holds fits in a patch', () => {
  const tables = ['a', 'b', 'c', 'd'].map((id) => table(id, 500, 20));
  const patches = received([{ op: 'replace', path: '/tables', value: tables }]);
  expect(applyPatches(newDefinition('page-1'), patches).tables).toEqual(tables);
});
test('patches that move a huge array again and again stay cheap', () => {
  const value = Array.from({ length: 49_000 }, () => 0);
  const patches: JsonPatch[] = [{ op: 'add', path: '/x', value }];
  for (let i = 0; i < 499; i++)
    patches.push(i % 2 ? { op: 'add', path: '/x/0', value: 1 } : { op: 'remove', path: '/x/0' });
  const start = performance.now();
  expect(() => applyPatches(newDefinition('page-1'), patches)).toThrow('definition invalid');
  // About 15 s through the proxies of Immer.
  expect(performance.now() - start).toBeLessThan(1000);
});
test('__proto__ inside a value pollutes nothing', () => {
  const text = JSON.stringify({ op: 'add', path: '/pages/0/blocks/0', value: kpi('d') });
  const patch = JSON.parse(text.replace('"value":{', '"value":{"__proto__":{"polluted":1},'));
  expect(Object.keys(patch.value)).toContain('__proto__');
  expect(() => applyPatches(three.definition, [patch])).toThrow('Unrecognized key: "__proto__"');
  const onRoot: JsonPatch = { op: 'add', path: '/__proto__', value: { polluted: 1 } };
  expect(() => applyPatches(three.definition, [onRoot])).toThrow('unknown path');
  // The patch schema drops the key: what is stored is what is applied.
  const block = blocksOf(applyPatches(three.definition, [patchSchema.parse(patch)]))[0];
  expect(block).toEqual(kpi('d'));
  expect(Object.getPrototypeOf(block)).toBe(Object.prototype);
  expect(({} as Record<string, unknown>).polluted).toBe(undefined);
});
test('applying patches changes neither the definition nor the patches, and freezes nothing', () => {
  const base = structuredClone(three.definition);
  const patches = received([
    { op: 'add', path: '/pages/0/blocks/3', value: JSON.parse(JSON.stringify(kpi('d'))) },
    { op: 'replace', path: '/pages/0/blocks/3/id', value: 'e' },
    { op: 'replace', path: '/title/text', value: 'A' },
  ]);
  const copy = structuredClone(patches);
  applyPatches(base, patches);
  expect(base).toEqual(three.definition);
  expect(patches).toEqual(copy);
  expect([base, base.pages, patches[0]].some(Object.isFrozen)).toBe(false);
});
test('an addition in the middle of an array shifts the rest', () => {
  const value = JSON.parse(JSON.stringify(kpi('d')));
  const next = applyPatches(three.definition, [{ op: 'add', path: '/pages/0/blocks/1', value }]);
  expect(blocksOf(next).map(({ id }) => id)).toEqual(['a', 'd', 'b', 'c']);
});
test('a path of several megabytes is refused, not read', () => {
  const path = '/a'.repeat(4_000_000);
  expect(patchSchema.safeParse({ op: 'remove', path }).success).toBe(false);
});
test.each<JsonPatch>([
  { op: 'replace', path: '/schemaVersion', value: 1 },
  { op: 'replace', path: '/schemaVersion', value: 0 },
  { op: 'remove', path: '/schemaVersion' },
  { op: 'add', path: '/schemaVersion/x', value: 1 },
])('no patch writes the version of the schema: $op $path $value', (patch) => {
  expect(() => applyPatches(three.definition, [patch])).toThrow(
    `definition invalid at ${patch.path}: the schema version is not editable`,
  );
});
test('a refusal names the patch at fault', () => {
  const patches: JsonPatch[] = [
    { op: 'replace', path: '/title/text', value: 'A' },
    { op: 'remove', path: '/title/text/x' },
  ];
  expect(() => applyPatches(three.definition, patches)).toThrow(
    'definition invalid at /title/text/x: unknown path',
  );
  expect(() => applyPatches(three.definition, [{ op: 'add', path: '', value: 1 }])).toThrow('unknown path');
});
test('escapes the pointers that a key needs', () => {
  const path = '/a~1b~0c~01';
  const patches: JsonPatch[] = [
    { op: 'add', path, value: 1 },
    { op: 'remove', path },
  ];
  expect(applyPatches(three.definition, patches)).toEqual(three.definition);
  expect(() => applyPatches(three.definition, patches.slice(0, 1))).toThrow('"a/b~c~1"');
  const { patches: written } = edit(three.definition, (draft) => {
    Object.assign(draft, { 'a/b~c~1': 1 });
  });
  expect(written).toEqual(patches.slice(0, 1));
});
