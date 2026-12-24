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

export type EditorState = { history: History; selection: readonly string[]; readOnly: boolean };
export type EditorActions = {
  change(label: string, recipe: (draft: Definition) => void, mergeKey?: string): void;
  undo(): void;
  redo(): void;
  select(ids: readonly string[]): void;
  setReadOnly(value: boolean): void;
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
    const info = () => ({ id: deps.newId(), at: deps.now(), author: deps.author });
    const apply = ({ history, emitted }: Step) => {
      if (!emitted) return;
      set({ history, selection: existing(history, get().selection) });
      deps.onChange(emitted);
    };
    return {
      history: createHistory(definition),
      selection: [],
      readOnly: false,
      change(label, recipe, mergeKey) {
        if (get().readOnly) return;
        apply(commit(get().history, { ...info(), label, ...(mergeKey && { mergeKey }) }, recipe));
      },
      undo() {
        if (!get().readOnly) apply(undo(get().history, info()));
      },
      redo() {
        if (!get().readOnly) apply(redo(get().history, info()));
      },
      select(ids) {
        const { history, selection } = get();
        const next = existing(history, ids);
        if (next.length !== selection.length || next.some((id, at) => id !== selection[at]))
          set({ selection: next });
      },
      setReadOnly: (readOnly) => set({ readOnly }),
    };
  });
}
