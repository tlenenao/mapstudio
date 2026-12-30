import type { RefObject } from 'react';

/** For the title of a screen: what was pressed to come here is gone, and the focus with it. */
export const arrive = (title: HTMLElement | null): void => {
  if (document.activeElement === document.body) title?.focus();
};

/** Nothing of the screen has the focus: the page has it, or the title that took it on arrival. */
export const isNowhere = (target: EventTarget | null): boolean =>
  target instanceof Element && target.matches('body, h1');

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
