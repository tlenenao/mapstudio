import { newMapBlock } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { COMMANDS, commandsFor, type PaletteContext } from './commands.ts';
import { removeBlocks } from './placement.ts';
import { createEditorStore } from './store.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

function setup() {
  let ids = 0;
  const store = createEditorStore(definitionOf(textBlock('a', 'main', 0), textBlock('b', 'main', 1)), {
    now: () => '2026-01-01T00:00:00.000Z',
    newId: () => `id-${ids++}`,
    author: { kind: 'person', name: 'Amber' },
    onChange: () => {},
  });
  const context: PaletteContext = {
    store,
    run: vi.fn(),
    zoom: vi.fn(),
    openExport: vi.fn(),
    openPreview: vi.fn(),
    many: null,
    announce: vi.fn(),
  };
  const found = (typed: string) => commandsFor(typed, context).map(({ id }) => id);
  return { store, context, found };
}

test('one shortcut for each command, and one identifier', () => {
  const keys = COMMANDS.flatMap(({ keys }) => keys ?? []);
  expect(new Set(keys).size).toBe(keys.length);
  expect(new Set(COMMANDS.map(({ id }) => id)).size).toBe(COMMANDS.length);
});
test('only what can be done now is offered', () => {
  const { store, context, found } = setup();
  const always = ['zoom-in', 'zoom-out', 'zoom-actual', 'zoom-fit'];
  expect(found('')).toEqual([...always, 'preview', 'export']);
  store.getState().select(['a']);
  expect(found('')).toEqual(['delete', 'deselect', ...always, 'export-block', 'preview', 'export']);
  store.getState().change('supprimer', (draft) => removeBlocks(draft, ['a']));
  expect(found('')).toEqual(['undo', ...always, 'preview', 'export']);
  store.getState().undo();
  expect(found('')).toEqual(['redo', ...always, 'preview', 'export']);
  store.getState().setReadOnly(true);
  expect(commandsFor('', { ...context, openExport: undefined }).map(({ id }) => id)).toEqual([
    ...always,
    'preview',
  ]);
});
test('a detached block is stacked, turned and put back; a map is not turned', () => {
  const { store, found } = setup();
  store.getState().change('ajout', (draft) => {
    const map = { ...newMapBlock('m', freeBlock('m', 0, 0).placement, 'a'.repeat(32)) };
    draft.pages[0]?.blocks.push(freeBlock('f', 10, 20), map);
  });
  store.getState().select(['a']);
  expect(found('rang')).toEqual([]);
  store.getState().select(['f']);
  expect(found('tout')).toEqual(['front', 'back']);
  expect(found('tourner')).toEqual(['turn-right', 'turn-left']);
  store.getState().select(['m']);
  expect(found('rang')).toEqual(['forward', 'backward']);
  expect(found('grille')).toEqual(['attach']);
  expect(found('tourner')).toEqual([]);
});
test('a block of another page is found on that page', () => {
  const { store, context, found } = setup();
  store.getState().change('page', (draft) => {
    draft.pages.push({ id: 'page-2', grid: null, blocks: [textBlock('c', 'main', 0)] });
  });
  store.getState().setPage(1);
  store.getState().select(['c']);
  expect(found('')).toEqual(expect.arrayContaining(['delete', 'deselect', 'export-block']));
  COMMANDS.find(({ id }) => id === 'export-block')?.run(context);
  expect(context.openExport).toHaveBeenCalledWith('c');
});
test('every word, in any order, without accents nor capitals', () => {
  const { store, found } = setup();
  store.getState().select(['a']);
  for (const typed of ['bloc supprimer', 'SUPPRIMER  bloc', 'supprimér'])
    expect(found(typed)).toEqual(['delete']);
  expect(found('deselect')).toEqual(['deselect']);
  expect(found('ce graphique en courbe')).toEqual([]);
});
test('each one does what it says', () => {
  const { store, context } = setup();
  store.getState().select(['b']);
  for (const command of COMMANDS) command.run(context);
  expect(vi.mocked(context.run).mock.calls.map(([{ kind }]) => kind)).toEqual([
    ...['undo', 'redo', 'delete', 'deselect', 'stack', 'stack', 'stack', 'stack', 'turn', 'turn', 'attach'],
  ]);
  expect(vi.mocked(context.zoom).mock.calls).toEqual([['in'], ['out'], ['actual'], ['fit']]);
  expect(vi.mocked(context.openExport as () => void).mock.calls).toEqual([['b'], []]);
  expect(context.openPreview).toHaveBeenCalledOnce();
});

test('several blocks have the commands of all, and those of the advanced mode only in it', async () => {
  const { store, context, found } = setup();
  store.getState().select(['a', 'b']);
  expect(found('bloc')).toEqual(['delete', 'deselect']);
  context.many = await import('./ManyLayer.tsx');
  expect(found('')).toEqual(expect.arrayContaining(['select-all', 'duplicate', 'copy', 'copy-style']));
  expect(found('style')).toEqual(['copy-style']);
  store.getState().select(['a']);
  COMMANDS.find(({ id }) => id === 'copy-style')?.run(context);
  expect(found('style')).toEqual(['copy-style', 'apply-style']);
  store.getState().setReadOnly(true);
  expect(found('')).not.toContain('duplicate');
});
