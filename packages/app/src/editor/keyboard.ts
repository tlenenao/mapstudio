import type { Rect } from '@mapstudio/core';
import { type Composition, readingOrder } from '../page/compose.ts';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import { blockOf, movedText, nameOf, placeOf } from './announce.ts';
import { alone } from './pages.ts';
import {
  clampFree,
  clampSpan,
  moveFreeBlock,
  pageWith,
  removeBlocks,
  resizeBlock,
  spanOf,
  stepBlock,
} from './placement.ts';
import type { EditorStore } from './store.ts';

export type ZoomTo = 'fit' | 'actual' | 'in' | 'out';
/** Of a detached block, but the first one. Their code comes on demand: see free.ts. */
export type FreeCommand =
  | { kind: 'detach' }
  | { kind: 'attach' }
  | { kind: 'turn'; by: number }
  | { kind: 'stack'; to: 'front' | 'back' | 'forward' | 'backward' }
  | { kind: 'resize'; dx: number; dy: number };
export type Command =
  | Exclude<FreeCommand, { kind: 'detach' }>
  | { kind: 'move'; dx: number; dy: number; far: boolean }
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
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat'>,
): Command | null {
  const { key, code, shiftKey } = event;
  const arrow = ARROWS.get(key);
  const isCtrl = event.ctrlKey || event.metaKey;
  if (event.altKey && shiftKey && arrow?.dx) return { kind: 'turn', by: arrow.dx * (isCtrl ? 15 : 1) };
  // A French keyboard writes the brackets with AltGr, which is Ctrl and Alt.
  const up = key === ']' || (!event.altKey && code === 'BracketRight');
  if (isCtrl && (up || key === '[' || (!event.altKey && code === 'BracketLeft')))
    return { kind: 'stack', to: shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward' };
  if (event.altKey) return null;
  if (isCtrl) {
    if (arrow) return { kind: 'resize', ...arrow };
    // Caps lock changes the letter.
    const letter = key.toLowerCase();
    if (letter === 'z') return { kind: shiftKey ? 'redo' : 'undo' };
    if (letter === 'y') return { kind: 'redo' };
    const to = ZOOM.get(key) ?? ZOOM.get(code);
    return to ? { kind: 'zoom', to } : null;
  }
  if (arrow) return { kind: 'move', ...arrow, far: shiftKey };
  // Held down, it would empty the page.
  if (key === 'Delete') return event.repeat ? null : { kind: 'delete' };
  return key === 'Escape' ? { kind: 'deselect' } : null;
}

export type CommandContext = {
  store: EditorStore;
  // The last page shown: that of the current definition may still be on its way.
  shown: Pick<Composition, 'definition' | 'layout'>;
  /** Null until it is loaded: a page without a detached block has no use for it. */
  free?: Pick<typeof import('./free.ts'), 'runFree'> | null;
  /** For several blocks. Null out of the advanced mode, where one alone is selected. */
  many?: Pick<typeof import('./many.ts'), 'runMany' | 'removedText' | 'selectedText'> | null;
  announce: (text: string) => void;
  // Null: no block is left, the page takes the focus.
  focus: (id: string | null) => void;
};

export function runCommand(
  command: Exclude<Command, { kind: 'zoom' }>,
  { store, shown, free, many, announce, focus }: CommandContext,
): void {
  const { history, page, selection, readOnly, isHeld, change, undo, redo, select } = store.getState();
  const { definition } = history;
  const current = () => store.getState().history.definition;
  const { actions, announce: says } = texts.editor;
  const [id] = selection;

  if (isHeld) {
    announce(says.held);
    return;
  }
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
  // When the selected block is gone, the next one takes over, or else the last one.
  const sayAndGoOn = (text: string) => {
    const now = store.getState();
    // The change was of another page: there is nothing left under the focus.
    if (now.page !== page) {
      focus(null);
      announce(`${text}. ${pagesTexts.place(now.page + 1, now.history.definition.pages.length)}`);
      return;
    }
    if (id === undefined || blockOf(current(), id)) {
      announce(text);
      return;
    }
    const order = readingOrder(alone(definition, page)).map((other) => other.id);
    const left = order.filter((other) => blockOf(current(), other));
    const next = left.find((other) => order.indexOf(other) > order.indexOf(id)) ?? left.at(-1) ?? null;
    select(next === null ? [] : [next]);
    focus(next);
    if (next === null) return announce(text);
    const { selection: taken } = store.getState();
    announce([text, many?.selectedText(current(), taken) ?? placeOf(current(), next)].join('. '));
  };
  if (command.kind === 'undo') {
    const step = history.past.at(-1);
    undo();
    sayAndGoOn(step ? says.undone(step.label) : says.nothingToUndo);
    return;
  }
  if (command.kind === 'redo') {
    const [step] = history.future;
    redo();
    sayAndGoOn(step ? says.redone(step.label) : says.nothingToRedo);
    return;
  }
  const block = id === undefined ? undefined : blockOf(definition, id);
  if (!block) return;
  const isMany = selection.length > 1;

  if (command.kind === 'delete') {
    change(actions.remove, (draft) => removeBlocks(draft, selection));
    sayAndGoOn((isMany && many?.removedText(selection.length)) || says.removed(nameOf(block)));
    return;
  }
  if (isMany) {
    many?.runMany(command, { store, announce });
    return;
  }
  const { placement } = block;
  if (command.kind !== 'move' && (command.kind !== 'resize' || placement.mode === 'free')) {
    free?.runFree(command, { store, announce, layout: shown.layout });
    return;
  }
  const { dx, dy } = command;
  if (command.kind === 'move') {
    if (placement.mode === 'grid') {
      change(actions.move, (draft) => stepBlock(draft, block.id, dx + dy > 0 ? 1 : -1));
    } else {
      const step = command.far ? 10 : 1;
      const { x, y } = clampFree(definition, placement.rect);
      change(
        actions.move,
        (draft) => moveFreeBlock(draft, block.id, x + dx * step, y + dy * step),
        // A key held down is one step of the history.
        `move-${block.id}`,
      );
    }
    announce(movedText(store.getState(), block.id));
    return;
  }
  if (placement.mode !== 'grid') return;
  const { layout } = shown;
  const obtained = Object.hasOwn(layout.rects, block.id)
    ? spanOf(layout.grid, layout.rects[block.id] as Rect)
    : null;
  // From what the author sees, as with the pointer, unless the page is late.
  const from = shown.definition === definition ? (obtained ?? placement.span) : (placement.span ?? obtained);
  if (!from) return;
  const wanted = { cols: from.cols + dx, rows: from.rows + dy };
  const span = clampSpan(definition, placement.slot, wanted, pageWith(definition, block.id));
  if (span.cols !== from.cols || span.rows !== from.rows)
    change(actions.resize, (draft) => resizeBlock(draft, block.id, span));
  announce(says.size(nameOf(block), span));
}
