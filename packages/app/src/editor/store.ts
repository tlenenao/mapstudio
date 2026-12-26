import {
  type Author,
  type Change,
  commit,
  createHistory,
  type Definition,
  type History,
  pageOf,
  redo,
  type Step,
  undo,
} from '@mapstudio/core';
import { createStore, type StoreApi } from 'zustand/vanilla';

export type EditorState = {
  history: History;
  selection: readonly string[];
  // The selected block whose text is being typed.
  editing: string | null;
  readOnly: boolean;
  // A proposal is over the page: only the assistant writes, once it is applied.
  isHeld: boolean;
};
export type EditorActions = {
  /**
   * `author`: the person, unless said. To undo is always a gesture of the person. Under a proposal, what the person
   * began before is kept, such as an image being sent: see `release`.
   */
  change(label: string, recipe: (draft: Definition) => void, mergeKey?: string, author?: Author): void;
  undo(): void;
  redo(): void;
  select(ids: readonly string[]): void;
  // Null: ends the typing. Of a block that is not selected, or read only, does the same.
  edit(id: string | null): void;
  setReadOnly(value: boolean): void;
  /** False: something kept meanwhile no longer fits, and is given up. */
  setHeld(value: boolean): boolean;
  /** Writes what was kept: before the page goes away too. A proposal that is shown is then made again. */
  release(): void;
};
export type EditorDeps = {
  now: () => string;
  newId: () => string;
  author: Author;
  onChange: (change: Change) => void;
};
export type EditorStore = StoreApi<EditorState & EditorActions>;

export function createEditorStore(definition: Definition, deps: EditorDeps): EditorStore {
  return createStore<EditorState & EditorActions>()((set, get) => {
    // The same array when nothing goes away.
    const existing = (history: History, ids: readonly string[]) => {
      const known = new Set(pageOf(history.definition).blocks.map(({ id }) => id));
      return ids.every((id) => known.has(id)) ? ids : ids.filter((id) => known.has(id));
    };
    const withSelection = (selection: readonly string[]) => {
      const { editing } = get();
      return { selection, editing: editing !== null && selection.includes(editing) ? editing : null };
    };
    const info = () => ({ id: deps.newId(), at: deps.now(), author: deps.author });
    const apply = ({ history, emitted }: Step) => {
      if (!emitted) return;
      set({ history, ...withSelection(existing(history, get().selection)) });
      deps.onChange(emitted);
    };
    // Fails over a limit of the page.
    const stepOf = (
      ...[label, recipe, mergeKey, author = deps.author]: Parameters<EditorActions['change']>
    ): Step => commit(get().history, { ...info(), author, label, ...(mergeKey && { mergeKey }) }, recipe);
    let kept: Parameters<EditorActions['change']>[] = [];
    return {
      history: createHistory(definition),
      selection: [],
      editing: null,
      readOnly: false,
      isHeld: false,
      change(label, recipe, mergeKey, author = deps.author) {
        const { readOnly, isHeld } = get();
        if (readOnly) return;
        const step = stepOf(label, recipe, mergeKey, author);
        if (isHeld && author.kind !== 'assistant') kept.push([label, recipe, mergeKey, author]);
        else apply(step);
      },
      undo() {
        if (!get().readOnly && !get().isHeld) apply(undo(get().history, info()));
      },
      redo() {
        if (!get().readOnly && !get().isHeld) apply(redo(get().history, info()));
      },
      select(ids) {
        const { history, selection, isHeld } = get();
        if (isHeld) return;
        const next = existing(history, ids);
        if (next.length !== selection.length || next.some((id, at) => id !== selection[at]))
          set(withSelection(next));
      },
      edit(id) {
        const { selection, readOnly, isHeld } = get();
        set({ editing: id !== null && !readOnly && !isHeld && selection.includes(id) ? id : null });
      },
      setReadOnly: (readOnly) => set({ readOnly, ...(readOnly && { editing: null }) }),
      setHeld(isHeld) {
        set({ isHeld, ...(isHeld && { editing: null }) });
        if (isHeld) return true;
        get().release();
        const isWhole = kept.length === 0;
        kept = [];
        return isWhole;
      },
      release() {
        if (get().readOnly) return;
        const waiting = kept;
        kept = [];
        for (const one of waiting)
          try {
            apply(stepOf(...one));
          } catch {
            // Over a limit of the page as it is now: perhaps not once the proposal is closed.
            kept.push(one);
          }
      },
    };
  });
}
