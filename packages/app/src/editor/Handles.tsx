import {
  type Block,
  type ComputedBlock,
  convert,
  type Handle,
  type PageLayout,
  type Rect,
} from '@mapstudio/core';
import { type PointerEvent, type ReactNode, type RefObject, useLayoutEffect, useState } from 'react';
import type { FreeKind } from './free.ts';
import styles from './handles.module.css';

export * from './free.ts';

// Clockwise, from the top: an eighth of a turn between them.
const HANDLES: readonly Handle[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
// On the screen, between two of them: nearer, the one of a side would cover that of its corner.
const LEAST_PX = 36;
const HANDLE_PX = 24;
const TURN_PX = 30;
// Half a handle, which stays upright, within the space around the page: further, the canvas would scroll more.
const BEYOND_PX = 12;

type Spot = { left: number; top: number };
/** The edge of the page may bring two handles together: the one nearer its middle gives way, along the edge. */
function spread(handles: Spot[], middle: Spot, least: number): void {
  const far = (spot: Spot) => Math.hypot(spot.left - middle.left, spot.top - middle.top);
  const placed: Spot[] = [];
  for (const spot of handles.toSorted((a, b) => far(b) - far(a))) {
    for (const other of placed) {
      const [x, y] = [spot.left - other.left, spot.top - other.top];
      if (Math.hypot(x, y) >= least) continue;
      const side = Math.abs(x) > Math.abs(y) ? 'left' : 'top';
      spot[side] = other[side] + Math.sign(middle[side] - other[side]) * least;
    }
    placed.push(spot);
  }
}

/** Where a gesture shows the block, or null: where it is on the page. */
export type Follow = ((id: string, place: { at: Rect; rotation?: number } | null) => void) | null;

/**
 * Around a detached block, above all the others, and never too far from the page to be reached. Only for a pointer:
 * the keys and the settings do the same.
 */
export function Handles({
  follow,
  zoom,
  width,
  height,
  layout,
  held,
  block,
  begin,
}: {
  follow: RefObject<Follow>;
  zoom: number;
  // Of the page.
  width: number;
  height: number;
  layout: PageLayout;
  // On the page.
  held: ComputedBlock;
  // In the definition, or no longer.
  block: Block | undefined;
  begin: (event: PointerEvent<HTMLElement>, id: string, kind: FreeKind) => void;
}): ReactNode {
  const { id } = held;
  const [place, setPlace] = useState<Parameters<NonNullable<Follow>>[1]>(null);
  useLayoutEffect(() => {
    follow.current = (moved, next) => moved === id && setPlace(next);
    return () => {
      follow.current = null;
    };
  }, [follow, id]);
  const rect = place?.at ?? layout.rects[id] ?? held.rect;
  const rotation = place?.rotation ?? held.rotation;
  if (block?.placement.mode !== 'free') return null;
  const angle = (rotation * Math.PI) / 180;
  const px = (size: number) => convert(size, 'mm', 'px');
  const [halfWidth, halfHeight] = [px(rect.width) / 2, px(rect.height) / 2];
  const beyond = BEYOND_PX / zoom;
  // From the centre of the block, before it is turned.
  const spotOf = (x: number, y: number) => {
    const left = px(rect.x) + halfWidth + x * Math.cos(angle) - y * Math.sin(angle);
    const top = px(rect.y) + halfHeight + x * Math.sin(angle) + y * Math.cos(angle);
    const kept = {
      left: Math.min(Math.max(left, -beyond), px(width) + beyond),
      top: Math.min(Math.max(top, -beyond), px(height) + beyond),
    };
    return { ...kept, isKept: kept.left === left && kept.top === top };
  };
  // Around a block smaller than them, they stay side by side.
  const [across, down] = [halfWidth, halfHeight].map((half) => Math.max(half, HANDLE_PX / 2 / zoom)) as [
    number,
    number,
  ];
  const spots = HANDLES.map((handle) =>
    spotOf(
      handle.includes('w') ? -across : handle.includes('e') ? across : 0,
      handle.includes('n') ? -down : handle.includes('s') ? down : 0,
    ),
  );
  const isNear = (i: number, j: number) => {
    const [a, b] = [spots[i], spots[j % 8]];
    return !!a && !!b && Math.hypot(a.left - b.left, a.top - b.top) * zoom < LEAST_PX;
  };
  const press = (kind: FreeKind) => (event: PointerEvent<HTMLElement>) => {
    document.querySelector<HTMLElement>(`[data-frame="${id}"]`)?.focus({ preventScroll: true });
    begin(event, id, kind);
  };
  const above = down + TURN_PX / zoom;
  // Above it, or else under it, or else inside.
  const turning = [-above, above, TURN_PX / zoom - down].map((y) => spotOf(0, y));
  const turn = (turning.find(({ isKept }) => isKept) ?? turning[0]) as Spot;
  spread(
    [...spots.filter((_, i) => i % 2 === 1), turn],
    { left: px(width) / 2, top: px(height) / 2 },
    HANDLE_PX / zoom,
  );
  return (
    // The focus stays on the block.
    <div className={styles.layer} aria-hidden="true" onMouseDown={(event) => event.preventDefault()}>
      {HANDLES.map((handle, i) =>
        // The odd ones are the corners.
        i % 2 === 0 && (isNear(i, i + 1) || isNear(i, i + 7)) ? null : (
          <span
            key={handle}
            className={styles.handle}
            data-handle={handle}
            style={{
              left: spots[i]?.left,
              top: spots[i]?.top,
              cursor: CURSORS[(((i + Math.round(rotation / 45)) % 4) + 4) % 4],
            }}
            onPointerDown={press(handle)}
          />
        ),
      )}
      {block.type !== 'map' && (
        <span
          className={styles.turn}
          data-handle="turn"
          style={{ left: turn.left, top: turn.top }}
          onPointerDown={press('turn')}
        />
      )}
    </div>
  );
}
