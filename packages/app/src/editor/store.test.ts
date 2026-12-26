import type { Change, Definition } from '@mapstudio/core';
import { pageOf } from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { addPage } from './pages.ts';
import { moveFreeBlock, removeBlocks } from './placement.ts';
import { createEditorStore } from './store.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const start = definitionOf(textBlock('a', 'main', 0), textBlock('b', 'main', 1), freeBlock('f', 10, 10));

function setup() {
  const changes: Change[] = [];
  let count = 0;
  const store = createEditorStore(start, {
    now: () => '2026-01-15T09:00:00.000Z',
    newId: () => `change-${++count}`,
    author: { kind: 'person', name: 'Amber' },
    onChange: (change) => changes.push(change),
  });
  const ids = () => pageOf(store.getState().history.definition).blocks.map(({ id }) => id);
  return { store, changes, ids };
}
const drop = (draft: Definition) => removeBlocks(draft, ['a']);

describe('createEditorStore', () => {
  it('emits every change, undo and redo included', () => {
    const { store, changes, ids } = setup();
    store.getState().change('supprimer un bloc', drop);
    expect(ids()).toEqual(['b', 'f']);
    store.getState().undo();
    expect(ids()).toEqual(['a', 'b', 'f']);
    store.getState().redo();
    expect(ids()).toEqual(['b', 'f']);
    expect(changes.map(({ id, label }) => [id, label])).toEqual([
      ['change-1', 'supprimer un bloc'],
      ['change-2', 'Annuler : supprimer un bloc'],
      ['change-3', 'Rétablir : supprimer un bloc'],
    ]);
    expect(changes[0]).toMatchObject({ at: '2026-01-15T09:00:00.000Z', author: { name: 'Amber' } });
  });
  it('signs what the assistant proposed, and what the person then undoes', () => {
    const { store, changes } = setup();
    store.getState().change('Changer le graphique', drop, undefined, { kind: 'assistant' });
    expect(store.getState().history.past.at(-1)?.author).toEqual({ kind: 'assistant' });
    store.getState().undo();
    store.getState().redo();
    store.getState().change('déplacer', (d) => moveFreeBlock(d, 'f', 11, 10));
    expect(changes.map(({ author }) => author.kind)).toEqual(['assistant', 'person', 'person', 'person']);
  });
  it('never merges two authors into one step', () => {
    const { store } = setup();
    const move = (x: number) => (d: Definition) => moveFreeBlock(d, 'f', x, 10);
    store.getState().change('déplacer', move(11), 'move-f');
    store.getState().change('déplacer', move(12), 'move-f', { kind: 'assistant' });
    store.getState().change('déplacer', move(13), 'move-f');
    expect(store.getState().history.past).toHaveLength(3);
  });
  it('is already up to date when it emits', () => {
    const seen: number[] = [];
    const store = createEditorStore(start, {
      now: () => '',
      newId: () => 'x',
      author: { kind: 'assistant' },
      onChange: () => seen.push(pageOf(store.getState().history.definition).blocks.length),
    });
    store.getState().change('supprimer', drop);
    expect(seen).toEqual([2]);
  });
  it('emits nothing when nothing changes', () => {
    const { store, changes } = setup();
    const before = store.getState();
    store.getState().change('rien', () => {});
    store.getState().undo();
    store.getState().redo();
    expect(changes).toEqual([]);
    expect(store.getState()).toBe(before);
  });
  it('merges quick changes of the same key into one step', () => {
    const { store, changes } = setup();
    for (const x of [11, 12, 13])
      store.getState().change('déplacer', (d) => moveFreeBlock(d, 'f', x, 10), 'move-f');
    expect(changes).toHaveLength(3);
    expect(store.getState().history.past).toHaveLength(1);
  });
  it('selects only blocks that exist, and forgets the removed ones', () => {
    const { store } = setup();
    store.getState().select(['a', 'constructor', 'b']);
    expect(store.getState().selection).toEqual(['a', 'b']);
    store.getState().change('supprimer', drop);
    expect(store.getState().selection).toEqual(['b']);
    // An undone insertion removes a block too.
    store.getState().undo();
    store.getState().select(['a']);
    store.getState().redo();
    expect(store.getState().selection).toEqual([]);
  });
  it('keeps the same selection when no block of it goes away', () => {
    const { store } = setup();
    store.getState().select(['b']);
    const { selection } = store.getState();
    store.getState().change('supprimer', drop);
    store.getState().select(['b']);
    expect(store.getState().selection).toBe(selection);
  });
  it('edits a selected block, until it is no longer selected, there or writable', () => {
    const { store } = setup();
    const { edit, select, setReadOnly, change, undo, redo } = store.getState();
    const editing = () => store.getState().editing;
    edit('a');
    expect(editing()).toBeNull();
    const start = () => {
      select(['a']);
      edit('a');
      expect(editing()).toBe('a');
    };
    start();
    change('déplacer', (draft) => moveFreeBlock(draft, 'f', 1, 1));
    select(['a']);
    expect(editing()).toBe('a');
    edit(null);
    expect(editing()).toBeNull();
    start();
    select(['b']);
    expect(editing()).toBeNull();
    change('supprimer', drop);
    undo();
    start();
    redo();
    expect(editing()).toBeNull();
    undo();
    start();
    setReadOnly(true);
    expect(editing()).toBeNull();
    edit('a');
    setReadOnly(false);
    expect(editing()).toBeNull();
  });
  it('under a proposal, lets the assistant alone write', () => {
    const { store, ids } = setup();
    const { change, select, edit, undo, redo, setHeld } = store.getState();
    const all = ids();
    select(['a']);
    edit('a');
    setHeld(true);
    expect(store.getState().editing).toBeNull();
    select([]);
    edit('a');
    expect([ids(), store.getState().selection, store.getState().editing]).toEqual([all, ['a'], null]);
    change('supprimer', drop, undefined, { kind: 'assistant' });
    const left = ids();
    expect(left).not.toEqual(all);
    undo();
    expect(ids()).toEqual(left);
    setHeld(false);
    undo();
    setHeld(true);
    redo();
    expect(ids()).toEqual(all);
  });
  it('keeps what ends under a proposal, such as an image being sent, and writes it afterwards', () => {
    const { store, changes, ids } = setup();
    const { change, setHeld, release } = store.getState();
    const without = (id: string) => (draft: Definition) => removeBlocks(draft, [id]);
    setHeld(true);
    change('supprimer', drop);
    // A limit is told at once to who asks.
    const wrong = (draft: Definition) => void Object.assign(draft, { title: 3 });
    expect(() => change('casser', wrong)).toThrow();
    expect(changes).toEqual([]);
    change('proposer', without('f'), undefined, { kind: 'assistant' });
    expect(ids()).toEqual(['a', 'b']);
    expect(setHeld(false)).toBe(true);
    expect(ids()).toEqual(['b']);
    expect(changes.map(({ author }) => author.kind)).toEqual(['assistant', 'person']);
    // Once only, and before the page goes away.
    setHeld(true);
    change('supprimer', without('b'));
    release();
    expect(ids()).toEqual([]);
    setHeld(false);
    expect(changes).toHaveLength(3);
  });
  it('says when what it kept no longer fits', () => {
    const { store, ids } = setup();
    const { change, setHeld } = store.getState();
    setHeld(true);
    change('ajouter', (draft) => {
      if (pageOf(draft).blocks.length < 3) throw new Error('no room');
      removeBlocks(draft, ['b']);
    });
    change('proposer', drop, undefined, { kind: 'assistant' });
    expect(setHeld(false)).toBe(false);
    expect(ids()).toEqual(['b', 'f']);
    expect(setHeld(false)).toBe(true);
  });
  it('changes nothing in read-only mode, by undo and redo either', () => {
    const { store, changes, ids } = setup();
    store.getState().change('supprimer', drop);
    store.getState().change('supprimer', (draft) => removeBlocks(draft, ['b']));
    store.getState().undo();
    changes.length = 0;
    store.getState().setReadOnly(true);
    store.getState().change('supprimer', (draft) => removeBlocks(draft, ['f']));
    store.getState().undo();
    store.getState().redo();
    expect(ids()).toEqual(['b', 'f']);
    expect(changes).toEqual([]);
    store.getState().setReadOnly(false);
    store.getState().undo();
    expect(ids()).toEqual(['a', 'b', 'f']);
  });
  it('throws and changes nothing when the schema refuses the result', () => {
    const { store, changes } = setup();
    const before = store.getState();
    expect(() =>
      store.getState().change('casser', (draft) => {
        draft.export.bleed = 99;
      }),
    ).toThrow('invalid');
    expect(store.getState()).toBe(before);
    expect(changes).toEqual([]);
  });
});

describe('the page shown', () => {
  const three: Definition = {
    ...start,
    pages: [
      { id: 'p1', grid: null, blocks: [textBlock('a', 'main', 0)] },
      { id: 'p2', grid: null, blocks: [] },
      { id: 'p3', grid: null, blocks: [textBlock('c', 'main', 0)] },
    ],
  };
  const setup = () =>
    createEditorStore(three, {
      ...{ now: () => '2026-01-15T09:00:00.000Z', newId: () => 'change' },
      ...{ author: { kind: 'person', name: '' }, onChange: () => {} },
    });
  it('holds the selection, and is that of the block chosen', () => {
    const store = setup();
    store.getState().select(['a']);
    store.getState().edit('a');
    store.getState().setPage(2);
    expect(store.getState()).toMatchObject({ page: 2, selection: [], editing: null });
    store.getState().select(['a', 'c']);
    expect(store.getState()).toMatchObject({ page: 0, selection: ['a'] });
    store.getState().setPage(3);
    expect(store.getState().page).toBe(0);
  });
  it('is that of the change undone, or done again', () => {
    const store = setup();
    store.getState().change('supprimer', (draft) => removeBlocks(draft, ['a']));
    store.getState().setPage(2);
    store.getState().undo();
    expect(store.getState().page).toBe(0);
    store.getState().setPage(1);
    store.getState().redo();
    expect(store.getState().page).toBe(0);
  });
  it('is the one added, then the next one when it goes', () => {
    const store = setup();
    store.getState().change('ajouter', (draft) => addPage(draft, 0, 'n'));
    expect(store.getState().page).toBe(1);
    store.getState().undo();
    expect(store.getState().page).toBe(1);
    expect(store.getState().history.definition.pages[1]?.id).toBe('p2');
  });
});
