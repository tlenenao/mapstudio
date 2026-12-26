import { type Definition, parseDefinition } from '../schema/index.ts';
import { type Edited, edit, replay } from './patch.ts';
import type { JsonPatch } from './patch-schema.ts';

export type Author = { kind: 'person'; name: string } | { kind: 'assistant' };
export type Change = {
  id: string;
  at: string;
  author: Author;
  // Shown in the interface: « Annuler : déplacer un bloc ».
  label: string;
  patches: JsonPatch[];
  inverse: JsonPatch[];
  mergeKey?: string;
};
export type History = { definition: Definition; past: readonly Change[]; future: readonly Change[] };
export type ChangeInfo = Pick<Change, 'id' | 'at' | 'author' | 'label' | 'mergeKey'>;
// `emitted` is what the server must receive. Null: nothing changed.
export type Step = { history: History; emitted: Change | null };

const MERGE_WINDOW_MS = 1000;
// Undoing a step sends all its patches at once, and the server takes 500 at most.
const MERGE_PATCHES = 50;
// A place, a size or an angle, unlike words: only where it ends counts. A key held down is thus one step, however long
// and over however many blocks, whose patches never grow.
const isMeasure = (patches: JsonPatch[]) =>
  patches.every((patch) => patch.op === 'replace' && typeof patch.value === 'number');
const lastOfEach = (patches: JsonPatch[]): JsonPatch[] =>
  [...new Map(patches.map((patch) => [patch.path, patch])).values()].sort((a, b) =>
    a.path < b.path ? -1 : 1,
  );

export const createHistory = (definition: Definition): History => ({ definition, past: [], future: [] });

export function commit(history: History, info: ChangeInfo, recipe: (draft: Definition) => void): Step {
  const { next, patches, inverse }: Edited = edit(history.definition, recipe);
  if (patches.length === 0) return { history, emitted: null };
  // ponytail: reads the whole definition twice when it is large, 16 ms with four full tables. If that shows:
  // `withinLimits`, one `validate` of the inner schema, and `parseDefinition` only on failure, about 8 ms.
  // Throws before anything changes. `next` is kept, not the copy, for the identity of the blocks.
  parseDefinition(next);
  const change: Change = { ...info, patches, inverse };
  const last = history.past.at(-1);
  // Negative when the clock went back, NaN when a date is not one: a new step then starts.
  const elapsed = last ? Date.parse(info.at) - Date.parse(last.at) : Number.NaN;
  const isHeld = last !== undefined && isMeasure([...last.patches, ...patches]);
  const merges =
    last !== undefined &&
    history.future.length === 0 &&
    info.mergeKey !== undefined &&
    last.mergeKey === info.mergeKey &&
    // One step has one author.
    last.author.kind === info.author.kind &&
    (isHeld || last.patches.length + patches.length <= MERGE_PATCHES) &&
    elapsed >= 0 &&
    elapsed < MERGE_WINDOW_MS;
  if (!merges)
    return { history: { definition: next, past: [...history.past, change], future: [] }, emitted: change };
  // The inverse of a then b is the inverse of b, then the inverse of a.
  const reduce = isHeld ? lastOfEach : (all: JsonPatch[]) => all;
  const merged = {
    ...change,
    patches: reduce([...last.patches, ...patches]),
    inverse: reduce([...inverse, ...last.inverse]),
  };
  const [to, from] = [compact(merged.patches), compact(merged.inverse)];
  // One value back to its start, as a letter typed then erased: undoing it would do nothing.
  const isBack = (isHeld || to.length === 1) && JSON.stringify(to) === JSON.stringify(from);
  const past = [...history.past.slice(0, -1), ...(isBack ? [] : [merged])];
  return { history: { definition: next, past, future: [] }, emitted: change };
}

// Of the steps of merged typing, only the last value counts: a long text would otherwise be sent fifty times.
const compact = (patches: JsonPatch[]): JsonPatch[] =>
  patches.every(({ op, path }) => op === 'replace' && path === patches[0]?.path)
    ? patches.slice(-1)
    : patches;
// The history keeps every patch of what is typed; only what is emitted is reduced.
const emit = (
  info: Pick<ChangeInfo, 'id' | 'at' | 'author'>,
  label: string,
  patches: JsonPatch[],
  inverse: JsonPatch[],
): Change => ({ ...info, label, patches: compact(patches), inverse: compact(inverse) });

export function undo(history: History, info: Pick<ChangeInfo, 'id' | 'at' | 'author'>): Step {
  const last = history.past.at(-1);
  if (!last) return { history, emitted: null };
  const definition = replay(history.definition, last.inverse);
  return {
    history: { definition, past: history.past.slice(0, -1), future: [last, ...history.future] },
    emitted: emit(info, `Annuler : ${last.label}`, last.inverse, last.patches),
  };
}

export function redo(history: History, info: Pick<ChangeInfo, 'id' | 'at' | 'author'>): Step {
  const [next, ...future] = history.future;
  if (!next) return { history, emitted: null };
  const definition = replay(history.definition, next.patches);
  return {
    history: { definition, past: [...history.past, next], future },
    emitted: emit(info, `Rétablir : ${next.label}`, next.patches, next.inverse),
  };
}
