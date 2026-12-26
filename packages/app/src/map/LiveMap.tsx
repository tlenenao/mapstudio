import type { BlockOf, Rect } from '@mapstudio/core';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { mapTexts } from '../texts/map.ts';
import type { Live, Place } from './live.ts';
import styles from './map.module.css';

// From then on, waiting without a word looks like a failure.
const LONG_WAIT = 10_000;
/** What is said while a map comes. */
export function useWait(isWaiting: boolean): string | false {
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setTimeout(() => setLong(true), LONG_WAIT);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [isWaiting]);
  return isWaiting && (isLong ? mapTexts.stillLoading : mapTexts.loading);
}

const placeOf = ({ webmap, extent }: BlockOf<'map'>, { width, height }: Rect): Place => ({
  ...{ webmap, rotation: 0, wkid: null, widthMm: width, heightMm: height, layers: [], where: {} },
  extent: extent === 'auto' ? null : { x: extent.x, y: extent.y, wkid: extent.wkid, scale: extent.scale },
  basemap: { source: { from: webmap === null ? 'default' : 'web-map' }, opacity: 1, grey: false },
});

/** In the frame of a block, under what is laid over it: the live map, or its picture. */
export function LiveMap({
  live,
  block,
  rect,
  zoom,
  onDone,
}: {
  live: Live;
  block: BlockOf<'map'>;
  /** Of the page shown: not the one of a gesture, which would make the map draw at each step. */
  rect: Rect;
  zoom: number;
  /** The person has finished moving it, from the keyboard. */
  onDone: () => void;
}): ReactNode {
  const { id } = block;
  const screen = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const { picture, isLive, problem } = useSyncExternalStore(live.subscribe, () => live.shownOf(id));
  const isMoving = useSyncExternalStore(live.subscribe, () => live.moving() === id);
  // After each render: the same place asks for nothing.
  useLayoutEffect(() => {
    if (screen.current && paper.current)
      live.show(id, { live: screen.current, picture: paper.current }, placeOf(block, rect), zoom);
  });
  useEffect(() => () => live.show(id, null), [live, id]);
  // Before the page undoes something: a move that still slides is not in the history yet.
  useEffect(() => {
    if (!isMoving) return;
    const stop = new AbortController();
    const settle = (event: KeyboardEvent | PointerEvent) => {
      const isOutside = !screen.current?.contains(event.target as Node);
      if (event.type === 'keydown' ? event.ctrlKey || event.metaKey : isOutside) live.settle();
    };
    for (const type of ['keydown', 'pointerdown'] as const)
      document.addEventListener(type, settle, { capture: true, signal: stop.signal });
    return () => stop.abort();
  }, [live, isMoving]);
  const isWaiting = !problem && !picture && !isLive;
  const waits = useWait(isWaiting);
  const says = problem ? mapTexts.problems[problem] : waits;
  return (
    <div
      className={styles.map}
      data-map={isLive ? 'live' : problem ? 'failed' : picture ? 'picture' : 'waiting'}
      data-moving={isMoving || undefined}
      // Before the SDK, which has its own keys.
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        void live.move(null);
        onDone();
      }}
    >
      <div ref={paper} className={styles.paper} aria-hidden="true" />
      {picture && <img className={styles.picture} src={picture} alt={block.alt ?? ''} />}
      <div ref={screen} className={styles.screen} />
      {says && (
        // A failure is told beside the page.
        <p className={styles.says} aria-live={isWaiting ? 'polite' : 'off'}>
          {says}
        </p>
      )}
    </div>
  );
}
