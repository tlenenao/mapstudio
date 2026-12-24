import { type Definition, parseDefinition } from '../schema/index.ts';
import { type Edited, edit, type JsonPatch, replay } from './patch.ts';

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

export const createHistory = (definition: Definition): History => ({ definition, past: [], future: [] });

export function commit(history: History, info: ChangeInfo, recipe: (draft: Definition) => void): Step {
  const { next, patches, inverse }: Edited = edit(history.definition, recipe);
  if (patches.length === 0) return { history, emitted: null };
  // ponytail: reads the whole definition, 15 ms with four full tables. Skip the untouched blocks if that shows.
  // Throws before anything changes. `next` is kept, not the copy, for the identity of the blocks.
  parseDefinition(next);
  const change: Change = { ...info, patches, inverse };
  const last = history.past.at(-1);
  // Negative when the clock went back, NaN when a date is not one: a new step then starts.
  const elapsed = last ? Date.parse(info.at) - Date.parse(last.at) : Number.NaN;
  const merges =
    last !== undefined &&
    history.future.length === 0 &&
    info.mergeKey !== undefined &&
    last.mergeKey === info.mergeKey &&
    last.patches.length + patches.length <= MERGE_PATCHES &&
    elapsed >= 0 &&
    elapsed < MERGE_WINDOW_MS;
  // The inverse of a then b is the inverse of b, then the inverse of a.
  const past = merges
    ? [
        ...history.past.slice(0, -1),
        { ...change, patches: [...last.patches, ...patches], inverse: [...inverse, ...last.inverse] },
      ]
    : [...history.past, change];
  return { history: { definition: next, past, future: [] }, emitted: change };
}

export function undo(history: History, info: Pick<ChangeInfo, 'id' | 'at' | 'author'>): Step {
  const last = history.past.at(-1);
  if (!last) return { history, emitted: null };
  const definition = replay(history.definition, last.inverse);
  return {
    history: { definition, past: history.past.slice(0, -1), future: [last, ...history.future] },
    emitted: { ...info, label: `Annuler : ${last.label}`, patches: last.inverse, inverse: last.patches },
  };
}

export function redo(history: History, info: Pick<ChangeInfo, 'id' | 'at' | 'author'>): Step {
  const [next, ...future] = history.future;
  if (!next) return { history, emitted: null };
  const definition = replay(history.definition, next.patches);
  return {
    history: { definition, past: [...history.past, next], future },
    emitted: { ...info, label: `Rétablir : ${next.label}`, patches: next.patches, inverse: next.inverse },
  };
}
