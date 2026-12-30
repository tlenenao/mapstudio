import type { RefObject } from 'react';

/** For a button that goes away once pressed: its section keeps the focus. Not a heading of the page drawn there. */
export const focusHeading = (): void =>
  document.activeElement?.closest('section')?.querySelector<HTMLElement>(':is(h2, h3)[tabindex]')?.focus();

/** The element that had the focus may be gone: the keyboard goes on from `to`. `from`: also when this one still has it. */
export function keepFocus(to: RefObject<HTMLElement | null>, from: Element | null = null): void {
  // Two frames: after a dialog has given the focus back.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const active = document.activeElement;
      // The page has it, or the dialog that took it back.
      if (active === from || active?.contains(to.current)) to.current?.focus();
    }),
  );
}
