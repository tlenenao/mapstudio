// What a person does with the keys of the keyboard and nothing else.
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

const FORBIDDEN = [
  ...['click', 'dblclick', 'tap', 'hover', 'dragTo', 'check', 'uncheck', 'setChecked', 'selectOption'],
  ...['fill', 'focus', 'press', 'pressSequentially'],
];
/** While `body` runs, no pointer, no field filled at once, and no focus given by the test. */
export async function withOnlyKeys(page: Page, body: () => Promise<void>): Promise<void> {
  const refuse = (name: string) => () => {
    throw new Error(`${name}: only the keyboard is allowed here`);
  };
  const locator = Object.getPrototypeOf(page.locator('body'));
  const kept = Object.getOwnPropertyDescriptors(locator);
  const { mouse } = page;
  const pointer = ['click', 'dblclick', 'down', 'move', 'up', 'wheel'] as const;
  for (const name of FORBIDDEN) locator[name] = refuse(name);
  for (const name of pointer) Object.assign(mouse, { [name]: refuse(name) });
  try {
    await body();
  } finally {
    // The next test of this process has its own rules.
    Object.defineProperties(locator, kept);
    for (const name of pointer) Reflect.deleteProperty(mouse, name);
  }
}
/** Something has the focus, it is in the window, and a person sees that it has it. */
export async function expectSeen(page: Page): Promise<void> {
  const seen = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    if (element === document.body) return 'the focus is lost';
    const { top, left, bottom, right, width, height } = element.getBoundingClientRect();
    if (bottom <= 0 || right <= 0 || top >= innerHeight || left >= innerWidth || width * height === 0)
      return `out of the window: ${element.outerHTML.slice(0, 200)}`;
    // Its own mark, or that of what holds it.
    for (let holder: HTMLElement | null = element; holder; holder = holder.parentElement) {
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(holder);
      if ((outlineStyle !== 'none' && Number.parseFloat(outlineWidth) > 0) || boxShadow !== 'none') return '';
    }
    // The caret of a text.
    return element.isContentEditable ? '' : `not marked: ${element.outerHTML.slice(0, 200)}`;
  });
  expect(seen).toBe('');
}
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
