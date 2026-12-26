// What a person does with the keys of the keyboard and nothing else.
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

// What Playwright does in place of a person.
const FORBIDDEN = [
  ...['click', 'dblclick', 'tap', 'hover', 'dragTo', 'dragAndDrop', 'drop', 'check', 'uncheck', 'setChecked'],
  ...['selectOption', 'fill', 'type', 'focus', 'press', 'pressSequentially', 'dispatchEvent'],
];
const CODE = ['evaluate', 'evaluateAll', 'evaluateHandle', '$eval', '$$eval'];
const BY_CODE = /\.(click|focus|submit|requestSubmit)\b|\b(Mouse|Pointer|Touch|Keyboard|Focus)Event\b/;
type Methods = Record<string, unknown>;
/** While `body` runs, no pointer, no field filled at once, and no focus given by the test. */
export async function withOnlyKeys(page: Page, body: () => Promise<void>): Promise<void> {
  const refuse = (name: string) => () => {
    throw new Error(`${name}: only the keyboard is allowed here`);
  };
  const undo: (() => void)[] = [];
  const replace = (target: object, name: string, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, name);
    Object.assign(target, { [name]: value });
    // The next test of this process has its own rules.
    undo.push(() => {
      Reflect.deleteProperty(target, name);
      if (own) Object.defineProperty(target, name, own);
    });
  };
  const handle = await page.evaluateHandle(() => document.documentElement);
  for (const one of [page, page.mainFrame(), page.locator('html'), handle]) {
    const shared = Object.getPrototypeOf(one) as Methods;
    for (const name of FORBIDDEN) if (name in shared) replace(shared, name, refuse(name));
    for (const name of CODE) {
      const run = shared[name];
      if (typeof run !== 'function') continue;
      replace(shared, name, function (this: unknown, ...given: unknown[]) {
        if (given.some((one) => BY_CODE.test(String(one)))) refuse(name)();
        return run.apply(this, given);
      });
    }
  }
  for (const name of ['click', 'dblclick', 'down', 'move', 'up', 'wheel'])
    replace(page.mouse, name, refuse(name));
  replace(page.touchscreen, 'tap', refuse('tap'));
  replace(page.keyboard, 'insertText', refuse('insertText'));
  try {
    await body();
  } finally {
    for (const one of undo.reverse()) one();
  }
}
/**
 * In the page. Empty: something has the focus, it is in the window, nothing covers it, and it has a mark that it does
 * not have without the focus. A mark that it always has, or that of what is around it, tells nothing.
 * ponytail: the contrast of the mark is not measured, and a mark cut by a frame that scrolls is not told.
 */
function lookAtFocus(): string {
  const element = document.activeElement as HTMLElement;
  if (element === document.body) return 'the focus is lost';
  const told = (what: string, one: Element) => `${what}: ${one.outerHTML.slice(0, 200)}`;
  const isClear = (color: string) => /^transparent$|^rgba\(.*, 0\)$|\/ 0\)$/.test(color);
  const marksOf = (one: Element) => {
    const { outlineStyle, outlineWidth, outlineOffset, outlineColor, boxShadow } = getComputedStyle(one);
    const hasOutline =
      outlineStyle !== 'none' && Number.parseFloat(outlineWidth) > 0 && !isClear(outlineColor);
    const colors = boxShadow.match(/[a-z]+\([^)]*\)/g) ?? [];
    return [
      hasOutline ? [outlineStyle, outlineWidth, outlineOffset, outlineColor].join(' ') : '',
      colors.every(isClear) ? '' : boxShadow,
    ];
  };
  /** Against its copy beside it, which has no focus. */
  const isMarked = (one: Element) => {
    const twin = one.cloneNode(true) as Element;
    for (const part of [twin, ...twin.querySelectorAll('*')]) {
      // Of a group of radio buttons, the copy would take the choice.
      for (const name of ['name', 'data-focused', 'data-focus-visible', 'data-focus-within'])
        part.removeAttribute(name);
    }
    if (one !== element && twin.hasAttribute('aria-selected')) twin.setAttribute('aria-selected', 'false');
    const now = marksOf(one);
    one.after(twin);
    const without = marksOf(twin);
    twin.remove();
    return now.some((mark, i) => mark !== '' && mark !== without[i]);
  };
  const whyNotSeen = (one: Element) => {
    if (!one.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      return told('not drawn', one);
    const { top, left, bottom, right } = one.getBoundingClientRect();
    const [x, y] = [Math.max(left, 0), Math.max(top, 0)];
    const [width, height] = [Math.min(right, innerWidth) - x, Math.min(bottom, innerHeight) - y];
    if (width <= 0 || height <= 0) return told('out of the window', one);
    const isOnTop = [0.5, 0.1, 0.9].some((across) =>
      [0.5, 0.1, 0.9].some((down) =>
        one.contains(document.elementFromPoint(x + width * across, y + height * down)),
      ),
    );
    return isOnTop ? '' : told('covered', one);
  };
  // The caret of a text.
  if (element.isContentEditable)
    return isClear(getComputedStyle(element).caretColor) ? told('not marked', element) : whyNotSeen(element);
  // In a list whose field keeps the focus, the line that Enter takes.
  const line = document.getElementById(element.getAttribute('aria-activedescendant') ?? '');
  if (line && !isMarked(line)) return told('not marked', line);
  // Its own mark, or that of the field drawn around it.
  let marked: Element | null = element;
  for (let i = 0; marked && !isMarked(marked); i++) {
    const { parentElement }: Element = marked;
    marked = i < 2 && !marked.matches('dialog, [role="dialog"], section, main') ? parentElement : null;
  }
  // A title, or a dialog, that the application gives the focus to: the reading goes on from there, and no key acts on
  // it. It may have no mark.
  const isStart = element.matches(':is(h1, h2, h3, dialog, [role="dialog"])[tabindex="-1"]');
  if (!marked && !isStart) return told('not marked', element);
  return (line && whyNotSeen(line)) || whyNotSeen(marked ?? element);
}
export const faultOfFocus = (page: Page): Promise<string> => page.evaluate(lookAtFocus);
/** A person sees what has the focus, and that it has it. */
export const expectSeen = (page: Page): Promise<void> => expect.poll(() => faultOfFocus(page)).toBe('');
export const isHere = (target: Locator) =>
  target.evaluate((element) => element.contains(document.activeElement));
/** With Tab, then with the arrows in a toolbar, which is one stop. */
export async function reach(page: Page, target: Locator, key = 'Tab'): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 60; i++) {
    if (await isHere(target)) return expectSeen(page);
    const inBar = await target.evaluate(
      (element) => element.closest('[role="toolbar"]')?.contains(document.activeElement) ?? false,
    );
    await page.keyboard.press(inBar ? 'ArrowRight' : key);
  }
  throw new Error(`not reached: ${target}`);
}
export async function enter(page: Page, target: Locator, key = 'Tab'): Promise<void> {
  await reach(page, target, key);
  await page.keyboard.press('Enter');
}
