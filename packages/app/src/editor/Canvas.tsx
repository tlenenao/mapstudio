import { type ComputedBlock, convert, FORMATS, pageOf, type Rect, rectOf, snap } from '@mapstudio/core';
import { Button, Toolbar, Tooltip } from '@mapstudio/ui';
import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import type { Composition } from '../page/compose.ts';
import { boxOf, PageView, placeStyle } from '../page/PageView.tsx';
import { texts } from '../texts.ts';
import { blockOf, nameOf, placeOf } from './announce.ts';
import styles from './editor.module.css';
import { dropTarget, type Point, track } from './gesture.ts';
import { commandOf, runCommand, type ZoomTo } from './keyboard.ts';
import { clampSpan, moveBlock, moveFreeBlock, resizeBlock, spanOf } from './placement.ts';
import type { EditorStore } from './store.ts';

const PX_PER_MM = convert(1, 'mm', 'px');
const SNAP_PX = 2;
const ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const [MIN_ZOOM, MAX_ZOOM] = [Math.min(...ZOOMS), Math.max(...ZOOMS)];
const clampZoom = (zoom: number) => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);
const percent = new Intl.NumberFormat('fr-FR', { style: 'percent' });
// A field keeps its own keys, and an open dialog hides the page.
const KEEPS_KEYS =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="alertdialog"]';

// What a gesture shows at one position of the pointer, and what its release writes. Null: nothing would change.
type Step = {
  style: Partial<Record<'transform' | 'width' | 'height', string>>;
  marks: readonly Rect[];
  write: (() => void) | null;
};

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

export function Canvas({
  store,
  composition,
  settled,
  announce,
}: {
  store: EditorStore;
  composition: Composition;
  // Resolved once the page shows the last change.
  settled: () => Promise<unknown>;
  announce: (text: string) => void;
}): ReactNode {
  const definition = useStore(store, ({ history }) => history.definition);
  const selection = useStore(store, (state) => state.selection);
  const readOnly = useStore(store, (state) => state.readOnly);
  const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  // How to give up the gesture under way, and how to put back the block of the last one.
  const giveUp = useRef(() => {});
  const putBack = useRef(() => {});
  // For what runs outside React.
  const shown = useRef({ composition, zoom });
  shown.current = { composition, zoom };
  const [page] = composition.document.pages;
  const { width, height } = FORMATS[page?.format ?? 'a4-portrait'];

  // `at` stays under the same point of the page: the pointer, or the middle of the view.
  const zoomTo = useCallback((next: number, at?: Point) => {
    const view = scroller.current;
    const sheet = overlay.current;
    if (!view || !sheet) return;
    giveUp.current();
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
        const { paddingLeft, paddingTop } = getComputedStyle(view);
        const [w, h] = [
          view.clientWidth - 2 * Number.parseFloat(paddingLeft),
          view.clientHeight - 2 * Number.parseFloat(paddingTop),
        ];
        zoomTo(Math.min(w / (width * PX_PER_MM), h / (height * PX_PER_MM)));
      }
    },
    [zoomTo, width, height],
  );
  // The whole page at first, and when its format changes.
  useEffect(() => {
    // Not in the effect itself, where React cannot render at once.
    const request = requestAnimationFrame(() => zoomBy('fit'));
    return () => cancelAnimationFrame(request);
  }, [zoomBy]);

  useEffect(() => {
    const view = scroller.current;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const step = Math.min(Math.max(event.deltaY, -100), 100);
      zoomTo(shown.current.zoom * Math.exp(-step / 400), { x: event.clientX, y: event.clientY });
    };
    const focus = (id: string | null) => {
      const frame = id && overlay.current?.querySelector<HTMLElement>(`[data-frame="${id}"]`);
      (frame || view)?.focus();
    };
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as Element;
      if (event.defaultPrevented || target.closest(KEEPS_KEYS)) return;
      const command = commandOf(event);
      if (!command) return;
      const anywhere = command.kind === 'zoom' || command.kind === 'undo' || command.kind === 'redo';
      // Elsewhere, the arrows belong to the toolbars.
      if (!anywhere && target !== document.body && !view?.contains(target)) return;
      // Without a selection, they scroll the page.
      if (!anywhere && store.getState().selection.length === 0) return;
      event.preventDefault();
      if (command.kind === 'zoom') zoomBy(command.to);
      else runCommand(command, { store, layout: shown.current.composition.layout, announce, focus });
    };
    // React would make it passive.
    view?.addEventListener('wheel', wheel, { passive: false });
    addEventListener('keydown', keydown);
    return () => {
      view?.removeEventListener('wheel', wheel);
      removeEventListener('keydown', keydown);
    };
  }, [store, announce, zoomTo, zoomBy]);

  // The positions of a gesture belong to one page: any change of it, from here or elsewhere, ends the gesture.
  useEffect(
    () =>
      store.subscribe((state, before) => {
        if (state.readOnly || state.history !== before.history) giveUp.current();
      }),
    [store],
  );
  useEffect(() => () => giveUp.current(), []);

  const select = (id: string) => {
    if (store.getState().selection[0] === id) return;
    store.getState().select([id]);
    announce(placeOf(store.getState().history.definition, id));
  };

  const stepOf = (id: string, kind: 'move' | 'resize', dx: number, dy: number, point: Point): Step | null => {
    const { layout } = shown.current.composition;
    const { history, change } = store.getState();
    const { definition } = history;
    const block = blockOf(definition, id);
    if (!block || !Object.hasOwn(layout.rects, id)) return null;
    const { actions } = texts.editor;
    const moved = (x: number, y: number) => {
      const turn = block.placement.mode === 'free' ? block.placement.rotation : 0;
      return `translate(${x * PX_PER_MM}px, ${y * PX_PER_MM}px) ${placeStyle({ rect, rotation: turn }).transform}`;
    };
    const rect = layout.rects[id] as Rect;
    if (kind === 'resize' && block.placement.mode === 'grid') {
      const size = {
        width: Math.max(rect.width + dx, layout.grid.cellWidth),
        height: Math.max(rect.height + dy, layout.grid.cellHeight),
      };
      const now = spanOf(layout.grid, rect);
      const span = clampSpan(definition, block.placement.slot, spanOf(layout.grid, size));
      const { width, height } = rectOf(layout.grid, { col: 0, row: 0, ...span });
      return {
        style: { width: `${size.width * PX_PER_MM}px`, height: `${size.height * PX_PER_MM}px` },
        marks: [{ ...rect, width, height }],
        write:
          span.cols === now.cols && span.rows === now.rows
            ? null
            : () => {
                change(actions.resize, (draft) => resizeBlock(draft, id, span));
                announce(texts.editor.announce.size(nameOf(block), span));
              },
      };
    }
    const says = () => announce(placeOf(store.getState().history.definition, id));
    if (block.placement.mode === 'grid') {
      const { slot, index, marker } = dropTarget(pageOf(definition), layout, id, point);
      return {
        style: { transform: moved(dx, dy) },
        marks: [marker],
        write: () => {
          change(actions.move, (draft) => moveBlock(draft, id, slot, index));
          says();
        },
      };
    }
    const from = block.placement.rect;
    const near = { ...from, x: from.x + dx, y: from.y + dy };
    const line = 1 / (shown.current.zoom * PX_PER_MM);
    const others = Object.entries(layout.rects).flatMap(([other, box]) => (other === id ? [] : [box]));
    const aligned = snap(near, [{ x: 0, y: 0, width, height }, ...others], SNAP_PX * line);
    return {
      style: { transform: moved(dx + aligned.dx, dy + aligned.dy) },
      marks: aligned.guides.map(({ axis, position }) =>
        axis === 'x'
          ? { x: position - line / 2, y: 0, width: line, height }
          : { x: 0, y: position - line / 2, width, height: line },
      ),
      write: () => {
        change(actions.move, (draft) => moveFreeBlock(draft, id, near.x + aligned.dx, near.y + aligned.dy));
        says();
      },
    };
  };

  const begin = (event: PointerEvent<HTMLElement>, id: string, kind: 'move' | 'resize') => {
    if (!event.isPrimary || event.button !== 0) return;
    select(id);
    const sheet = overlay.current;
    const block = sheet?.parentElement?.querySelector<HTMLElement>(`[data-block="${id}"]`);
    const frame = sheet?.querySelector<HTMLElement>(`[data-frame="${id}"]`);
    const spots = marks.current;
    if (store.getState().readOnly || !sheet || !block || !frame || !spots) return;
    putBack.current();
    const onPage = ({ x, y }: Point) => {
      const box = sheet.getBoundingClientRect();
      const scale = shown.current.zoom * PX_PER_MM;
      return { x: (x - box.x) / scale, y: (y - box.y) / scale };
    };
    const start = onPage({ x: event.clientX, y: event.clientY });
    const stepAt = (at: Point) => {
      const point = onPage(at);
      return stepOf(id, kind, point.x - start.x, point.y - start.y, point);
    };
    const restore = () => {
      putBack.current = () => {};
      const latest = shown.current.composition.document.pages[0]?.blocks.find((other) => other.id === id);
      for (const { style } of [block, frame]) {
        Object.assign(style, { willChange: '', zIndex: '' }, latest && placeStyle(latest));
      }
    };
    giveUp.current = track(event.nativeEvent, frame, {
      frame(at) {
        const step = stepAt(at);
        if (!step) return;
        for (const { style } of [block, frame]) {
          Object.assign(style, { willChange: 'transform', zIndex: '1' }, step.style);
        }
        show(spots, step.marks);
      },
      end(at) {
        hide(spots);
        const { history } = store.getState();
        if (at) stepAt(at)?.write?.();
        if (store.getState().history === history) {
          restore();
          return;
        }
        // The block stays where it was dropped until the page shows the change, or it would jump back meanwhile.
        putBack.current = restore;
        const done = () => {
          if (putBack.current === restore) restore();
        };
        settled().then(done, done);
      },
    });
  };

  const frameOf = ({ id, rect, rotation }: ComputedBlock) => {
    const block = blockOf(definition, id);
    if (!block) return null;
    const isSelected = selection.includes(id);
    return (
      <button
        key={id}
        type="button"
        data-frame={id}
        className={styles.frame}
        style={placeStyle({ rect, rotation })}
        aria-label={texts.editor.announce.block(nameOf(block))}
        aria-pressed={isSelected}
        onFocus={() => select(id)}
        onClick={() => select(id)}
        onPointerDown={(event) => begin(event, id, 'move')}
      >
        {isSelected && !readOnly && block.placement.mode === 'grid' && (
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
  };

  const { zoom: labels } = texts.editor;
  const zoomButton = (to: ZoomTo, shortcut: string, face: string) => (
    <Tooltip text={labels[to]} shortcut={shortcut}>
      <Button aria-label={to === 'actual' ? `${labels[to]}, ${face}` : labels[to]} onPress={() => zoomBy(to)}>
        {face}
      </Button>
    </Tooltip>
  );
  return (
    <>
      <Toolbar label={labels.label}>
        {zoomButton('out', 'Ctrl+−', '−')}
        {zoomButton('actual', 'Ctrl+1', percent.format(zoom))}
        {zoomButton('in', 'Ctrl++', '+')}
        {zoomButton('fit', 'Ctrl+0', '⤢')}
      </Toolbar>
      {/* It takes the focus when its last block is removed. */}
      <section ref={scroller} className={styles.canvas} aria-label={texts.editor.page} tabIndex={-1}>
        <div
          className={styles.sheet}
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
                overlay={
                  // An application: a screen reader leaves the arrows to the blocks.
                  <div
                    ref={overlay}
                    className={styles.overlay}
                    role="application"
                    aria-label={texts.editor.blocks}
                  >
                    {page.blocks.map(frameOf)}
                    <div ref={marks} aria-hidden="true">
                      <div className={styles.mark} data-marker />
                      <div className={styles.mark} data-marker />
                    </div>
                  </div>
                }
              />
            )}
          </div>
        </div>
      </section>
    </>
  );
}
