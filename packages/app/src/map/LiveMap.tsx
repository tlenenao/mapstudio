import type { BlockOf, MapExtent, Rect } from '@mapstudio/core';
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

/** What a block asks of its map, on the screen and in a file. `block`: from `followed`. `rect`: of the map alone. */
export const placeOf = (
  { webmap, extent, rotation, projection, basemap, layers }: BlockOf<'map'>,
  framed: MapExtent | null,
  { width, height }: Rect,
  where: Place['where'],
  /** Of the deployment, for a map that asks for the local one. */
  local: number | null,
): Place => ({
  ...{ webmap, rotation, basemap, layers, widthMm: width, heightMm: height, where },
  wkid: projection === 'local' ? local : null,
  extent: extent === 'auto' ? framed : { x: extent.x, y: extent.y, wkid: extent.wkid, scale: extent.scale },
});

/** In the frame of a block, under what is laid over it: the live map, or its picture. */
export function LiveMap({
  live,
  block,
  rect,
  alt,
  extent,
  where,
  local,
  background,
  zoom,
  onDone,
}: {
  live: Live;
  block: BlockOf<'map'>;
  /** Of the page shown: not the one of a gesture, which would make the map draw at each step. */
  rect: Rect;
  /** With what the map shows, once it is known. */
  alt: string | null;
  /** Of an automatic one. Null: that of its web map. Undefined: not known yet, the map stays as it is. */
  extent: MapExtent | null | undefined;
  /** The filters, by layer. Without its own, a filtered layer shows nothing. */
  where: Place['where'];
  /** The projection of the deployment. */
  local: number | null;
  /** Of the page: seen through a map, as in its file. */
  background: string;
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
    if (screen.current && paper.current && (extent !== undefined || block.extent !== 'auto'))
      live.show(
        id,
        { live: screen.current, picture: paper.current },
        placeOf(block, extent ?? null, rect, where, local),
        zoom,
      );
  });
  // Before the same block is shown elsewhere in the same render: it would go with this one.
  useLayoutEffect(() => () => live.show(id, null), [live, id]);
  // Before the page undoes something: a move that still slides is not in the history yet.
  useEffect(() => {
    if (!isMoving) return;
    const stop = new AbortController();
    const settle = (event: KeyboardEvent | PointerEvent) => {
      const isOutside = !screen.current?.contains(event.target as Node);
      // No other key: what is still under the pointer would be taken back.
      const undoes = 'key' in event && (event.ctrlKey || event.metaKey) && /^[yz]$/i.test(event.key);
      if (undoes || (event.type === 'pointerdown' && isOutside)) live.settle();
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
      style={picture || isLive ? { background } : undefined}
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
      {picture && <img className={styles.picture} src={picture} alt={alt ?? ''} />}
      {!picture && isLive && alt && <div role="img" className={styles.picture} aria-label={alt} />}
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
