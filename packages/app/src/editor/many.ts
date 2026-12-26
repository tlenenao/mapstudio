import type { Auth } from '@mapstudio/auth';
import {
  align,
  boundsOf,
  type Clip,
  type Definition,
  distribute,
  type Edge,
  pageOf,
  type Rect,
  unionOf,
} from '@mapstudio/core';
import { assetsOf } from '../page/assets.ts';
import { selectionTexts as say } from '../texts/selection.ts';
import { texts } from '../texts.ts';
import { blockOf, placeOf } from './announce.ts';
import {
  applyStyle,
  type BlockStyle,
  clipOf,
  MAX_BLOCKS,
  paste,
  pasteText,
  readClip,
  styleOf,
  textBlock,
} from './clipboard.ts';
import { setFree } from './free.ts';
import type { Point } from './gesture.ts';
import type { Command } from './keyboard.ts';
import { clampFree, dropLone, groupOf, hasWideGroup, removeBlocks } from './placement.ts';
import type { EditorStore } from './store.ts';

export type Writing = { store: EditorStore; announce: (text: string) => void };
/** Where the page is stored: the images of someone else are read through it. */
export type Origin = { id: string; auth: Pick<Auth, 'freshToken' | 'refresh'> } | undefined;
type Item = { id: string; rect: Rect; rotation: number };
/** Between the copy and its original, in millimetres. */
const OFFSET = 5;

const { announce: says } = say;
const now = ({ store }: Writing) => store.getState().history.definition;
/** False, and told: nothing can be written. */
function mayWrite({ store, announce }: Writing): boolean {
  const { readOnly, isHeld } = store.getState();
  if (readOnly || isHeld) announce(texts.editor.announce[isHeld ? 'held' : 'readOnly']);
  return !readOnly && !isHeld;
}

/** Those of the selection that are out of the grid, where they are seen. */
export const freeOf = (definition: Definition, ids: readonly string[]): Item[] =>
  ids.flatMap((id) => {
    const placement = blockOf(definition, id)?.placement;
    return placement?.mode === 'free'
      ? [{ id, rect: clampFree(definition, placement.rect), rotation: placement.rotation }]
      : [];
  });

/** With the whole of their groups. */
export const selectMany = (writing: Writing, ids: readonly string[]): void => choose(writing, ids, false);
/** Without the others of its group. */
export const selectOnly = (writing: Writing, ids: readonly string[]): void => choose(writing, ids, true);
function choose({ store, announce }: Writing, ids: readonly string[], alone: boolean) {
  store.getState().select(ids, alone);
  const { selection, history } = store.getState();
  announce(selectedText(history.definition, selection));
}
export function selectedText(definition: Definition, ids: readonly string[]): string {
  const [first] = ids;
  if (first === undefined) return texts.editor.announce.deselected;
  if (ids.length === 1) return placeOf(definition, first);
  const group = groupOf(definition, first);
  const isOne = group.length === ids.length && group.every((id) => ids.includes(id));
  return says[isOne ? 'groupSelected' : 'selected'](ids.length);
}
export const selectAll = (writing: Writing): void =>
  selectMany(
    writing,
    pageOf(now(writing), writing.store.getState().page).blocks.map(({ id }) => id),
  );
export function toggle(writing: Writing, id: string): void {
  const { selection } = writing.store.getState();
  const group = groupOf(now(writing), id);
  if (selection.includes(id))
    selectOnly(
      writing,
      selection.filter((other) => !group.includes(other)),
    );
  else selectMany(writing, [...selection, id]);
}
const groupsOf = (writing: Writing) =>
  writing.store.getState().selection.map((id) => blockOf(now(writing), id)?.group ?? null);
export const mayGroup = (writing: Writing): boolean => {
  const groups = groupsOf(writing);
  return groups.length > 1 && (groups.includes(null) || new Set(groups).size > 1);
};
export const mayUngroup = (writing: Writing): boolean => groupsOf(writing).some((group) => group !== null);
/** One group for all of them, whatever those they had. */
export const groupMany = (writing: Writing): void =>
  mayGroup(writing) ? putGroup(writing, crypto.randomUUID()) : writing.announce(says.notGrouped);
export const ungroupMany = (writing: Writing): void =>
  mayUngroup(writing) ? putGroup(writing, null) : writing.announce(says.noGroup);
function putGroup(writing: Writing, group: string | null) {
  if (!mayWrite(writing)) return;
  const { selection, change } = writing.store.getState();
  change(group ? say.actions.group : say.actions.ungroup, (draft) => {
    for (const id of selection) {
      const block = blockOf(draft, id);
      if (block) block.group = group;
    }
    dropLone(draft);
  });
  writing.announce(group ? says.grouped(selection.length) : says.ungrouped);
}

const shifted = ({ rect }: Item, { x, y }: Point): Rect => ({ ...rect, x: rect.x + x, y: rect.y + y });
/** As far as all of them can go together: the spaces between them stay. */
function within(definition: Definition, items: readonly Item[], by: Point): Point {
  const least = (axis: 'x' | 'y') =>
    items
      .map((item) => clampFree(definition, shifted(item, by))[axis] - item.rect[axis])
      .reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  return { x: least('x'), y: least('y') };
}
function writeMove(
  { store, announce }: Writing,
  items: readonly Item[],
  by: Point,
  left: number,
  mergeKey?: string,
): void {
  store.getState().change(
    texts.editor.actions.move,
    (draft) => {
      for (const item of items) setFree(draft, item.id, { rect: shifted(item, by) });
    },
    mergeKey,
  );
  announce(says.moved(items.length, left));
}
export type SnapTo = (box: Rect, moving: readonly string[]) => { dx: number; dy: number; marks: Rect[] };
/** One of the selection is held, from `from`: those that are out of the grid follow it, and no other. */
export function moveStep(writing: Writing, id: string, from: Rect, by: Point, snapTo: SnapTo) {
  const definition = now(writing);
  const { selection } = writing.store.getState();
  const items = freeOf(definition, selection);
  if (items.length === 0) return { at: from, marks: [], write: () => writing.announce(says.noneFree) };
  const near = within(definition, items, by);
  const box = unionOf(items.map((item) => boundsOf({ ...item, rect: shifted(item, near) })));
  const { dx, dy, marks } = snapTo(
    box,
    items.map((item) => item.id),
  );
  const at = within(definition, items, { x: near.x + dx, y: near.y + dy });
  const others = new Map(items.map((item) => [item.id, { at: shifted(item, at) }]));
  return {
    ...{ at: others.get(id)?.at ?? from, others, marks },
    write: () => writeMove(writing, items, at, selection.length - items.length),
  };
}
/** What the keys do on one block, for several: they only move. */
export function runMany(command: Command, writing: Writing) {
  if (command.kind !== 'move') return writing.announce(say.together);
  const definition = now(writing);
  const { selection } = writing.store.getState();
  const items = freeOf(definition, selection);
  const [first] = items;
  if (!first) return writing.announce(says.noneFree);
  const step = command.far ? 10 : 1;
  const by = within(definition, items, { x: command.dx * step, y: command.dy * step });
  // A key held down is one step of the history.
  writeMove(writing, items, by, selection.length - items.length, `move-${first.id}-${items.length}`);
}
export const removedText = says.removed;
export function removeMany({ store, announce }: Writing): void {
  const { change, selection } = store.getState();
  change(texts.editor.actions.remove, (draft) => removeBlocks(draft, selection));
  announce(says.removed(selection.length));
}

function arrange(
  { store, announce }: Writing,
  label: string,
  place: (items: Item[]) => Rect[],
  done: string,
) {
  const { history, selection, change } = store.getState();
  const items = freeOf(history.definition, selection);
  const rects = place(items);
  change(label, (draft) => {
    items.forEach(({ id }, i) => {
      setFree(draft, id, { rect: rects[i] as Rect });
    });
  });
  announce(done);
}
const countOf = (writing: Writing) => freeOf(now(writing), writing.store.getState().selection).length;
export const alignMany = (writing: Writing, edge: Edge): void =>
  arrange(writing, say.actions.align, (items) => align(items, edge), says.aligned(countOf(writing)));
export const distributeMany = (writing: Writing, axis: 'x' | 'y'): void =>
  arrange(
    writing,
    say.actions.distribute,
    (items) => distribute(items, axis),
    says.distributed(countOf(writing)),
  );

/** Adds them to the page shown, and selects them. */
function add(
  writing: Writing,
  label: string,
  recipe: (draft: Definition, page: number) => string[],
  added: number,
) {
  const { store, announce } = writing;
  const { page, change, history } = store.getState();
  if (pageOf(history.definition, page).blocks.length + added > MAX_BLOCKS) {
    announce(says.full);
    return false;
  }
  let ids: string[] = [];
  try {
    change(label, (draft) => {
      ids = recipe(draft, page);
    });
  } catch {
    // Over another limit of the definition.
    announce(texts.blocks.notInserted);
    return false;
  }
  store.getState().select(ids);
  return true;
}
const wideOf = (writing: Writing, { blocks }: Clip) =>
  hasWideGroup(now(writing), blocks) ? [texts.page.wideGroup] : [];
export function duplicate(writing: Writing) {
  if (!mayWrite(writing)) return;
  const { selection } = writing.store.getState();
  const clip = clipOf(now(writing), selection, null);
  const { length } = clip.blocks;
  if (length === 0) return writing.announce(says.notCopied);
  const recipe = (draft: Definition, page: number) =>
    paste(draft, clip, () => crypto.randomUUID(), OFFSET, page);
  if (add(writing, say.actions.duplicate, recipe, length))
    writing.announce([says.duplicated(length), ...wideOf(writing, clip)].join('. '));
}
/** What the clipboard holds: ours, or else its words. */
export async function pasteFrom(writing: Writing, ours: string, words: string, here: Origin) {
  if (!mayWrite(writing)) return;
  const newId = () => crypto.randomUUID();
  const text = ours ? null : textBlock(words, newId());
  if (text) {
    const { block, isShortened } = text;
    const recipe = (draft: Definition, page: number) => {
      pasteText(draft, block, page);
      return [block.id];
    };
    if (add(writing, say.actions.paste, recipe, 1))
      writing.announce([says.pasted(1), ...(isShortened ? [says.shortened] : [])].join('. '));
    return;
  }
  const clip = ours ? readClip(ours) : null;
  if (clip === 'other-version') return writing.announce(says.otherVersion);
  if (!clip) return writing.announce(says.unreadable);
  let lost = 0;
  if (clip.from !== (here?.id ?? null))
    for (const block of clip.blocks) {
      if (block.type !== 'image' || block.asset === null) continue;
      try {
        if (!here) throw new Error('not signed in');
        // Kept in the name of who pastes it. The same one twice gives the same identifier.
        const assets = assetsOf(here.auth);
        block.asset = (await assets.add(await assets.read(block.asset, clip.from ?? undefined))).id;
      } catch {
        block.asset = null;
        lost++;
      }
    }
  // An image takes time: the page may be read only by now.
  if (!mayWrite(writing)) return;
  const { length } = clip.blocks;
  const recipe = (draft: Definition, page: number) => paste(draft, clip, newId, OFFSET, page);
  if (!add(writing, say.actions.paste, recipe, length)) return;
  writing.announce(
    [says.pasted(length), ...(lost > 0 ? [says.lostImages(lost)] : []), ...wideOf(writing, clip)].join('. '),
  );
}

// What was copied last, for the palette: a page reads only the words of the clipboard without its keys.
let kept = { ours: '', words: '' };
export const keep = (ours: string, words: string): void => {
  kept = { ours, words };
};
const plainly = (words: string) => words.replaceAll('\r\n', '\n');
export async function pasteKept(writing: Writing, here: Origin) {
  const words = await navigator.clipboard.readText().catch(() => null);
  if (words === null) return writing.announce(says.notRead);
  await pasteFrom(writing, plainly(words) === plainly(kept.words) ? kept.ours : '', words, here);
}

// Of this window: the clipboard keeps its blocks.
let style: BlockStyle | null = null;
export function copyStyle({ store, announce }: Writing): void {
  const { history, selection } = store.getState();
  const block = blockOf(history.definition, selection[0] ?? '');
  const taken = block && selection.length === 1 ? styleOf(block) : null;
  style = taken ?? style;
  announce(taken ? says.styleCopied : says.noStyle);
}
export const hasStyle = (): boolean => style !== null;
export function putStyle(writing: Writing): void {
  if (!mayWrite(writing)) return;
  const { selection, change } = writing.store.getState();
  let applied = 0;
  const from = style;
  if (from)
    change(say.actions.applyStyle, (draft) => {
      for (const id of selection) applied += Number(applyStyle(draft, id, from));
    });
  writing.announce(applied > 0 ? says.styleApplied : says.noStyle);
}
