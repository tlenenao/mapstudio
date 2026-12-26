import {
  type Block,
  type Definition,
  EVEN_GRID,
  layoutPage,
  newMapBlock,
  pageOf,
  type Rect,
} from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { blockOf } from './announce.ts';
import { attachBlock, detachBlock, type Keys, runFree, setFree, stepOf } from './free.ts';
import type { FreeCommand } from './keyboard.ts';
import { createEditorStore } from './store.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const map: Block = { ...newMapBlock('m', freeBlock('m', 60, 60, 1).placement, 'a'.repeat(32)) };
const layoutOf = (definition: Definition) =>
  layoutPage(pageOf(definition), EVEN_GRID, 'a4-portrait', 'standard', () => 0);
function setup(...blocks: Block[]) {
  let ids = 0;
  const store = createEditorStore(definitionOf(...blocks), {
    now: () => '2026-01-01T00:00:00.000Z',
    newId: () => `id-${ids++}`,
    author: { kind: 'person', name: 'Amber' },
    onChange: () => {},
  });
  const announce = vi.fn();
  const definition = () => store.getState().history.definition;
  const placement = (id: string) => blockOf(definition(), id)?.placement;
  const free = (id: string) => {
    const found = placement(id);
    if (found?.mode !== 'free') throw new Error(`${id} is in the grid`);
    return found;
  };
  return {
    ...{ store, announce, definition, placement, free },
    steps: () => store.getState().history.past.length,
    run(id: string, command: FreeCommand) {
      store.getState().select([id]);
      runFree(command, { store, announce, layout: layoutOf(definition()) });
    },
    // The handle `kind`, taken at `from` and moved by `by`.
    drag(
      id: string,
      kind: Parameters<typeof stepOf>[1],
      from: [number, number],
      by: [number, number],
      keys: Partial<Keys> = {},
    ) {
      const point = { x: from[0] + by[0], y: from[1] + by[1] };
      const all = { shift: false, alt: false, ...keys };
      const move = { x: by[0], y: by[1] };
      return stepOf(blockOf(definition(), id) as Block, kind, move, point, all, { store, announce });
    },
  };
}
const near = ({ x, y, width, height }: Rect) => [x, y, width, height].map((n) => Math.round(n * 100) / 100);

test('a block leaves the grid where it was, over the others, and the grid closes its rank, in one step', () => {
  const { store, definition, placement, free, run, steps, announce } = setup(
    textBlock('a', 'main', 0),
    textBlock('b', 'main', 1),
    freeBlock('f', 10, 20, 4),
  );
  const before = definition();
  const seen = layoutOf(before).rects.a as Rect;
  run('a', { kind: 'detach' });
  // Its slot and its density still say how large it is written.
  expect(free('a')).toMatchObject({ rotation: 0, z: 5, slot: 'main', density: 'standard' });
  expect(near(free('a').rect)).toEqual(near(seen));
  expect(placement('b')).toMatchObject({ order: 0 });
  expect(steps()).toBe(1);
  expect(announce).toHaveBeenLastCalledWith(
    'Bloc Texte a détaché de la grille. Il sera lu après les blocs de la grille',
  );
  store.getState().undo();
  expect(definition()).toEqual(before);
});
test('a block that the page has no room for has no place to leave from', () => {
  const { store, announce, steps } = setup(textBlock('a', 'main', 0));
  store.getState().select(['a']);
  const layout = { ...layoutOf(store.getState().history.definition), rects: {} };
  runFree({ kind: 'detach' }, { store, announce, layout });
  expect(steps()).toBe(0);
});
test('it goes back to the slot under it, and an undo gives its place and its rotation', () => {
  const { store, definition, placement, run, steps, free } = setup(
    textBlock('a', 'main', 0),
    textBlock('b', 'main', 1),
  );
  run('a', { kind: 'detach' });
  store.getState().change('x', (draft) => setFree(draft, 'a', { rotation: 30 }));
  const turned = definition();
  run('a', { kind: 'attach' });
  expect(placement('a')).toEqual({ mode: 'grid', slot: 'main', order: 0, span: null });
  expect(placement('b')).toMatchObject({ order: 1 });
  expect(steps()).toBe(3);
  store.getState().undo();
  expect(definition()).toEqual(turned);
  expect(free('a').rotation).toBe(30);
});
test('it can go last in a slot, or into an empty one', () => {
  const definition = definitionOf(textBlock('a', 'main', 0), freeBlock('f', 0, 0), freeBlock('g', 0, 0));
  attachBlock(definition, 'f', 'main', 9);
  attachBlock(definition, 'g', 'side', 0);
  expect(blockOf(definition, 'f')?.placement).toMatchObject({ slot: 'main', order: 1 });
  expect(blockOf(definition, 'g')?.placement).toMatchObject({ slot: 'side', order: 0 });
  // What is already there does not move.
  detachBlock(definition, 'missing', { x: 0, y: 0, width: 1, height: 1 }, 'airy');
  attachBlock(definition, 'a', 'side', 0);
  expect(blockOf(definition, 'a')?.placement).toMatchObject({ slot: 'main', order: 0 });
});
test('a corner is pulled, the other one stays', () => {
  const { drag, free, announce, steps } = setup(freeBlock('f', 10, 20));
  const step = drag('f', 'se', [50, 40], [10, 5]);
  expect(steps()).toBe(0);
  step?.write();
  expect(free('f').rect).toEqual({ x: 10, y: 20, width: 50, height: 25 });
  expect(announce).toHaveBeenLastCalledWith('Bloc forme, 50 sur 25 mm');
  expect(drag('f', 'e', [60, 30], [5, 0], { alt: true })?.at).toEqual({ x: 5, y: 20, width: 60, height: 25 });
  // Never turned over, nor larger than a page can hold.
  expect(drag('f', 'e', [60, 30], [-500, 0])?.at.width).toBe(5);
  expect(drag('f', 'e', [60, 30], [3000, 0])?.at.width).toBeCloseTo(400, 1);
});
test('a map keeps its proportions, unless Shift is held; the others do the contrary', () => {
  const { drag } = setup(freeBlock('f', 10, 20), map);
  const size = (id: string, shift: boolean) => {
    const step = drag(id, 'se', [0, 0], [20, 0], { shift });
    return [step?.at.width, step?.at.height];
  };
  expect(size('m', false)).toEqual([60, 30]);
  expect(size('m', true)).toEqual([60, 20]);
  expect(size('f', false)).toEqual([60, 20]);
  expect(size('f', true)).toEqual([60, 30]);
});
test('the round handle turns it, by 15 degrees with Shift', () => {
  // Its centre is at (30, 30), and the handle was taken above it.
  const { drag, free, announce } = setup(freeBlock('f', 10, 20));
  expect(drag('f', 'turn', [30, 10], [20, 20])?.rotation).toBe(90);
  const step = drag('f', 'turn', [30, 10], [18, 1], { shift: true });
  expect(step?.rotation).toBe(45);
  step?.write();
  expect(free('f').rotation).toBe(45);
  expect(announce).toHaveBeenLastCalledWith('Rotation 45 degrés');
  // From where it was taken: no jump at first.
  expect(drag('f', 'turn', [46, 15], [0, 0])?.rotation).toBe(45);
});
test('the keys turn it, a whole turn being none; a map stays straight and says why', () => {
  const { run, free, announce, steps } = setup(freeBlock('f', 10, 20), map);
  run('f', { kind: 'turn', by: -15 });
  expect(free('f').rotation).toBe(-15);
  for (let i = 0; i < 13; i++) run('f', { kind: 'turn', by: 15 });
  expect(free('f').rotation).toBe(180);
  run('f', { kind: 'turn', by: 1 });
  expect(free('f').rotation).toBe(-179);
  expect(announce).toHaveBeenLastCalledWith('Rotation -179 degrés');
  const before = steps();
  run('m', { kind: 'turn', by: 15 });
  expect(free('m').rotation).toBe(0);
  expect(steps()).toBe(before);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining('Une carte reste droite'));
});
test('the keys resize it along its own sides', () => {
  const { store, run, free } = setup(freeBlock('f', 100, 100));
  run('f', { kind: 'resize', dx: 1, dy: 0 });
  run('f', { kind: 'resize', dx: 0, dy: -1 });
  expect(free('f').rect).toEqual({ x: 100, y: 100, width: 41, height: 19 });
  store.getState().change('x', (draft) => setFree(draft, 'f', { rotation: 90 }));
  run('f', { kind: 'resize', dx: 1, dy: 0 });
  expect(free('f').rect).toMatchObject({ width: 42, height: 19 });
});
test('blocks are stacked, with ranks from 0', () => {
  const { run, free, announce, steps } = setup(
    textBlock('a', 'main', 0),
    freeBlock('f', 0, 0, 3),
    freeBlock('g', 0, 0, 3),
    freeBlock('h', 0, 0, 7),
  );
  const ranks = () => ['f', 'g', 'h'].map((id) => free(id).z);
  run('f', { kind: 'stack', to: 'front' });
  expect(ranks()).toEqual([2, 0, 1]);
  expect(steps()).toBe(1);
  expect(announce).toHaveBeenLastCalledWith('Bloc forme, 3 sur 3 à partir du fond');
  run('f', { kind: 'stack', to: 'backward' });
  expect(ranks()).toEqual([1, 0, 2]);
  run('a', { kind: 'stack', to: 'front' });
  expect(steps()).toBe(2);
});
test('placed on a larger page, it is changed from where it is seen', () => {
  // Shown at 190: its centre is on the edge of the page.
  const { drag, free, run } = setup(freeBlock('f', 340, 20));
  expect(drag('f', 'w', [190, 30], [-10, 0])?.at).toEqual({ x: 180, y: 20, width: 50, height: 20 });
  // Narrower, its centre would leave the page: the other side does not move for that.
  const kept = drag('f', 'w', [190, 30], [30, 0])?.at as Rect;
  expect(kept.x + kept.width).toBeCloseTo(230, 1);
  expect(drag('f', 'turn', [210, 10], [20, 20])).toMatchObject({ rotation: 90, at: { x: 190 } });
  run('f', { kind: 'resize', dx: -1, dy: 0 });
  expect(free('f').rect).toEqual({ x: 190, y: 20, width: 39, height: 20 });
});
test('at least half of it stays on the page', () => {
  const definition = definitionOf(freeBlock('f', 10, 20));
  setFree(definition, 'f', { rect: { x: 900, y: -900, width: 40, height: 20 } });
  expect(blockOf(definition, 'f')?.placement).toMatchObject({ rect: { x: 190, y: -10 } });
});
