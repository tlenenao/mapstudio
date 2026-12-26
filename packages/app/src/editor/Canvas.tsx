import {
  bodyOf,
  type ComputedBlock,
  convert,
  type Definition,
  FORMATS,
  followed,
  pageOf,
  type Rect,
  type RichText,
  rectOf,
  roleOf,
  snap,
} from '@mapstudio/core';
import { Button, Toolbar, Tooltip } from '@mapstudio/ui';
import {
  type ComponentType,
  Fragment,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { isAutoSources, isAutoText, isListing } from '../blocks/automatic.ts';
import { writeText } from '../blocks/rich-text.ts';
import type TextEditorComponent from '../blocks/TextEditor.tsx';
import { questionOf } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import type { FreezeDialogProps, Freezer } from '../editions/FreezeDialog.tsx';
import type PrintPreviewComponent from '../export/PrintPreview.tsx';
import { isNowhere } from '../focus.ts';
import type { PageMaps } from '../map/useMaps.ts';
import { type Composition, decorIdOf } from '../page/compose.ts';
import { boxOf, PageView, placeStyle } from '../page/PageView.tsx';
import type { Saving } from '../persistence/useSync.ts';
import { exportEntryTexts } from '../texts/export-entry.ts';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import { blockOf, movedText, nameOf, placeOf } from './announce.ts';
import styles from './editor.module.css';
import type { FreeKind, Keys } from './free.ts';
import { dropTarget, type Point, type Tracking, track } from './gesture.ts';
import type { Follow } from './Handles.tsx';
import { type Command, commandOf, runCommand, type ZoomTo } from './keyboard.ts';
import type { PagesBar as PagesBarComponent } from './PagesBar.tsx';
import type { Asking, Palette as PaletteComponent } from './Palette.tsx';
import { focusShown } from './pages.ts';
import {
  clampFree,
  clampSpan,
  groupOf,
  moveBlock,
  moveFreeBlock,
  pageWith,
  resizeBlock,
  spanOf,
} from './placement.ts';
import type { EditorStore } from './store.ts';

const PX_PER_MM = convert(1, 'mm', 'px');
const SNAP_PX = 2;
const ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const [MIN_ZOOM, MAX_ZOOM] = [Math.min(...ZOOMS), Math.max(...ZOOMS)];
const clampZoom = (zoom: number) => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);
const percent = new Intl.NumberFormat('fr-FR', { style: 'percent' });
// A field where one writes keeps its own keys, and so does a dialog, with the lists that it opens elsewhere.
// What is only ticked has no use for the shortcuts with Ctrl; its arrows and its space are not commands beside the page.
// A browser without `:open` refuses the whole selector: there, a list keeps its keys closed too.
const KEEPS_KEYS = [
  'input:not([type="radio"], [type="checkbox"], [type="range"])',
  'textarea',
  CSS.supports('selector(:open)') ? 'select:open' : 'select',
  '[contenteditable=""], [contenteditable="true"]',
  'dialog, [role="dialog"], [role="alertdialog"], [role="listbox"]',
].join();

// What a gesture shows at one position of the pointer, and what its release writes. Null: nothing would change.
type Step = {
  // The place of the block, in millimetres.
  at: Rect;
  // When the gesture turns it.
  rotation?: number;
  // The other blocks that move with it.
  others?: ReadonlyMap<string, Pick<Step, 'at'>>;
  marks: readonly Rect[];
  write: (() => void) | null;
};
type Place = Pick<Step, 'at' | 'rotation'>;

// On demand: it weighs more than the page.
const loadTextEditor = () => import('../blocks/TextEditor.tsx');
const loadPalette = () => import('./Palette.tsx');
const loadAsking = () => import('../assistant/command.ts');
const loadExportDialog = () => import('../export/ExportDialog.tsx');
const loadFreezeDialog = () => import('../editions/FreezeDialog.tsx');
// Most documents have one page.
const loadPagesBar = () => import('./PagesBar.tsx');
// Once the page has a detached block.
const loadFree = () => import('./Handles.tsx');
// In the advanced mode.
const loadMany = () => import('./ManyLayer.tsx');
const loadPreview = () => import('../export/PrintPreview.tsx');

function hide(marks: Element) {
  for (const mark of marks.children) (mark as HTMLElement).style.display = 'none';
}
function show(marks: Element, rects: readonly Rect[]) {
  [...marks.children].forEach((mark, i) => {
    const { style } = mark as HTMLElement;
    const rect = rects[i];
    if (!rect) {
      style.display = 'none';
      return;
    }
    const { left, top, width, height } = boxOf(rect);
    Object.assign(style, { display: 'block', width, height, transform: `translate(${left}, ${top})` });
  });
}

/** The menu of the actions asks for an edition, and `onOpened` says that it was heard. Always the same function. */
export type Freeze = { isAsked: boolean; onOpened: () => void };

export function Canvas({
  store,
  composition,
  settled,
  saving,
  renew,
  onExportLost,
  freezing,
  maps,
  projection,
  announce,
  onAsk,
}: {
  store: EditorStore;
  composition: Composition;
  // Resolved once the page shows the last change.
  settled: () => Promise<Composition>;
  // For the export.
  saving: Saving | undefined;
  renew: DataSession['renew'] | undefined;
  onExportLost: ((isLost: boolean) => void) | undefined;
  // For the editions, asked for from the menu of the actions.
  freezing: (Freezer & Freeze) | undefined;
  // Null until they are loaded.
  maps: PageMaps | null;
  /** The local one, of the deployment. */
  projection: number | null;
  announce: (text: string) => void;
  // A request to the assistant. Undefined: it is off.
  onAsk: ((request: string) => void) | undefined;
}): ReactNode {
  const definition = useStore(store, ({ history }) => history.definition);
  const selection = useStore(store, (state) => state.selection);
  const readOnly = useStore(store, (state) => state.readOnly);
  const editing = useStore(store, (state) => state.editing);
  const isAdvanced = useStore(store, (state) => state.isAdvanced);
  const current = useStore(store, (state) => state.page);
  const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const gesture = useRef<Tracking | null>(null);
  // How many times a text was opened: each time is a step to undo.
  const session = useRef(0);
  // The blocks dropped since the page shown was asked for. They stay where they were dropped until a page that knows
  // the drop arrives, or they would jump back meanwhile.
  const dropped = useRef(new Map<string, Place & { age: number }>());
  // The definitions in the order of their arrival: a page in progress may be older than a drop.
  const ages = useRef({ last: 0, of: new WeakMap<Definition, number>() });
  const { id: pageId } = pageOf(definition, current);
  // -1 for a page that is not composed yet.
  const rank = composition.definition.pages.findIndex(({ id }) => id === pageId);
  const page = composition.document.pages[rank];
  const layout = composition.layouts[rank] ?? composition.layout;
  const isAlone = definition.pages.length === 1;
  // For what runs outside React.
  const shown = useRef({ composition, zoom, page, layout });
  shown.current = { composition, zoom, page, layout };
  const { width, height } = FORMATS[definition.parameters.format];

  // For the handles of the free block selected.
  const follow = useRef<Follow>(null);
  // Shows a block elsewhere than on the page, or back on it. The only styles that a gesture writes.
  const put = useCallback((id: string, place: Place | null) => {
    const at = place?.at;
    const { page, layout } = shown.current;
    const block = page?.blocks.find((other) => other.id === id);
    if (!block) return;
    // What is drawn around a map moves with it. The size of both only changes with the next page.
    const decor = decorIdOf(id);
    const whole = { ...block, rect: layout.rects[id] ?? block.rect };
    const isApart = page?.blocks.some((other) => other.id === decor);
    const all = `[data-block="${id}"], [data-block="${decor}"], [data-frame="${id}"]`;
    for (const element of scroller.current?.querySelectorAll<HTMLElement>(all) ?? []) {
      const base = placeStyle(element.dataset.block === id ? block : whole);
      const turned = placeStyle({ ...block, rotation: place?.rotation ?? block.rotation }).transform;
      const style = at
        ? {
            ...base,
            transform: `translate(${(at.x - whole.rect.x) * PX_PER_MM}px, ${(at.y - whole.rect.y) * PX_PER_MM}px) ${turned}`,
            ...((!isApart || element.dataset.frame) && {
              width: boxOf(at).width,
              height: boxOf(at).height,
            }),
            willChange: 'transform',
            zIndex: '1',
          }
        : { ...base, willChange: '', zIndex: '' };
      Object.assign(element.style, style);
    }
    follow.current?.(id, place);
  }, []);
  // Before the new page is painted.
  useLayoutEffect(() => {
    const age = ages.current.of.get(composition.definition) ?? 0;
    for (const [id, drop] of dropped.current) {
      if (drop.age <= age) dropped.current.delete(id);
      put(id, dropped.current.get(id) ?? null);
    }
    gesture.current?.refresh();
  }, [composition, put]);

  // `at` stays under the same point of the page: the pointer, or the middle of the view.
  const zoomTo = useCallback((next: number, at?: Point) => {
    const view = scroller.current;
    const sheet = overlay.current;
    if (!view || !sheet) return;
    gesture.current?.cancel();
    const area = view.getBoundingClientRect();
    const { x, y } = at ?? { x: area.x + area.width / 2, y: area.y + area.height / 2 };
    const before = sheet.getBoundingClientRect();
    const ratio = clampZoom(next) / shown.current.zoom;
    flushSync(() => setZoom(clampZoom(next)));
    const after = sheet.getBoundingClientRect();
    view.scrollBy(after.x + (x - before.x) * ratio - x, after.y + (y - before.y) * ratio - y);
  }, []);
  const zoomBy = useCallback(
    (to: ZoomTo) => {
      const now = shown.current.zoom;
      const view = scroller.current;
      if (to === 'in') zoomTo(ZOOMS.find((step) => step > now + 0.001) ?? MAX_ZOOM);
      else if (to === 'out') zoomTo(ZOOMS.findLast((step) => step < now - 0.001) ?? MIN_ZOOM);
      else if (to === 'actual') zoomTo(1);
      else if (view) {
        // Without the horizontal scrollbar, which goes away; the room of the other one is always kept.
        const { paddingLeft, paddingTop } = getComputedStyle(view);
        const [w, h] = [
          view.clientWidth - 2 * Number.parseFloat(paddingLeft),
          view.offsetHeight - 2 * (view.clientTop + Number.parseFloat(paddingTop)),
        ];
        zoomTo(Math.min(w / (width * PX_PER_MM), h / (height * PX_PER_MM)));
      }
    },
    [zoomTo, width, height],
  );
  const [PagesBar, setPagesBar] = useState<typeof PagesBarComponent | null>(null);
  useEffect(() => {
    if (isAlone) return;
    loadPagesBar().then(
      (loaded) => setPagesBar(() => loaded.PagesBar),
      () => announce(pagesTexts.notLoaded),
    );
  }, [isAlone, announce]);
  // The whole page at first, when its format changes, and when the bar of the pages comes or goes.
  useEffect(() => {
    void [isAlone, PagesBar];
    // Not in the effect itself, where React cannot render at once.
    const request = requestAnimationFrame(() => zoomBy('fit'));
    return () => cancelAnimationFrame(request);
  }, [zoomBy, isAlone, PagesBar]);

  const [free, setFree] = useState<Awaited<ReturnType<typeof loadFree>> | null>(null);
  const hasFree = pageOf(definition, current).blocks.some(({ placement }) => placement.mode === 'free');
  useEffect(() => {
    if (!hasFree || readOnly || free) return;
    loadFree().then(
      (loaded) => setFree(loaded),
      () => announce(texts.blocks.notLoaded),
    );
  }, [hasFree, readOnly, free, announce]);
  // For several blocks at once.
  const [ofMany, setMany] = useState<Awaited<ReturnType<typeof loadMany>> | null>(null);
  useEffect(() => {
    if (!isAdvanced || ofMany) return;
    loadMany().then(
      (loaded) => setMany(loaded),
      () => announce(texts.blocks.notLoaded),
    );
  }, [isAdvanced, ofMany, announce]);
  const many = isAdvanced ? ofMany : null;

  const focus = useCallback((id: string | null) => {
    const frame = id && overlay.current?.querySelector<HTMLElement>(`[data-frame="${id}"]`);
    (frame || scroller.current)?.focus();
  }, []);
  const run = useCallback(
    (command: Exclude<Command, { kind: 'zoom' }>, focuses: boolean) => {
      runCommand(command, {
        store,
        shown: { definition: shown.current.composition.definition, layout: shown.current.layout },
        ...{ free, many },
        announce,
        focus: focuses ? focus : () => {},
      });
    },
    [store, announce, focus, free, many],
  );
  useEffect(() => {
    const view = scroller.current;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      // Not for the map under the pointer.
      event.stopPropagation();
      const step = Math.min(Math.max(event.deltaY, -100), 100);
      zoomTo(shown.current.zoom * Math.exp(-step / 400), { x: event.clientX, y: event.clientY });
    };
    // A drag that ends beside the page is no click there.
    let beside = false;
    const isBeside = ({ target }: Event) =>
      !(target as Element).closest('[data-frame], [data-map], [data-handle]');
    const pointerdown = (event: Event) => {
      beside = isBeside(event);
    };
    const click = (event: Event) => {
      if (beside && isBeside(event)) run({ kind: 'deselect' }, false);
    };
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as Element;
      // The list of the pages has no use for those with Ctrl.
      const isKept = !!target.closest(KEEPS_KEYS) && !target.closest('[data-pages]');
      if (event.defaultPrevented || isKept) return;
      const command = commandOf(event);
      if (!command) return;
      const anywhere = command.kind === 'zoom' || command.kind === 'undo' || command.kind === 'redo';
      // Elsewhere, the arrows belong to the toolbars, and the focus stays.
      // A map that is moved has its own arrows, and keeps the focus.
      const inMap = !!target.closest('[data-map]');
      const onPage = !inMap && (isNowhere(target) || !!view?.contains(target));
      if (!anywhere && !onPage) return;
      // Without a selection, they scroll the page.
      if (!anywhere && store.getState().selection.length === 0) return;
      event.preventDefault();
      // Meant for the text, whose editor does not have the focus yet.
      if (onPage && store.getState().editing !== null && !['zoom', 'deselect'].includes(command.kind)) return;
      if (command.kind === 'zoom') zoomBy(command.to);
      else {
        // From the settings too: an undo may take away the block they belong to, or only the field in use.
        const panel = target.closest<HTMLElement>('[data-panel]');
        const pages = target.closest<HTMLElement>('[data-pages]');
        flushSync(() => run(command, onPage || !!panel));
        const isLost = document.activeElement === document.body;
        if (isLost) panel?.focus();
        // The focus follows the page that the undo shows, or the next key would act on another one.
        if (pages && (isLost || target.matches('[role="option"]')) && !focusShown(pages)) focus(null);
      }
    };
    // React would make it passive.
    view?.addEventListener('wheel', wheel, { passive: false, capture: true });
    view?.addEventListener('pointerdown', pointerdown);
    view?.addEventListener('click', click);
    addEventListener('keydown', keydown);
    return () => {
      view?.removeEventListener('wheel', wheel, { capture: true });
      view?.removeEventListener('pointerdown', pointerdown);
      view?.removeEventListener('click', click);
      removeEventListener('keydown', keydown);
    };
  }, [store, run, focus, zoomTo, zoomBy]);

  // The positions of a gesture belong to one page: any change of it, from here or elsewhere, ends the gesture.
  useEffect(() => {
    const startTyping = () => {
      session.current++;
      // Until the text has it: on the button of an insertion, a space would insert again.
      if (!scroller.current?.contains(document.activeElement)) scroller.current?.focus();
    };
    // Inserted from the settings, which are there before the page. Who went on elsewhere since is not called back.
    const here = document.activeElement;
    if (store.getState().editing !== null && (here === document.body || here?.closest('[data-panel]')))
      startTyping();
    return store.subscribe((state, before) => {
      if (state.history !== before.history)
        ages.current.of.set(state.history.definition, ++ages.current.last);
      if (state.readOnly || state.isHeld || state.history !== before.history || state.page !== before.page)
        gesture.current?.cancel();
      if (state.readOnly && before.editing !== null) announce(texts.editor.announce.readOnly);
      if (state.editing !== null && state.editing !== before.editing) startTyping();
    });
  }, [store, announce]);
  useEffect(() => () => gesture.current?.cancel(), []);

  const select = (id: string) => {
    const { selection } = store.getState();
    if (selection.length === 1 && selection[0] === id) return;
    if (many) return many.selectMany({ store, announce }, [id]);
    store.getState().select([id]);
    announce(placeOf(store.getState().history.definition, id));
  };

  const [TextEditor, setTextEditor] = useState<typeof TextEditorComponent | null>(null);
  const isWaiting = editing !== null && !TextEditor;
  const first = selection.length === 1 ? selection[0] : undefined;
  // The one chosen is live, and moves only while it is chosen.
  const chosen = blockOf(definition, first ?? '');
  const isMap = first !== undefined && chosen?.type === 'map';
  useEffect(() => {
    if (!maps) return;
    if (readOnly || !isMap) void maps.live.move(null);
    if (isMap) void maps.live.activate(first);
  }, [maps, readOnly, isMap, first]);
  // From the selection on, so that the editor is there when it is asked for.
  const mayEdit = !readOnly && chosen?.type === 'text';
  useEffect(() => {
    if (!mayEdit || TextEditor) return;
    let isCurrent = true;
    if (isWaiting) announce(texts.loading);
    loadTextEditor().then(
      (loaded) => {
        if (!isCurrent) return;
        setTextEditor(() => loaded.default);
        if (!isWaiting) return;
        const { history, edit } = store.getState();
        const block = blockOf(history.definition, editing);
        const isNew =
          block?.type === 'text' &&
          block.text.length === 0 &&
          history.past.at(-1)?.label === texts.editor.actions.insert;
        announce(isNew ? texts.editor.announce.inserted(nameOf(block)) : '');
        // The person went on elsewhere: the text must not take the focus from there.
        const here = document.activeElement;
        if (here !== document.body && !scroller.current?.contains(here)) edit(null);
      },
      () => {
        if (!isCurrent || !isWaiting) return;
        store.getState().edit(null);
        announce(texts.textEditor.notLoaded);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [store, announce, mayEdit, isWaiting, editing, TextEditor]);
  // Without room on the page, there is no place to write.
  useEffect(() => {
    if (editing === null || composition.definition !== store.getState().history.definition) return;
    if (!page?.blocks.some(({ id }) => id === editing)) store.getState().edit(null);
  }, [store, editing, composition, page]);

  const open = (id: string) => {
    const block = blockOf(store.getState().history.definition, id);
    if (block?.type !== 'text') return;
    if (store.getState().readOnly) announce(texts.editor.announce.readOnly);
    else if (isAutoSources(block)) announce(texts.blocks.automatic);
    else store.getState().edit(id);
  };
  // False when nothing was written: read only, or over a limit of the definition.
  const write = (id: string, text: RichText): boolean => {
    const { history, change } = store.getState();
    const { composition } = shown.current;
    const written = blockOf(history.definition, id);
    // Nor in the instant before the page is composed again.
    if (
      written &&
      isAutoText(written) &&
      (composition.isWaiting || questionOf(history.definition) !== questionOf(composition.definition))
    )
      return false;
    try {
      change(
        texts.editor.actions.edit,
        (draft) => {
          const block = blockOf(draft, id);
          if (block?.type !== 'text') return;
          block.mode = 'locked';
          if (isListing(block)) block.role = 'body';
          writeText(block.text, text);
        },
        `block-${id}-text-${session.current}`,
      );
    } catch {
      // Too large to be stored.
    }
    return store.getState().history !== history;
  };

  const stepOf = (
    id: string,
    kind: 'move' | 'resize' | FreeKind,
    from: Rect,
    by: Point,
    point: Point,
    keys: Keys | undefined,
  ): Step | null => {
    const { layout } = shown.current;
    const { history, change } = store.getState();
    const { definition } = history;
    const block = blockOf(definition, id);
    if (!block || !Object.hasOwn(layout.rects, id)) return null;
    const { actions } = texts.editor;
    if (kind !== 'move' && kind !== 'resize')
      return (free && keys && free.stepOf(block, kind, by, point, keys, { store, announce })) ?? null;
    if (kind === 'resize' && block.placement.mode === 'grid') {
      const at = {
        ...from,
        width: Math.max(from.width + by.x, layout.grid.cellWidth),
        height: Math.max(from.height + by.y, layout.grid.cellHeight),
      };
      const now = spanOf(layout.grid, from);
      const span = clampSpan(
        definition,
        block.placement.slot,
        spanOf(layout.grid, at),
        pageWith(definition, id),
      );
      const { width, height } = rectOf(layout.grid, { col: 0, row: 0, ...span });
      return {
        at,
        marks: [{ ...from, width, height }],
        write:
          span.cols === now.cols && span.rows === now.rows
            ? null
            : () => {
                change(actions.resize, (draft) => resizeBlock(draft, id, span));
                announce(texts.editor.announce.size(nameOf(block), span));
              },
      };
    }
    // On the lines of the page and of the blocks that do not move.
    const snapTo = (box: Rect, moving: readonly string[]) => {
      const line = 1 / (shown.current.zoom * PX_PER_MM);
      const others = Object.entries(layout.rects).flatMap(([other, rect]) =>
        moving.includes(other) ? [] : [uprightOf(other, rect)],
      );
      const { dx, dy, guides } = snap(box, [{ x: 0, y: 0, width, height }, ...others], SNAP_PX * line);
      const marks = guides.map(({ axis, position }) =>
        axis === 'x'
          ? { x: position - line / 2, y: 0, width: line, height }
          : { x: 0, y: position - line / 2, width, height: line },
      );
      return { dx, dy, marks };
    };
    // As the eye sees it, when it is turned.
    const uprightOf = (other: string, rect: Rect) => {
      const placement = blockOf(definition, other)?.placement;
      const rotation = placement?.mode === 'free' ? placement.rotation : 0;
      return free && rotation !== 0 ? free.boundsOf({ rect, rotation }) : rect;
    };
    if (many && store.getState().selection.length > 1)
      return many.moveStep({ store, announce }, id, from, by, snapTo);
    const says = () => announce(movedText(store.getState(), id));
    const near = { ...from, x: from.x + by.x, y: from.y + by.y };
    if (block.placement.mode === 'grid') {
      const { slot, index, marker } = dropTarget(pageWith(definition, id), layout, id, point);
      return {
        at: near,
        marks: [marker],
        write: () => {
          change(actions.move, (draft) => moveBlock(draft, id, slot, index));
          says();
        },
      };
    }
    const kept = clampFree(definition, near);
    const { dx, dy, marks } = snapTo(uprightOf(id, kept), [id]);
    const at = clampFree(definition, { ...kept, x: kept.x + dx, y: kept.y + dy });
    return {
      at,
      marks,
      write: () => {
        change(actions.move, (draft) => moveFreeBlock(draft, id, at.x, at.y));
        says();
      },
    };
  };

  const begin = (event: PointerEvent<HTMLElement>, id: string, kind: 'move' | 'resize' | FreeKind) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (kind !== 'move' || !store.getState().selection.includes(id)) select(id);
    const { selection: ids } = store.getState();
    const sheet = overlay.current;
    const frame = sheet?.querySelector<HTMLElement>(`[data-frame="${id}"]`);
    const spots = marks.current;
    if (!sheet || !frame || !spots) return;
    if (store.getState().readOnly) {
      const end = (at: Point | null) => at && announce(texts.editor.announce.readOnly);
      gesture.current = track(event.nativeEvent, frame, { frame() {}, end });
      return;
    }
    const onPage = ({ x, y }: Point) => {
      const box = sheet.getBoundingClientRect();
      const scale = shown.current.zoom * PX_PER_MM;
      return { x: (x - box.x) / scale, y: (y - box.y) / scale };
    };
    const start = onPage({ x: event.clientX, y: event.clientY });
    // Where the block was seen when it began to move. The page may change under it since.
    let from: Rect | undefined;
    const keys = free?.watchKeys(event.nativeEvent, () => gesture.current?.refresh());
    const stepAt = (pointer: Point) => {
      const { rects } = shown.current.layout;
      from ??= dropped.current.get(id)?.at ?? (Object.hasOwn(rects, id) ? rects[id] : undefined);
      const point = onPage(pointer);
      return from
        ? stepOf(id, kind, from, { x: point.x - start.x, y: point.y - start.y }, point, keys)
        : null;
    };
    const placeIn = (step: Step, one: string): Place | undefined =>
      one === id ? step : step.others?.get(one);
    gesture.current = track(event.nativeEvent, frame, {
      frame(pointer) {
        const step = stepAt(pointer);
        if (!step) return;
        for (const one of ids) {
          const place = placeIn(step, one);
          if (place) put(one, place);
        }
        show(spots, step.marks);
      },
      end(pointer) {
        hide(spots);
        const { history } = store.getState();
        const step = pointer && stepAt(pointer);
        step?.write?.();
        const { definition } = store.getState().history;
        for (const one of ids) {
          const place = step && placeIn(step, one);
          if (place && store.getState().history !== history) {
            const drop = { ...place, age: ages.current.of.get(definition) ?? 0 };
            dropped.current.set(one, drop);
            // No page will come: back to its place on the last one.
            settled().catch(() => {
              if (dropped.current.get(one) !== drop) return;
              dropped.current.delete(one);
              put(one, null);
            });
          }
          put(one, dropped.current.get(one) ?? null);
        }
      },
    });
  };

  // While it is open.
  const [ExportDialog, setExportDialog] = useState<ComponentType<FreezeDialogProps> | null>(null);
  const isFreezing = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  // From the press on its button to its closing by the person.
  const exporting = useRef(false);
  useEffect(
    () => () => {
      if (exporting.current) onExportLost?.(true);
    },
    [onExportLost],
  );
  // A block alone, or the page.
  const [exported, setExported] = useState<string>();
  const openExport = useCallback(
    (block?: string, freeze = false) => {
      // An edition on its way is not given up for an export.
      if (ExportDialog && isFreezing.current) return document.querySelector('dialog')?.focus();
      isFreezing.current = freeze;
      exporting.current = true;
      setExported(block);
      onExportLost?.(false);
      // Its toolbar would cover the dialog.
      store.getState().edit(null);
      if (ExportDialog && !freeze) return document.querySelector('dialog')?.focus();
      announce(texts.loading);
      const load: () => Promise<{ default: ComponentType<FreezeDialogProps> }> = freeze
        ? loadFreezeDialog
        : loadExportDialog;
      load().then(
        (loaded) => {
          setExportDialog(() => loaded.default);
          announce('');
        },
        () => {
          exporting.current = false;
          isFreezing.current = false;
          announce(exportEntryTexts.notLoaded);
        },
      );
    },
    [store, announce, onExportLost, ExportDialog],
  );
  const { isAsked = false, onOpened } = freezing ?? {};
  useEffect(() => {
    if (!isAsked) return;
    onOpened?.();
    openExport(undefined, true);
  }, [isAsked, onOpened, openExport]);

  const [PrintPreview, setPrintPreview] = useState<typeof PrintPreviewComponent | null>(null);
  const openPreview = useCallback(() => {
    // What is typed is not on the page yet.
    store.getState().edit(null);
    announce(texts.loading);
    loadPreview().then(
      (loaded) => {
        setPrintPreview(() => loaded.default);
        announce('');
      },
      () => announce(exportEntryTexts.notLoaded),
    );
  }, [store, announce]);
  // While it is open.
  const [palette, setPalette] = useState<{
    Palette: typeof PaletteComponent;
    asking: Asking | null;
  } | null>(null);
  const openPalette = useRef(() => {});
  openPalette.current = () => {
    if (store.getState().isHeld) return announce(texts.editor.announce.held);
    Promise.all([loadPalette(), onAsk && loadAsking()]).then(
      ([{ Palette }, assistant]) => {
        const { selection, history, isHeld } = store.getState();
        // A proposal came while it was loading.
        if (isHeld) return announce(texts.editor.announce.held);
        const names = selection.flatMap((id) => {
          const block = blockOf(history.definition, id);
          return block ? [nameOf(block)] : [];
        });
        setPalette({ Palette, asking: (onAsk && assistant?.askingOf(names, onAsk)) ?? null });
      },
      () => announce(texts.editor.menuNotLoaded),
    );
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { ctrlKey, metaKey, altKey, shiftKey, key, target } = event;
      if (!(ctrlKey || metaKey) || altKey || shiftKey || key.toLowerCase() !== 'k') return;
      // The browser would search the web.
      event.preventDefault();
      if (!(target as Element).closest('dialog, [role="dialog"], [role="alertdialog"]'))
        openPalette.current();
    };
    // Before the fields, which keep their keys.
    addEventListener('keydown', press, true);
    return () => removeEventListener('keydown', press, true);
  }, []);

  const typed = TextEditor && editing;
  const held = !readOnly && first !== typed && page?.blocks.find(({ id }) => id === first);
  const invitation = composition.problems.some(({ kind }) => kind === 'error')
    ? texts.blocks.noFacts
    : texts.blocks.nothingToSay;
  const frameOf = ({ id, rotation, content, ...shown }: ComputedBlock) => {
    const block = blockOf(definition, id);
    if (!block) return null;
    // A map is smaller than its block.
    const rect = layout.rects[id] ?? shown.rect;
    const isSelected = selection.includes(id);
    const isAuto = isAutoText(block) || isListing(block);
    // The words of older data cannot be taken up: it opens with the next ones.
    const isTyped = id === typed && !(isAuto && composition.isWaiting);
    const written = composition.written.get(id)?.text ?? [];
    const isBlank =
      isAuto &&
      !isTyped &&
      !composition.isWaiting &&
      content.kind === 'text' &&
      content.paragraphs.length === 0;
    const frame = (
      <button
        type="button"
        data-frame={id}
        className={styles.frame}
        style={placeStyle({ rect, rotation })}
        aria-label={[
          texts.editor.announce.block(nameOf(block)),
          ...(groupOf(definition, id).length > 1 ? [texts.editor.announce.inGroup] : []),
          ...(isBlank ? [invitation] : []),
        ].join('. ')}
        aria-pressed={isSelected}
        // The editor laid over it takes its place.
        tabIndex={isTyped ? -1 : undefined}
        // Among several, the focus goes from block to block, and the selection stays. The one of now: a press adds to it
        // just before the focus.
        onFocus={() => store.getState().selection.length > 1 || select(id)}
        onClick={() => select(id)}
        onDoubleClick={() => open(id)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !isSelected || block.type !== 'text') return;
          event.preventDefault();
          open(id);
        }}
        onPointerDown={(event) => begin(event, id, 'move')}
      >
        {isBlank && <span className={styles.invitation}>{invitation}</span>}
        {id === first && !isTyped && !readOnly && block.placement.mode === 'grid' && (
          <span
            className={styles.handle}
            data-handle
            onPointerDown={(event) => {
              event.stopPropagation();
              begin(event, id, 'resize');
            }}
          />
        )}
      </button>
    );
    return (
      <Fragment key={id}>
        {frame}
        {isTyped && TextEditor && block.type === 'text' && (
          <div className={styles.typing} style={placeStyle({ rect, rotation })}>
            <TextEditor
              text={isAuto ? written : block.text}
              role={roleOf(composition.definition, block.role)}
              theme={composition.document.theme}
              body={bodyOf(composition.definition, id, layout.grid)}
              onChange={(text) => write(id, text)}
              onUndo={() => run({ kind: 'undo' }, true)}
              onRedo={() => run({ kind: 'redo' }, true)}
              onClose={() => {
                focus(id);
                store.getState().edit(null);
              }}
              announce={announce}
            />
          </div>
        )}
      </Fragment>
    );
  };

  const renderMap =
    maps &&
    (({ id, rect, alt }: ComputedBlock) => {
      const block = blockOf(definition, id) ?? blockOf(composition.definition, id);
      if (block?.type !== 'map') return null;
      return (
        <maps.LiveMap
          {...{ live: maps.live, rect, alt, zoom }}
          block={followed(block, pageWith(definition, id).blocks)}
          extent={composition.extents.get(id)}
          where={composition.wheres.get(id) ?? {}}
          local={projection}
          background={composition.document.theme.colors.background}
          onDone={() => focus(id)}
        />
      );
    });
  // Slow to render, and the same at each press of a key on the page.
  const toolbar = useMemo(() => {
    const { zoom: labels, tools } = texts.editor;
    // Never disabled: a button that goes out under the focus loses it.
    const historyButton = (kind: 'undo' | 'redo', shortcut: string) => (
      <Tooltip text={texts.editor[kind]} shortcut={shortcut}>
        <Button
          data-tour={kind}
          aria-label={`${texts.editor[kind]} (${shortcut})`}
          onPress={() => run({ kind }, false)}
        >
          {texts.editor[kind]}
        </Button>
      </Tooltip>
    );
    const zoomButton = (to: ZoomTo, shortcut: string, face: string) => (
      <Tooltip text={labels[to]} shortcut={shortcut}>
        <Button
          aria-label={to === 'actual' ? `${labels[to]}, ${face}` : labels[to]}
          onPress={() => zoomBy(to)}
        >
          {face}
        </Button>
      </Tooltip>
    );
    return (
      <Toolbar label={tools}>
        {historyButton('undo', 'Ctrl+Z')}
        {historyButton('redo', 'Ctrl+Maj+Z')}
        {zoomButton('out', 'Ctrl+−', '−')}
        {zoomButton('actual', 'Ctrl+1', percent.format(zoom))}
        {zoomButton('in', 'Ctrl++', '+')}
        {zoomButton('fit', 'Ctrl+0', '⤢')}
        <div className={styles.end}>
          {/* Of the block selected: the bar of the page is the one it has. Its room is kept: another line in the bar
              would move the page under the pointer, or the block that has the focus out of a small window. */}
          {saving && (
            <span style={{ visibility: first === undefined ? 'hidden' : undefined }}>
              <Button onPress={() => openExport(first)}>{exportEntryTexts.openBlock}</Button>
            </span>
          )}
          <Button onPress={openPreview}>{exportEntryTexts.preview}</Button>
          {saving && (
            <Button ref={opener} data-tour="export" onPress={() => openExport()}>
              {exportEntryTexts.open}
            </Button>
          )}
        </div>
      </Toolbar>
    );
  }, [run, zoomBy, zoom, saving, openExport, openPreview, first]);
  return (
    <>
      {toolbar}
      {PrintPreview && (
        <PrintPreview composition={composition} maps={maps} onClose={() => setPrintPreview(null)} />
      )}
      {palette && (
        <palette.Palette
          context={{
            store,
            run: (command) => run(command, true),
            zoom: zoomBy,
            openExport: saving && openExport,
            openPreview,
            many,
            origin: freezing,
            announce,
          }}
          asking={palette.asking}
          onClose={() => setPalette(null)}
        />
      )}
      {ExportDialog && saving && (
        <ExportDialog
          // Another choice starts again.
          key={exported}
          block={exported}
          composition={composition}
          page={Math.max(rank, 0)}
          settled={settled}
          saving={saving}
          renew={renew}
          prints={maps?.prints}
          onHide={
            maps && !readOnly
              ? (id, layer) => maps.hideLayer(store, id, layer, composition.maps?.get(id))
              : undefined
          }
          {...(exported === undefined && !isFreezing.current && { opener })}
          freezer={freezing}
          onFrozen={announce}
          // The bar of an open text would cover it.
          onFocus={() => store.getState().edit(null)}
          onSelect={(id) => {
            // It may be on another page.
            flushSync(() => select(id));
            focus(id);
          }}
          onClose={() => {
            exporting.current = false;
            isFreezing.current = false;
            setExportDialog(null);
          }}
        />
      )}
      {/* A file holds the maps of all the pages: those of the others are opened for it, as pictures, and only then. */}
      {(PrintPreview || (ExportDialog && saving)) && (
        <div className={styles.host} aria-hidden="true" inert>
          {composition.document.pages.flatMap(({ blocks }, i) =>
            i === rank ? [] : blocks.map((block) => <Fragment key={block.id}>{renderMap?.(block)}</Fragment>),
          )}
        </div>
      )}
      {/* It takes the focus when its last block is removed. Tab stops on it when there is no block to stop on:
          the number of the page, composed too, is not one. */}
      <section
        ref={scroller}
        className={styles.canvas}
        data-tour="block"
        aria-label={texts.editor.page}
        tabIndex={pageOf(definition, current).blocks.length ? -1 : 0}
      >
        <div
          className={styles.sheet}
          data-tour={many ? 'many' : undefined}
          style={{ width: width * PX_PER_MM * zoom, height: height * PX_PER_MM * zoom }}
        >
          <div
            className={styles.scaled}
            style={{ transform: `scale(${zoom})`, ['--ms-zoom' as string]: zoom }}
          >
            {page && (
              <PageView
                page={page}
                document={composition.document}
                edges="trim"
                typed={typed}
                renderMap={renderMap ?? undefined}
                overlay={
                  // An application: a screen reader leaves the arrows to the blocks.
                  <div
                    ref={overlay}
                    className={styles.overlay}
                    role="application"
                    data-read-only={readOnly || undefined}
                    aria-label={texts.editor.blocks}
                  >
                    {page.blocks.map(frameOf)}
                    <div ref={marks} aria-hidden="true">
                      <div className={styles.mark} data-marker />
                      <div className={styles.mark} data-marker />
                    </div>
                    {many && (
                      <many.ManyLayer
                        {...{ layout, width }}
                        writing={{ store, announce }}
                        keeps={KEEPS_KEYS}
                        origin={freezing}
                        run={(command) => run(command, true)}
                      />
                    )}
                  </div>
                }
              />
            )}
            {free && held && (
              <free.Handles
                key={first}
                {...{ follow, zoom, width, height, layout, held, begin }}
                block={chosen}
              />
            )}
          </div>
        </div>
      </section>
      {PagesBar && <PagesBar {...{ store, composition, announce }} onAlone={() => focus(null)} />}
    </>
  );
}
