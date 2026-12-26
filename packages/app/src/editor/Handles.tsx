import { convert, type Handle, type Rect } from '@mapstudio/core';
import type { PointerEvent, ReactNode } from 'react';
import type { FreeKind } from './free.ts';
import styles from './handles.module.css';

export * from './free.ts';

// Clockwise, from the top: an eighth of a turn between them.
const HANDLES: readonly Handle[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
// On the screen: under it, the handle of a side would cover those of its corners.
const LEAST_PX = 72;

/** Around a detached block, inside its frame. Only for a pointer: the keys and the settings do the same. */
export function Handles({
  rect,
  rotation,
  zoom,
  turns,
  onBegin,
}: {
  rect: Rect;
  rotation: number;
  zoom: number;
  /** False for a map. */
  turns: boolean;
  onBegin: (event: PointerEvent<HTMLElement>, kind: FreeKind) => void;
}): ReactNode {
  const isShort = (size: number) => convert(size, 'mm', 'px') * zoom < LEAST_PX;
  const [narrow, low] = [isShort(rect.width), isShort(rect.height)];
  const begin = (kind: FreeKind) => (event: PointerEvent<HTMLElement>) => {
    event.stopPropagation();
    onBegin(event, kind);
  };
  return (
    <>
      {HANDLES.map((handle, i) =>
        (narrow && 'ns'.includes(handle)) || (low && 'ew'.includes(handle)) ? null : (
          <span
            key={handle}
            className={styles.handle}
            data-handle={handle}
            style={{
              left: `${handle.includes('w') ? 0 : handle.includes('e') ? 100 : 50}%`,
              top: `${handle.includes('n') ? 0 : handle.includes('s') ? 100 : 50}%`,
              cursor: CURSORS[(((i + Math.round(rotation / 45)) % 4) + 4) % 4],
            }}
            onPointerDown={begin(handle)}
          />
        ),
      )}
      {turns && <span className={styles.turn} data-handle="turn" onPointerDown={begin('turn')} />}
    </>
  );
}
