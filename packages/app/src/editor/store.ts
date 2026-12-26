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
import { hasMark, setMark } from '../onboarding/tour.ts';
import { pageAfter } from './pages.ts';
import { groupOf } from './placement.ts';

export type EditorState = {
  history: History;
  // The one shown, from 0. Not in the history.
  page: number;
  // On that page.
  selection: readonly string[];
  // The selected block whose text is being typed.
  editing: string | null;
  readOnly: boolean;
  // A proposal is over the page: only the assistant writes, once it is applied.
  isHeld: boolean;
  // Of the person, on this computer: never in the document.
  isAdvanced: boolean;
};
export type EditorActions = {
  /**
   * `author`: the person, unless said. To undo is always a gesture of the person. Under a proposal, what the person
   * began before is kept, such as an image being sent: see `release`.
   */
  change(label: string, recipe: (draft: Definition) => void, mergeKey?: string, author?: Author): void;
  undo(): void;
  redo(): void;
  /** Goes to the page of the first one. In the advanced mode, with the whole of their groups, unless `alone`. */
  select(ids: readonly string[], alone?: boolean): void;
  setPage(page: number): void;
  // Null: ends the typing. Of a block that is not selected, or read only, does the same.
  edit(id: string | null): void;
  setReadOnly(value: boolean): void;
  setAdvanced(value: boolean): void;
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

const ADVANCED = 'mapstudio:advanced';
const withGroups = (ids: readonly string[], of: (id: string) => string[]) => [...new Set(ids.flatMap(of))];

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
    // The same array when nothing changes. A group that was whole stays so; a block taken alone stays alone.
    const regrouped = (before: Definition, after: Definition, ids: readonly string[]) => {
      if (!get().isAdvanced) return ids;
      const next = withGroups(ids, (id) =>
        groupOf(before, id).every((other) => ids.includes(other)) ? groupOf(after, id) : [id],
      );
      return next.length === ids.length ? ids : next;
    };
    const info = () => ({ id: deps.newId(), at: deps.now(), author: deps.author });
    const apply = ({ history, emitted }: Step, isBack = false) => {
      if (!emitted) return;
      const { history: before, page: shown, selection } = get();
      const page = pageAfter(before.definition, history.definition, shown, isBack);
      const kept = regrouped(before.definition, history.definition, selection);
      set({ history, page, ...withSelection(existing(history, page, kept)) });
      deps.onChange(emitted);
    };
    // Fails over a limit of the page.
    const stepOf = (
      ...[label, recipe, mergeKey, author = deps.author]: Parameters<EditorActions['change']>
    ): Step => commit(get().history, { ...info(), author, label, ...(mergeKey && { mergeKey }) }, recipe);
    let kept: Parameters<EditorActions['change']>[] = [];
    return {
      history: createHistory(definition),
      page: 0,
      selection: [],
      editing: null,
      readOnly: false,
      isHeld: false,
      isAdvanced: hasMark(ADVANCED),
      change(label, recipe, mergeKey, author = deps.author) {
        const { readOnly, isHeld } = get();
        if (readOnly) return;
        const step = stepOf(label, recipe, mergeKey, author);
        if (isHeld && author.kind !== 'assistant') kept.push([label, recipe, mergeKey, author]);
        else apply(step);
      },
      undo() {
        if (!get().readOnly && !get().isHeld) apply(undo(get().history, info()), true);
      },
      redo() {
        if (!get().readOnly && !get().isHeld) apply(redo(get().history, info()), true);
      },
      select(ids, alone = false) {
        const { history, selection, isHeld, isAdvanced, page: shown } = get();
        if (isHeld) return;
        const at = history.definition.pages.findIndex(({ blocks }) => blocks.some(({ id }) => id === ids[0]));
        const page = at < 0 ? shown : at;
        const wanted = isAdvanced && !alone ? withGroups(ids, (id) => groupOf(history.definition, id)) : ids;
        const next = existing(history, page, wanted);
        if (next.length !== selection.length || next.some((id, at) => id !== selection[at]))
          set({ page, ...withSelection(next) });
      },
      setPage(page) {
        const { history, page: shown, isHeld } = get();
        if (!isHeld && page !== shown && history.definition.pages[page]) set({ page, ...withSelection([]) });
      },
      edit(id) {
        const { selection, readOnly, isHeld } = get();
        set({ editing: id !== null && !readOnly && !isHeld && selection.includes(id) ? id : null });
      },
      setReadOnly: (readOnly) => set({ readOnly, ...(readOnly && { editing: null }) }),
      setAdvanced(isAdvanced) {
        set({ isAdvanced });
        setMark(ADVANCED, isAdvanced);
        if (isAdvanced) get().select(get().selection);
      },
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
