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
import { pageAfter } from './pages.ts';

export type EditorState = {
  history: History;
  // The one shown, from 0. Not in the history.
  page: number;
  // On that page.
  selection: readonly string[];
  // The selected block whose text is being typed.
  editing: string | null;
  readOnly: boolean;
};
export type EditorActions = {
  /** `author`: the person, unless said. To undo is always a gesture of the person. */
  change(label: string, recipe: (draft: Definition) => void, mergeKey?: string, author?: Author): void;
  undo(): void;
  redo(): void;
  /** Goes to the page of the first one. */
  select(ids: readonly string[]): void;
  setPage(page: number): void;
  // Null: ends the typing. Of a block that is not selected, or read only, does the same.
  edit(id: string | null): void;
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
    const existing = (history: History, page: number, ids: readonly string[]) => {
      const known = new Set(pageOf(history.definition, page).blocks.map(({ id }) => id));
      return ids.every((id) => known.has(id)) ? ids : ids.filter((id) => known.has(id));
    };
    const withSelection = (selection: readonly string[]) => {
      const { editing } = get();
      return { selection, editing: editing !== null && selection.includes(editing) ? editing : null };
    };
    const info = () => ({ id: deps.newId(), at: deps.now(), author: deps.author });
    const apply = ({ history, emitted }: Step, isBack = false) => {
      if (!emitted) return;
      const { history: before, page: shown, selection } = get();
      const page = pageAfter(before.definition, history.definition, shown, isBack);
      set({ history, page, ...withSelection(existing(history, page, selection)) });
      deps.onChange(emitted);
    };
    return {
      history: createHistory(definition),
      page: 0,
      selection: [],
      editing: null,
      readOnly: false,
      change(label, recipe, mergeKey, author = deps.author) {
        if (get().readOnly) return;
        apply(commit(get().history, { ...info(), author, label, ...(mergeKey && { mergeKey }) }, recipe));
      },
      undo() {
        if (!get().readOnly) apply(undo(get().history, info()), true);
      },
      redo() {
        if (!get().readOnly) apply(redo(get().history, info()), true);
      },
      select(ids) {
        const { history, selection, page: shown } = get();
        const at = history.definition.pages.findIndex(({ blocks }) => blocks.some(({ id }) => id === ids[0]));
        const page = at < 0 ? shown : at;
        const next = existing(history, page, ids);
        if (next.length !== selection.length || next.some((id, at) => id !== selection[at]))
          set({ page, ...withSelection(next) });
      },
      setPage(page) {
        const { history, page: shown } = get();
        if (page !== shown && history.definition.pages[page]) set({ page, ...withSelection([]) });
      },
      edit(id) {
        const { selection, readOnly } = get();
        set({ editing: id !== null && !readOnly && selection.includes(id) ? id : null });
      },
      setReadOnly: (readOnly) => set({ readOnly, ...(readOnly && { editing: null }) }),
    };
  });
}
