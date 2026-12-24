import { type PageLayout, pageOf, type Rect } from '@mapstudio/core';
import { readingOrder } from '../page/compose.ts';
import { texts } from '../texts.ts';
import { blockOf, nameOf, placeOf } from './announce.ts';
import { moveFreeBlock, removeBlocks, resizeBlock, spanOf, stepBlock } from './placement.ts';
import type { EditorStore } from './store.ts';

export type ZoomTo = 'fit' | 'actual' | 'in' | 'out';
export type Command =
  | { kind: 'move'; dx: number; dy: number; far: boolean }
  | { kind: 'resize'; dx: number; dy: number }
  | { kind: 'delete' }
  | { kind: 'deselect' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'zoom'; to: ZoomTo };

const ARROWS = new Map([
  ['ArrowLeft', { dx: -1, dy: 0 }],
  ['ArrowRight', { dx: 1, dy: 0 }],
  ['ArrowUp', { dx: 0, dy: -1 }],
  ['ArrowDown', { dx: 0, dy: 1 }],
]);
const ZOOM = new Map<string, ZoomTo>([
  ['+', 'in'],
  ['=', 'in'],
  ['-', 'out'],
  ['0', 'fit'],
  ['1', 'actual'],
  // By position too: a French keyboard writes « à » and « & » with these keys.
  ['Digit0', 'fit'],
  ['Digit1', 'actual'],
]);

export function commandOf(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
): Command | null {
  const { key, code, shiftKey } = event;
  if (event.altKey) return null;
  const arrow = ARROWS.get(key);
  if (event.ctrlKey || event.metaKey) {
    if (arrow) return { kind: 'resize', ...arrow };
    // Caps lock changes the letter.
    const letter = key.toLowerCase();
    if (letter === 'z') return { kind: shiftKey ? 'redo' : 'undo' };
    if (letter === 'y') return { kind: 'redo' };
    const to = ZOOM.get(key) ?? ZOOM.get(code);
    return to ? { kind: 'zoom', to } : null;
  }
  if (arrow) return { kind: 'move', ...arrow, far: shiftKey };
  if (key === 'Delete') return { kind: 'delete' };
  return key === 'Escape' ? { kind: 'deselect' } : null;
}

export type CommandContext = {
  store: EditorStore;
  // The last one shown. Null before the first.
  layout: PageLayout | null;
  announce: (text: string) => void;
  // Null: no block is left, the page takes the focus.
  focus: (id: string | null) => void;
};

export function runCommand(
  command: Exclude<Command, { kind: 'zoom' }>,
  { store, layout, announce, focus }: CommandContext,
): void {
  const { history, selection, readOnly, change, undo, redo, select } = store.getState();
  const { definition } = history;
  const current = () => store.getState().history.definition;
  const { actions, announce: says } = texts.editor;
  const [id] = selection;

  if (command.kind === 'deselect') {
    if (id === undefined) return;
    select([]);
    announce(says.deselected);
    return;
  }
  if (readOnly) {
    announce(says.readOnly);
    return;
  }
  if (command.kind === 'undo' || command.kind === 'redo') {
    const step = command.kind === 'undo' ? history.past.at(-1) : history.future[0];
    if (!step) return;
    if (command.kind === 'undo') undo();
    else redo();
    announce(command.kind === 'undo' ? says.undone(step.label) : says.redone(step.label));
    return;
  }
  const block = id === undefined ? undefined : blockOf(definition, id);
  if (!block) return;

  if (command.kind === 'delete') {
    const order = readingOrder(pageOf(definition)).map((other) => other.id);
    const left = order.filter((other) => !selection.includes(other));
    const next = left.find((other) => order.indexOf(other) > order.indexOf(block.id)) ?? left.at(-1) ?? null;
    change(actions.remove, (draft) => removeBlocks(draft, selection));
    select(next === null ? [] : [next]);
    focus(next);
    announce([says.removed(nameOf(block)), ...(next === null ? [] : [placeOf(current(), next)])].join('. '));
    return;
  }
  const { placement } = block;
  const { dx, dy } = command;
  if (command.kind === 'move') {
    if (placement.mode === 'grid') {
      change(actions.move, (draft) => stepBlock(draft, block.id, dx + dy > 0 ? 1 : -1));
    } else {
      const step = command.far ? 10 : 1;
      const { x, y } = placement.rect;
      change(
        actions.move,
        (draft) => moveFreeBlock(draft, block.id, x + dx * step, y + dy * step),
        // A key held down is one step of the history.
        `move-${block.id}`,
      );
    }
    announce(placeOf(current(), block.id));
    return;
  }
  if (placement.mode !== 'grid') return;
  const span =
    placement.span ??
    (layout && Object.hasOwn(layout.rects, block.id)
      ? spanOf(layout.grid, layout.rects[block.id] as Rect)
      : null);
  if (!span) return;
  change(actions.resize, (draft) =>
    resizeBlock(draft, block.id, { cols: span.cols + dx, rows: span.rows + dy }),
  );
  const resized = blockOf(current(), block.id)?.placement;
  if (resized?.mode === 'grid') announce(says.size(nameOf(block), resized.span ?? span));
}
