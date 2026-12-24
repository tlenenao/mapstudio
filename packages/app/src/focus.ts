import type { RefObject } from 'react';

/** The element that had the focus may be gone: the keyboard goes on from `to`. */
export function keepFocus(to: RefObject<HTMLElement | null>): void {
  // Two frames: after a dialog has given the focus back.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) to.current?.focus();
    }),
  );
}
