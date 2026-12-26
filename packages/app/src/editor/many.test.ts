import type { Block, Rect } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { pageRecipes } from '../panel/recipes.ts';
import { blockOf } from './announce.ts';
import { clipOf } from './clipboard.ts';
import { runCommand } from './keyboard.ts';
import * as many from './many.ts';
import { hasWideGroup } from './placement.ts';
import { createEditorStore } from './store.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const assets = { read: vi.fn(), add: vi.fn() };
vi.mock('../page/assets.ts', () => ({ assetsOf: () => assets }));

function setup(blocks: Block[], ids: string[]) {
  let next = 0;
  const store = createEditorStore(definitionOf(...blocks), {
    now: () => '2026-01-01T00:00:00.000Z',
    newId: () => `id-${next++}`,
    author: { kind: 'person', name: 'Amber' },
    onChange: () => {},
  });
  store.getState().setAdvanced(true);
  store.getState().select(ids);
  const announce = vi.fn();
  const rect = (id: string): Rect => {
    const placement = blockOf(store.getState().history.definition, id)?.placement;
    if (placement?.mode !== 'free') throw new Error(`${id} is in the grid`);
    return placement.rect;
  };
  return {
    ...{ store, announce, rect, writing: { store, announce } },
    steps: () => store.getState().history.past.length,
    blocks: () => store.getState().history.definition.pages[0]?.blocks.map(({ id }) => id),
    run: (command: Parameters<typeof runCommand>[0]) =>
      runCommand(command, {
        ...{ store, announce, free: null, many, focus: () => {} },
        shown: { definition: store.getState().history.definition, layout: {} as never },
      }),
  };
}
const three = [freeBlock('a', 20, 20), freeBlock('b', 70.13, 31, 1), freeBlock('c', 150, 60, 2)];
const right = { kind: 'move', dx: 1, dy: 0, far: true } as const;

test('three blocks move together, as far as the first that meets the edge, in one step', () => {
  const { run, rect, steps, announce } = setup([...three, textBlock('t', 'main', 0)], ['a', 'b', 'c', 't']);
  run(right);
  expect([rect('a').x, rect('b').x, rect('c').x]).toEqual([30, 80.13, 160]);
  expect(announce).toHaveBeenLastCalledWith('3 blocs déplacés. 1 bloc de la grille reste à sa place');
  for (let i = 0; i < 9; i++) run(right);
  // Half of the last one stays on the page.
  expect(rect('c').x).toBe(190);
  expect(rect('b').x - rect('a').x).toBeCloseTo(50.13, 2);
  // The same clock: a key held down.
  expect(steps()).toBe(1);
});

test('the gesture keeps the spaces, aligns the box around them all, and moves nothing of the grid', () => {
  const { writing, rect, steps, announce, store } = setup(three, ['a', 'b', 'c']);
  const snapTo = vi.fn(() => ({ dx: 0.4, dy: 0, marks: [] }));
  const step = many.moveStep(writing, 'b', rect('b'), { x: 10, y: 0 }, snapTo);
  expect(snapTo).toHaveBeenCalledWith({ x: 30, y: 20, width: 170, height: 60 }, ['a', 'b', 'c']);
  expect(step.at.x).toBeCloseTo(80.53, 2);
  expect(steps()).toBe(0);
  step.write();
  expect(rect('c').x - rect('a').x).toBeCloseTo(130, 2);
  expect(steps()).toBe(1);

  const grid = setup([textBlock('s', 'main', 0), textBlock('t', 'main', 1)], ['s', 't']);
  const from = { x: 0, y: 0, width: 10, height: 10 };
  const none = many.moveStep(grid.writing, 's', from, { x: 10, y: 0 }, snapTo);
  expect(none.at).toEqual(from);
  none.write();
  expect(grid.steps()).toBe(0);
  expect(grid.announce).toHaveBeenLastCalledWith(expect.stringContaining('un par un'));
  expect(announce).toHaveBeenLastCalledWith('3 blocs déplacés');
  expect(store.getState().selection).toHaveLength(3);
});

test('deleting several is one step, and they are neither resized nor turned together', () => {
  const { run, blocks, steps, announce, store } = setup(three, ['a', 'c']);
  run({ kind: 'resize', dx: 1, dy: 0 });
  run({ kind: 'turn', by: 15 });
  expect(steps()).toBe(0);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('sélectionnez-en un seul'));
  run({ kind: 'delete' });
  expect(blocks()).toEqual(['b']);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('2 blocs supprimés'));
  store.getState().undo();
  expect(blocks()).toEqual(['a', 'b', 'c']);
  expect(steps()).toBe(0);
});

test('aligns and shares out those out of the grid, one step each', () => {
  const { writing, rect, steps } = setup(three, ['a', 'b', 'c']);
  many.distributeMany(writing, 'x');
  expect([rect('a').x, rect('b').x, rect('c').x]).toEqual([20, 85, 150]);
  many.alignMany(writing, 'top');
  expect([rect('a').y, rect('b').y, rect('c').y]).toEqual([20, 20, 20]);
  expect(steps()).toBe(2);
});

test('all starts from where the blocks are seen, not from where they were written on a larger page', () => {
  // On the page of 210 mm, half of `far` is brought back.
  const far = [freeBlock('near', 100, 20), freeBlock('far', 390, 60, 1)];
  const moved = setup(far, ['near', 'far']);
  moved.run({ kind: 'move', dx: -1, dy: 0, far: true });
  const seen = 190;
  expect([moved.rect('near').x, moved.rect('far').x]).toEqual([90, seen - 10]);
  const dragged = setup(far, ['near', 'far']);
  const snapTo = () => ({ dx: 0, dy: 0, marks: [] });
  many.moveStep(dragged.writing, 'near', dragged.rect('near'), { x: -20, y: 0 }, snapTo).write();
  expect(dragged.rect('far').x).toBe(seen - 20);
  const aligned = setup(far, ['near', 'far']);
  many.alignMany(aligned.writing, 'right');
  expect(aligned.rect('near').x).toBe(seen);
  const twice = setup([freeBlock('left', -90, 20)], ['left']);
  many.duplicate(twice.writing);
  const [copy] = twice.store.getState().selection;
  expect(twice.rect(copy as string).x).toBe(-15);
});

test('what cannot be read is told, and so is what was cut from a long text', async () => {
  const { writing, steps, announce } = setup(three, []);
  await many.pasteFrom(writing, '{"version":5,"blocks":"no"}', 'words', undefined);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('ne peut pas être collé'));
  await many.pasteFrom(writing, '', '  ', undefined);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('ne peut pas être collé'));
  expect(steps()).toBe(0);
  await many.pasteFrom(writing, '', 'a\n'.repeat(101), undefined);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('100 premières lignes'));
  await many.pasteFrom(writing, '', 'a\n'.repeat(100), undefined);
  expect(announce).toHaveBeenLastCalledWith('Bloc collé');
});

test('duplicates are selected; a full page refuses them, and hostile blocks write nothing', async () => {
  const { writing, blocks, store, steps, announce } = setup(three, ['a', 'b']);
  many.duplicate(writing);
  expect(blocks()).toHaveLength(5);
  expect(store.getState().selection).toEqual(blocks()?.slice(3));
  await many.pasteFrom(writing, '{"version":4,"blocks":"no"}', 'words', undefined);
  expect(steps()).toBe(1);
  await many.pasteFrom(writing, '', 'Deux mots', undefined);
  expect(blocks()).toHaveLength(6);
  const full = setup(
    Array.from({ length: 200 }, (_, i) => freeBlock(`f-${i}`, 20, 20)),
    ['f-0'],
  );
  many.duplicate(full.writing);
  expect(full.blocks()).toHaveLength(200);
  expect(full.announce).toHaveBeenLastCalledWith(expect.stringContaining('200 blocs au plus'));
  store.getState().setReadOnly(true);
  many.duplicate(writing);
  expect(blocks()).toHaveLength(6);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('Lecture seule'));
});

test('an image of another infographic is kept in the name of who pastes it, or arrives empty, and it is said', async () => {
  const { writing, store, announce } = setup([], []);
  const image: Block = {
    ...{
      id: 'i',
      type: 'image',
      mode: 'locked',
      alt: 'Un atelier',
      group: null,
      asset: 'theirs',
      tone: 'original',
    },
    ...{ crop: { x: 0, y: 0, width: 1, height: 1 }, placement: freeBlock('i', 10, 10).placement },
  };
  const clip = JSON.stringify(clipOf(definitionOf(image), ['i'], 'page-of-amber'));
  const auth = { freshToken: vi.fn(), refresh: vi.fn() };
  const here = { id: 'page-here', auth };
  assets.read.mockResolvedValueOnce('bytes');
  assets.add.mockResolvedValueOnce({ id: 'mine' });
  await many.pasteFrom(writing, clip, '', here);
  expect(assets.read).toHaveBeenCalledWith('theirs', 'page-of-amber');
  expect(assets.add).toHaveBeenCalledWith('bytes');
  assets.read.mockRejectedValueOnce(new Error('not found'));
  await many.pasteFrom(writing, clip, '', here);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('choisissez-la de nouveau'));
  const found = store.getState().history.definition.pages[0]?.blocks;
  expect(found?.map((block) => block.type === 'image' && block.asset)).toEqual(['mine', null]);
});

test('a group is selected as one, takes in another block, and is undone in one step', () => {
  const { writing, store, steps, announce } = setup([...three, textBlock('t', 'main', 0)], ['a', 'b']);
  const { getState } = store;
  const groups = () => getState().history.definition.pages[0]?.blocks.map(({ group }) => group);
  many.groupMany(writing);
  expect(announce).toHaveBeenLastCalledWith('2 blocs groupés');
  expect(many.mayGroup(writing)).toBe(false);
  many.selectMany(writing, ['c']);
  many.groupMany(writing);
  expect(steps()).toBe(1);
  many.toggle(writing, 'a');
  expect(getState().selection).toEqual(['c', 'a', 'b']);
  many.toggle(writing, 'b');
  expect(getState().selection).toEqual(['c']);
  many.toggle(writing, 'b');
  many.groupMany(writing);
  const [a, b, c, t] = groups() ?? [];
  expect(a).toBeTruthy();
  expect([b, c, t]).toEqual([a, a, null]);
  many.selectOnly(writing, ['b']);
  expect(getState().selection).toEqual(['b']);
  many.selectMany(writing, ['b']);
  many.ungroupMany(writing);
  expect(groups()).toEqual([null, null, null, null]);
  getState().undo();
  expect(groups()).toEqual([a, a, a, null]);
  getState().setReadOnly(true);
  many.ungroupMany(writing);
  expect(groups()).toEqual([a, a, a, null]);
});

test('the copy of a group is another group, and that of one of its blocks is in none', () => {
  const { writing, store } = setup(three, ['a', 'b']);
  const groupOf = (id: string) => blockOf(store.getState().history.definition, id)?.group;
  many.groupMany(writing);
  many.duplicate(writing);
  const [one, two] = store.getState().selection.map(groupOf);
  expect(one).toBeTruthy();
  expect(two).toBe(one);
  expect(one).not.toBe(groupOf('a'));
  many.selectOnly(writing, ['a']);
  many.duplicate(writing);
  expect(store.getState().selection.map(groupOf)).toEqual([null]);
});

test('the palette pastes the blocks copied last, or the words copied since elsewhere', async () => {
  const { writing, store, announce } = setup(three, ['a']);
  const readText = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { readText } });
  const clip = clipOf(store.getState().history.definition, ['a'], null);
  many.keep(JSON.stringify(clip), 'un\ndeux');
  const last = () => blockOf(store.getState().history.definition, store.getState().selection[0] ?? '')?.type;
  readText.mockResolvedValue('un\r\ndeux');
  await many.pasteKept(writing, undefined);
  expect(last()).toBe(three[0]?.type);
  readText.mockResolvedValue('autre');
  await many.pasteKept(writing, undefined);
  expect(last()).toBe('text');
  readText.mockRejectedValue(new Error('denied'));
  await many.pasteKept(writing, undefined);
  expect(announce).toHaveBeenLastCalledWith('Le navigateur a refusé la lecture. Appuyez sur Ctrl+V.');
  vi.unstubAllGlobals();
});

const inGroup = (block: Block, group = 'g'): Block => ({ ...block, group });
const pair = [inGroup(three[0] as Block), inGroup(three[1] as Block), three[2] as Block];

test('whatever brings the selection to a block of a group brings the whole of it', () => {
  const { store, run, rect, announce, blocks } = setup(pair, ['c']);
  const selected = () => store.getState().selection;
  run({ kind: 'delete' });
  expect(selected()).toEqual(['a', 'b']);
  expect(announce.mock.lastCall?.[0]).toContain('Groupe de 2 blocs sélectionné');
  run(right);
  expect([rect('a').x, rect('b').x]).toEqual([30, 80.13]);
  run({ kind: 'undo' });
  run({ kind: 'undo' });
  expect(blocks()).toHaveLength(3);
  store.getState().select(['b']);
  expect(selected()).toEqual(['a', 'b']);
});

test('after a copy is undone, the arrow moves the whole group', () => {
  const { writing, store, run, rect } = setup(pair.slice(0, 2), ['a']);
  many.duplicate(writing);
  run({ kind: 'undo' });
  expect(store.getState().selection).toEqual(['a', 'b']);
  run(right);
  expect([rect('a').x, rect('b').x]).toEqual([30, 80.13]);
});

test('one taken alone stays alone, until it is of another group', () => {
  const { writing, store, run } = setup(pair, []);
  const selected = () => store.getState().selection;
  many.selectOnly(writing, ['a']);
  run(right);
  run({ kind: 'undo' });
  expect(selected()).toEqual(['a']);
  many.selectMany(writing, ['a', 'c']);
  many.groupMany(writing);
  many.selectOnly(writing, ['c']);
  run({ kind: 'delete' });
  expect(selected()).toEqual(['a', 'b']);
  // It comes back in the group that was selected.
  run({ kind: 'undo' });
  expect(selected()).toEqual(['a', 'b', 'c']);
});

test('the mode that opens on a block of a group takes the group', () => {
  const { store } = setup(pair, []);
  store.getState().setAdvanced(false);
  store.getState().select(['a']);
  expect(store.getState().selection).toEqual(['a']);
  store.getState().setAdvanced(true);
  expect(store.getState().selection).toEqual(['a', 'b']);
});

test('a group of a single block is undone in the same step', () => {
  const { writing, store, run, steps } = setup(pair, []);
  const groups = () => store.getState().history.definition.pages[0]?.blocks.map(({ group }) => group);
  many.selectOnly(writing, ['a']);
  run({ kind: 'delete' });
  expect(groups()).toEqual([null, null]);
  expect(steps()).toBe(1);
  run({ kind: 'undo' });
  expect(groups()).toEqual(['g', 'g', null]);
  many.selectOnly(writing, ['a']);
  many.ungroupMany(writing);
  expect(groups()).toEqual([null, null, null]);
});

test('a group is told as one, and two of them as blocks', () => {
  const { writing, announce } = setup([...pair, inGroup(freeBlock('d', 5, 5), 'h')], []);
  many.selectMany(writing, ['a']);
  expect(announce).toHaveBeenLastCalledWith('Groupe de 2 blocs sélectionné');
  many.selectMany(writing, ['a', 'c']);
  expect(announce).toHaveBeenLastCalledWith('3 blocs sélectionnés');
});

test('a group comes back whole on a smaller page, unless it is larger than it', () => {
  const far = [freeBlock('a', 300, 30), freeBlock('b', 350, 60)].map((block) => inGroup(block));
  const { store, rect } = setup([...far, freeBlock('c', 300, 90)], []);
  const { change } = store.getState();
  change('format', pageRecipes.format('a4-portrait'));
  expect([rect('a').x, rect('b').x]).toEqual([140, 190]);
  // A block alone is shown at the edge, and keeps its place for a larger page.
  expect(rect('c').x).toBe(300);
  change('place', (draft) => {
    const placement = draft.pages[0]?.blocks[0]?.placement;
    if (placement?.mode === 'free') placement.rect.x = -250;
  });
  const { definition } = store.getState().history;
  change('format', pageRecipes.format('square'));
  expect([rect('a').x, rect('b').x]).toEqual([-250, 190]);
  expect(hasWideGroup(definition, definition.pages[0]?.blocks ?? [])).toBe(true);
});

test('a group pasted at the edge keeps its spaces, or tells that it cannot', async () => {
  const { writing, store, rect, announce } = setup(
    [inGroup(freeBlock('a', 150, 20)), inGroup(freeBlock('b', 188, 20))],
    ['a'],
  );
  many.duplicate(writing);
  const [a = '', b = ''] = store.getState().selection;
  expect(rect(b).x).toBe(190);
  expect(rect(a).x).toBe(152);
  const clip = clipOf(store.getState().history.definition, ['a', 'b'], null);
  const placement = clip.blocks[0]?.placement;
  if (placement?.mode === 'free') placement.rect.x = -250;
  await many.pasteFrom(writing, JSON.stringify(clip), '', undefined);
  expect(announce.mock.lastCall?.[0]).toContain('plus grand que la page');
});

test('out of the advanced mode, a block of a group moves alone, and it is told', () => {
  const { store, run, rect, announce } = setup(pair, []);
  store.getState().setAdvanced(false);
  store.getState().select(['a']);
  run(right);
  expect([rect('a').x, rect('b').x]).toEqual([30, 70.13]);
  expect(announce.mock.lastCall?.[0]).toContain('seul lui a bougé');
  store.getState().setAdvanced(true);
  many.selectOnly({ store, announce }, ['a']);
  run(right);
  expect(announce.mock.lastCall?.[0]).not.toContain('seul lui a bougé');
});
