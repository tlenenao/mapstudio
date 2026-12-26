import {
  angleTo,
  type Block,
  blocksOfSlot,
  type Definition,
  type Density,
  type Handle,
  type PageLayout,
  type Rect,
  resizeTurned,
  restack,
  type SlotId,
} from '@mapstudio/core';
import { placementTexts } from '../texts/placement.ts';
import { texts } from '../texts.ts';
import { blockOf, nameOf, placeOf } from './announce.ts';
import { dropTarget, type Point } from './gesture.ts';
import type { FreeCommand } from './keyboard.ts';
import { clampFree, moveBlock, pageWith, renumber } from './placement.ts';
import type { EditorStore } from './store.ts';

export { boundsOf } from '@mapstudio/core';

export const MIN_MM = 5;
// Those of the schema.
export const MAX_MM = 2000;
const MAX_Z = 999;
const STEP_DEGREES = 15;
const { actions, announce: says } = placementTexts;
const written = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const hundredth = (value: number) => Math.round(value * 100) / 100;

/** From the grid, where it is seen, over all the others. */
export function detachBlock(
  draft: Definition,
  id: string,
  { x, y, width, height }: Rect,
  density: Density,
): void {
  const block = blockOf(draft, id);
  if (block?.placement.mode !== 'grid') return;
  const page = pageWith(draft, id);
  const { slot } = block.placement;
  const ranks = page.blocks.map(({ placement }) => (placement.mode === 'free' ? placement.z : -1));
  block.placement = {
    mode: 'free',
    rect: { x: hundredth(x), y: hundredth(y), width: hundredth(width), height: hundredth(height) },
    rotation: 0,
    z: Math.min(Math.max(...ranks) + 1, MAX_Z),
    ...{ slot, density },
  };
  renumber(blocksOfSlot(page, slot));
}
/** `index`: its rank in the slot. The grid gives it its size. */
export function attachBlock(draft: Definition, id: string, slot: SlotId, index: number): void {
  const block = blockOf(draft, id);
  if (block?.placement.mode !== 'free') return;
  const last = blocksOfSlot(pageWith(draft, id), slot).at(-1);
  block.placement = { mode: 'grid', slot, order: (last?.placement.order ?? -1) + 1, span: null };
  moveBlock(draft, id, slot, index);
}
/** A map stays straight: its print is, and its scale bar would lie. */
export function setFree(
  draft: Definition,
  id: string,
  next: { rect?: Rect; rotation?: number; z?: number },
): void {
  const block = blockOf(draft, id);
  if (block?.placement.mode !== 'free') return;
  const { placement } = block;
  if (next.rect) Object.assign(placement.rect, clampFree(draft, next.rect));
  if (next.rotation !== undefined && block.type !== 'map') placement.rotation = next.rotation;
  if (next.z !== undefined) placement.z = next.z;
}

const keepsRatio = ({ type }: Block) => type === 'image' || type === 'map';
/** In ]-180, 180]. */
const normal = (degrees: number) => hundredth(180 - ((((180 - degrees) % 360) + 360) % 360));
const turned = (degrees: number) => says.turned(written.format(degrees), Math.abs(degrees) < 2);
const sizeOf = (block: Block, { width, height }: Rect) =>
  says.size(nameOf(block), written.format(width), written.format(height));

/** Its centre cannot leave the page, and the opposite side stays: the pull stops there. */
function resized(
  definition: Definition,
  from: { rect: Rect; rotation: number },
  handle: Handle,
  by: { dx: number; dy: number },
  options: Parameters<typeof resizeTurned>[3],
): Rect {
  const at = (share: number) => resizeTurned(from, handle, { dx: by.dx * share, dy: by.dy * share }, options);
  const isInside = (rect: Rect) => {
    const { x, y } = clampFree(definition, rect);
    return Math.hypot(x - rect.x, y - rect.y) < 0.01;
  };
  const wanted = at(1);
  if (isInside(wanted)) return wanted;
  let [least, most] = [0, 1];
  while (most - least > 1e-5) {
    const half = (least + most) / 2;
    if (isInside(at(half))) least = half;
    else most = half;
  }
  return at(least);
}

type Writing = { store: EditorStore; announce: (text: string) => void };

export type FreeKind = Handle | 'turn';
export type Keys = { shift: boolean; alt: boolean };
/** Shift and Alt while a handle is held, until its release. `onChange`: one of them, perhaps without a move. */
export function watchKeys(start: PointerEvent, onChange: () => void): Keys {
  const keys = { shift: start.shiftKey, alt: start.altKey };
  const watching = new AbortController();
  const options = { signal: watching.signal, capture: true };
  const read = (event: KeyboardEvent | PointerEvent) => {
    // The menu of the browser would take the keyboard.
    if (event.type.startsWith('key') && (event as KeyboardEvent).key === 'Alt') event.preventDefault();
    const { shiftKey: shift, altKey: alt } = event;
    if (shift === keys.shift && alt === keys.alt) return;
    Object.assign(keys, { shift, alt });
    onChange();
  };
  for (const type of ['keydown', 'keyup', 'pointermove'] as const) addEventListener(type, read, options);
  for (const type of ['pointerup', 'pointercancel', 'blur'])
    addEventListener(type, () => watching.abort(), options);
  return keys;
}

/** What a handle shows and writes, `by` millimetres from the press, now at `point`. */
export function stepOf(
  block: Block,
  kind: FreeKind,
  by: Point,
  point: Point,
  { shift, alt }: Keys,
  { store, announce }: Writing,
): { at: Rect; rotation: number; marks: readonly Rect[]; write: () => void } | null {
  if (block.placement.mode !== 'free') return null;
  const { change, history } = store.getState();
  const { definition } = history;
  const { rotation } = block.placement;
  const rect = clampFree(definition, block.placement.rect);
  const { id } = block;
  if (kind === 'turn') {
    // From where it was taken, which is not quite its middle.
    const start = { x: point.x - by.x, y: point.y - by.y };
    const wanted = rotation + angleTo(rect, point, null) - angleTo(rect, start, null);
    const next = normal(shift ? Math.round(wanted / STEP_DEGREES) * STEP_DEGREES : wanted);
    return {
      ...{ at: rect, rotation: next, marks: [] },
      write: () => {
        change(actions.turn, (draft) => setFree(draft, id, { rotation: next }));
        announce(turned(next));
      },
    };
  }
  const at = resized(
    definition,
    { rect, rotation },
    kind,
    { dx: by.x, dy: by.y },
    { keepRatio: keepsRatio(block) !== shift, fromCentre: alt, min: MIN_MM },
  );
  if (Math.max(at.width, at.height) > MAX_MM) return null;
  return {
    ...{ at, rotation, marks: [] },
    write: () => {
      change(texts.editor.actions.resize, (draft) => setFree(draft, id, { rect: at }));
      announce(sizeOf(block, at));
    },
  };
}

/** From the keyboard, the palette or the settings, for the block selected. A key held down is one step to undo. */
export function runFree(
  command: FreeCommand,
  { store, announce, layout }: Writing & { layout: PageLayout },
): void {
  const { history, selection, change } = store.getState();
  const { definition } = history;
  const block = blockOf(definition, selection[0] ?? '');
  if (!block) return;
  const { id, placement } = block;
  const tell = () => announce(placeOf(store.getState().history.definition, id));
  if (command.kind === 'detach') {
    const rect = Object.hasOwn(layout.rects, id) ? layout.rects[id] : undefined;
    if (!rect || placement.mode !== 'grid') return;
    change(actions.detach, (draft) => detachBlock(draft, id, rect, layout.density));
    announce(says.detached(nameOf(block)));
    return;
  }
  if (placement.mode !== 'free') return;
  const { rotation } = placement;
  const rect = clampFree(definition, placement.rect);
  const page = pageWith(definition, id);
  switch (command.kind) {
    case 'attach': {
      const middle = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const { slot, index } = dropTarget(page, layout, id, middle);
      change(actions.attach, (draft) => attachBlock(draft, id, slot, index));
      tell();
      return;
    }
    case 'turn': {
      if (block.type === 'map') {
        announce(placementTexts.mapStaysStraight);
        return;
      }
      const next = normal(rotation + command.by);
      change(actions.turn, (draft) => setFree(draft, id, { rotation: next }), `turn-${id}`);
      announce(turned(next));
      return;
    }
    case 'stack': {
      const free = page.blocks.flatMap(({ id, placement }) =>
        placement.mode === 'free' ? [{ id, z: placement.z }] : [],
      );
      const ranks = restack(free, [id], command.to);
      change(actions.stack, (draft) => {
        for (const [other, z] of ranks) setFree(draft, other, { z });
      });
      announce(says.rank(nameOf(block), (ranks.get(id) as number) + 1, ranks.size));
      return;
    }
    case 'resize': {
      const angle = (rotation * Math.PI) / 180;
      const { dx, dy } = command;
      // Along its own sides, whatever its rotation.
      const by = {
        dx: dx * Math.cos(angle) - dy * Math.sin(angle),
        dy: dx * Math.sin(angle) + dy * Math.cos(angle),
      };
      const options = { keepRatio: keepsRatio(block), fromCentre: false, min: MIN_MM };
      const next = resized(definition, { rect, rotation }, dx === 0 ? 's' : 'e', by, options);
      if (Math.max(next.width, next.height) <= MAX_MM)
        change(texts.editor.actions.resize, (draft) => setFree(draft, id, { rect: next }), `resize-${id}`);
      const now = blockOf(store.getState().history.definition, id)?.placement;
      announce(sizeOf(block, now?.mode === 'free' ? now.rect : rect));
    }
  }
}
