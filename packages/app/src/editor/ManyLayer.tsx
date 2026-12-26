import { insideLasso, type PageLayout, type Rect } from '@mapstudio/core';
import { type ReactNode, useEffect, useRef } from 'react';
import { selectionTexts } from '../texts/selection.ts';
import { blockOf } from './announce.ts';
import { CLIPBOARD_TYPE, clipOf, wordsOf } from './clipboard.ts';
import { type Point, type Tracking, track } from './gesture.ts';
import styles from './handles.module.css';
import type { Command } from './keyboard.ts';
import {
  copyStyle,
  duplicate,
  groupMany,
  keep,
  type Origin,
  pasteFrom,
  putStyle,
  selectAll,
  selectMany,
  selectOnly,
  toggle,
  ungroupMany,
  type Writing,
} from './many.ts';

export * from './many.ts';

// Under it, a press is a click.
const CLICK_PX = 4;

/** Over the page, in the advanced mode: to select several blocks, and to copy them. */
export function ManyLayer(props: {
  writing: Writing;
  layout: PageLayout;
  /** In millimetres. */
  width: number;
  /** What keeps its own keys. */
  keeps: string;
  origin: Origin;
  run: (command: Extract<Command, { kind: 'delete' }>) => void;
}): ReactNode {
  const lasso = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    const mark = lasso.current as HTMLDivElement;
    const sheet = mark.parentElement as HTMLElement;
    const view = sheet.closest('section') as HTMLElement;
    const listening = new AbortController();
    const options = { signal: listening.signal, capture: true };
    let gesture: Tracking | null = null;
    let pressed: Point = { x: 0, y: 0 };
    const now = () => latest.current.writing.store.getState();
    // An open text has its own words to select, and a proposal waits.
    const isIdle = () => now().editing === null && !now().isHeld;
    const frameOf = (target: EventTarget | null) => (target as Element).closest<HTMLElement>('[data-frame]');
    const isBeside = (target: EventTarget | null) =>
      !(target as Element).closest(`[data-frame], [data-map], ${latest.current.keeps}`);

    const rectOf = (a: Point, b: Point): Rect => {
      const box = sheet.getBoundingClientRect();
      const scale = box.width / latest.current.width;
      return {
        x: (Math.min(a.x, b.x) - box.x) / scale,
        y: (Math.min(a.y, b.y) - box.y) / scale,
        width: Math.abs(a.x - b.x) / scale,
        height: Math.abs(a.y - b.y) / scale,
      };
    };
    const startLasso = (event: PointerEvent) => {
      const start = { x: event.clientX, y: event.clientY };
      const before = event.shiftKey ? now().selection : [];
      gesture = track(event, view, {
        frame(point) {
          const { x, y, width, height } = rectOf(start, point);
          Object.assign(mark.style, {
            display: 'block',
            width: `${width}mm`,
            height: `${height}mm`,
            transform: `translate(${x}mm, ${y}mm)`,
          });
        },
        end(point) {
          mark.style.display = 'none';
          if (!point) return;
          const { writing, layout } = latest.current;
          const { history } = now();
          const items = Object.entries(layout.rects).flatMap(([id, rect]) => {
            const block = blockOf(history.definition, id);
            const { placement } = block ?? {};
            return block ? [{ id, rect, rotation: placement?.mode === 'free' ? placement.rotation : 0 }] : [];
          });
          const touched = insideLasso(rectOf(start, point), items);
          selectMany(writing, [...before, ...touched.filter((id) => !before.includes(id))]);
        },
      });
    };
    view.addEventListener(
      'pointerdown',
      (event) => {
        pressed = { x: event.clientX, y: event.clientY };
        if (!event.isPrimary || event.button !== 0 || !isIdle()) return;
        // A handle has its own use of Shift.
        if (event.shiftKey && frameOf(event.target) && !(event.target as Element).closest('[data-handle]'))
          event.stopPropagation();
        // A finger scrolls the page. Beyond the client area is a scrollbar.
        const isBar =
          event.target === view && (event.offsetX >= view.clientWidth || event.offsetY >= view.clientHeight);
        if (event.pointerType !== 'touch' && !isBar && isBeside(event.target)) startLasso(event);
      },
      options,
    );
    view.addEventListener(
      'mousedown',
      (event) => {
        const frame = frameOf(event.target);
        const isToggle = event.shiftKey && !!frame && !(event.target as Element).closest('[data-handle]');
        if (event.button !== 0 || !isIdle() || (!isToggle && !isBeside(event.target))) return;
        // The lasso would select the words of the page, and the focus would select the block again.
        event.preventDefault();
        if (isToggle) toggle(latest.current.writing, frame.dataset.frame as string);
        (isToggle ? frame : view).focus({ preventScroll: true });
      },
      options,
    );
    view.addEventListener(
      'click',
      (event) => {
        const { x, y } = pressed;
        const hasMoved = event.detail > 0 && Math.hypot(event.clientX - x, event.clientY - y) >= CLICK_PX;
        // Not the click on one of them that ends the gesture of all.
        if (hasMoved || (event.shiftKey && frameOf(event.target))) event.stopImmediatePropagation();
      },
      options,
    );

    view.addEventListener(
      'dblclick',
      (event) => {
        const id = frameOf(event.target)?.dataset.frame;
        if (id !== undefined && !event.shiftKey && isIdle()) selectOnly(latest.current.writing, [id]);
      },
      options,
    );

    /** On the page, as the keys of one block: not in a field, nor in an open text. */
    const isOurs = ({ target, defaultPrevented }: Event) =>
      !defaultPrevented &&
      now().editing === null &&
      !(target as Element).closest?.(`${latest.current.keeps}, [data-map]`) &&
      (target === document.body || view.contains(target as Element));
    addEventListener(
      'keydown',
      (event) => {
        if (!isOurs(event)) return;
        const { writing } = latest.current;
        const { selection } = now();
        const frame = frameOf(event.target)?.dataset.frame;
        const isCtrl = event.ctrlKey || event.metaKey;
        // As a double click: this one alone, of all those that are selected.
        if (event.key === 'Enter' && frame !== undefined && selection.length > 1) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) selectOnly(writing, [frame]);
          return;
        }
        // Caps lock changes the letter, and Alt the character.
        const letter = event.altKey ? event.code.replace('Key', '').toLowerCase() : event.key.toLowerCase();
        const action =
          event.key === ' ' && event.shiftKey && frame !== undefined
            ? () => toggle(writing, frame)
            : !isCtrl || event.shiftKey
              ? isCtrl && !event.altKey && letter === 'g'
                ? () => ungroupMany(writing)
                : undefined
              : event.altKey
                ? selection.length > 0
                  ? { c: () => copyStyle(writing), v: () => putStyle(writing) }[letter]
                  : undefined
                : letter === 'a'
                  ? () => selectAll(writing)
                  : letter === 'g'
                    ? () => groupMany(writing)
                    : letter === 'd' && selection.length > 0
                      ? () => duplicate(writing)
                      : undefined;
        if (!action) return;
        event.preventDefault();
        if (!event.repeat && !now().isHeld) action();
      },
      options,
    );
    const copy = (event: ClipboardEvent) => {
      const { writing, origin, run } = latest.current;
      const { selection, history, readOnly, isHeld } = now();
      // Words that were selected are copied as anywhere.
      if (!isOurs(event) || isHeld || selection.length === 0 || !getSelection()?.isCollapsed) return;
      event.preventDefault();
      const clip = clipOf(history.definition, selection, origin?.id ?? null);
      const { length } = clip.blocks;
      if (length === 0) return writing.announce(selectionTexts.announce.notCopied);
      const [ours, words] = [JSON.stringify(clip), wordsOf(clip)];
      keep(ours, words);
      event.clipboardData?.setData(CLIPBOARD_TYPE, ours);
      event.clipboardData?.setData('text/plain', words);
      if (event.type === 'cut' && !readOnly) run({ kind: 'delete' });
      else writing.announce(selectionTexts.announce.copied(length));
    };
    document.addEventListener('copy', copy, options);
    document.addEventListener('cut', copy, options);
    document.addEventListener(
      'paste',
      (event) => {
        if (!isOurs(event)) return;
        event.preventDefault();
        const read = (type: string) => event.clipboardData?.getData(type) ?? '';
        void pasteFrom(
          latest.current.writing,
          read(CLIPBOARD_TYPE),
          read('text/plain'),
          latest.current.origin,
        );
      },
      options,
    );
    return () => {
      listening.abort();
      gesture?.cancel();
    };
  }, []);
  return <div ref={lasso} className={styles.lasso} aria-hidden="true" data-lasso />;
}
