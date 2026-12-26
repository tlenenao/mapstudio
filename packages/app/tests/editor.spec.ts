import type { Change, ComputedBlock, Definition, frozenLayoutOf } from '@mapstudio/core';
import type { Locator, Page } from '@playwright/test';
import type { BlockData, Composer, Composition } from '../src/page/compose.ts';
import { expect, expectAccessible, listbox, test } from './fixtures.ts';
import { recordFrames } from './frames.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: Change[] };
        selection: string[];
        setReadOnly: (value: boolean) => void;
        change: (label: string, recipe: (draft: Definition) => void) => void;
        undo: () => void;
      };
    };
    changes: Change[];
    measure: { delay: number; fails: boolean };
    composeNow: (previous: Composition | null) => Promise<Composition>;
    frozenLayoutOf: typeof frozenLayoutOf;
    composer: { current: Composer | null };
    results: Map<string, BlockData>;
  };
};
const URL = '/tests/pages/editor.html';
const open = async (page: Page, address = URL) => {
  await page.goto(address);
  // The page is fitted to the window after its first image.
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
};
const definition = (page: Page) =>
  page.evaluate(() => (window as unknown as Demo).editor.store.getState().history.definition);
const steps = (page: Page) =>
  page.evaluate(() => (window as unknown as Demo).editor.store.getState().history.past.length);
const slotOf = async (page: Page, slot: string) =>
  (await definition(page)).pages[0]?.blocks
    .flatMap(({ id, placement }) =>
      placement.mode === 'grid' && placement.slot === slot ? [{ id, order: placement.order }] : [],
    )
    .sort((a, b) => a.order - b.order)
    .map(({ id }) => id);
const placementOf = async (page: Page, id: string) =>
  (await definition(page)).pages[0]?.blocks.find((block) => block.id === id)?.placement;
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const block = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const status = (page: Page) => page.getByRole('status').first();
const warning = (page: Page) => page.getByRole('status').nth(1);
const markers = (page: Page) => page.locator('[data-marker]:visible');

async function pointOf(target: Locator, fx = 0.5, fy = 0.5) {
  const box = await target.boundingBox();
  if (!box) throw new Error('not on the screen');
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}
// Presses on `from`, and goes to `to` without releasing.
async function pull(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, moves = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: moves });
}
// How many rows the block covers, from the size of a cell of an A4 page.
async function rowsOf(page: Page, id: string) {
  const [one, all] = [await block(page, id).boundingBox(), await block(page, 'sources').boundingBox()];
  return Math.round((one?.height ?? 0) / (all?.height ?? 1));
}
const image = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
// The block is back under the rule of the page: no trace of the gesture is left on it.
async function expectAtRest(page: Page, id: string) {
  for (const target of [block(page, id), frame(page, id)]) {
    await expect
      .poll(() => target.evaluate(({ style }) => [style.transform, style.willChange, style.zIndex].join('')))
      .toBe('');
  }
  await expect(markers(page)).toHaveCount(0);
  const [content, outline] = [await block(page, id).boundingBox(), await frame(page, id).boundingBox()];
  expect(outline).toEqual(content);
}

test.describe('the pointer', () => {
  test('moves a block to another slot, in one step that Ctrl+Z undoes', async ({ page }) => {
    await open(page);
    const before = await definition(page);
    await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2));
    await expect(markers(page)).toHaveCount(1);
    expect(await definition(page)).toEqual(before);
    await page.mouse.up();
    expect(await slotOf(page, 'side')).toEqual(['repairs', 'note', 'method']);
    expect(await slotOf(page, 'main')).toEqual(['intro', 'comment']);
    expect(await steps(page)).toBe(1);
    await expectAtRest(page, 'repairs');
    await expect(status(page)).toHaveText('Bloc Réparations, emplacement latéral, 1 sur 3');
    await page.keyboard.press('Control+z');
    expect(await definition(page)).toEqual(before);
    await expect(status(page)).toHaveText('Annulé : déplacer un bloc');
  });

  test('changes nothing but the style of the block and of the marks during a drag', async ({ page }) => {
    await open(page);
    const [from, to] = [await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'))];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // The press selects the block, whose settings come on demand: only what the drag changes is looked at.
    const settings = page.getByRole('complementary', { name: 'Réglages' });
    await expect(settings.getByRole('combobox', { name: 'Question' })).toBeVisible();
    await image(page);
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.evaluate(() => {
      const seen = new Set<string>();
      new MutationObserver((records) => {
        for (const { type, attributeName, target } of records) {
          const { dataset } = target as HTMLElement;
          seen.add(
            `${type} ${attributeName} ${dataset?.block ?? dataset?.frame ?? Object.keys(dataset ?? {})}`,
          );
        }
      }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      Object.assign(window, { seen });
    });
    await page.mouse.move(to.x, to.y, { steps: 20 });
    await image(page);
    const seen = await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen].sort());
    expect(seen).toEqual(['attributes style marker', 'attributes style repairs']);
    expect(requests).toEqual([]);
    await page.mouse.up();
  });

  test('never shows the block back at its old place after the release', async ({ page }) => {
    await open(page);
    const start = await block(page, 'repairs').boundingBox();
    await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2));
    await image(page);
    await page.evaluate(() => {
      const lefts: number[] = [];
      const moved = document.querySelector('[data-block="repairs"]') as Element;
      // At each change of its style, not at each image: a fast composition would hide the way back.
      new MutationObserver(() => lefts.push(moved.getBoundingClientRect().x)).observe(moved, {
        attributes: true,
      });
      Object.assign(window, { lefts });
    });
    await page.mouse.up();
    await expectAtRest(page, 'repairs');
    await image(page);
    const lefts = await page.evaluate(() => (window as unknown as { lefts: number[] }).lefts);
    expect(lefts.length).toBeGreaterThan(0);
    expect(Math.min(...lefts)).toBeGreaterThan((start?.x ?? 0) + 50);
  });

  test('does not move the page by selecting a block', async ({ page }) => {
    await open(page);
    const view = page.getByRole('region', { name: 'Page' });
    const before = await view.boundingBox();
    await frame(page, 'intro').click();
    await expect(status(page)).not.toHaveText('');
    expect(await view.boundingBox()).toEqual(before);
  });

  test('starts to drag after 4 px only', async ({ page }) => {
    await open(page);
    const from = await pointOf(frame(page, 'repairs'));
    await pull(page, from, { x: from.x + 3, y: from.y });
    await image(page);
    await expect(markers(page)).toHaveCount(0);
    await page.mouse.move(from.x + 5, from.y);
    await expect(markers(page)).toHaveCount(1);
    await page.mouse.up();
    // Dropped at its own place.
    expect(await steps(page)).toBe(0);
    await expectAtRest(page, 'repairs');
  });

  test('resizes by whole cells', async ({ page }) => {
    await open(page);
    await frame(page, 'intro').click();
    const from = await pointOf(frame(page, 'intro').locator('[data-handle]'));
    const width = (await block(page, 'intro').boundingBox())?.width ?? 0;
    await pull(page, from, { x: from.x - width / 2, y: from.y });
    await expect(markers(page)).toHaveCount(1);
    await expect(block(page, 'intro')).toHaveCSS('will-change', 'transform');
    await page.mouse.up();
    const placement = await placementOf(page, 'intro');
    expect(placement).toMatchObject({ span: { cols: 4 } });
    expect(await steps(page)).toBe(1);
    await expectAtRest(page, 'intro');
    await expect(status(page)).toHaveText(/^Bloc Les ateliers ont.*…, 4 colonnes sur \d+ rangées?$/);
  });

  test('moves a free block and aligns it with the page', async ({ page }) => {
    await open(page);
    const from = await pointOf(frame(page, 'band'));
    const box = await block(page, 'band').boundingBox();
    const scale = (box?.width ?? 0) / 30;
    // One pixel short of the left edge of the page.
    await pull(page, from, { x: from.x - 20 * scale + 1, y: from.y + 41.4 * scale });
    await image(page);
    await expect(markers(page).first()).toBeVisible();
    await page.mouse.up();
    expect(await placementOf(page, 'band')).toMatchObject({ rect: { x: 0, width: 30, height: 12 } });
    expect(await steps(page)).toBe(1);
    await expectAtRest(page, 'band');
  });

  test('keeps a free block where it can be dropped', async ({ page }) => {
    await open(page);
    const from = await pointOf(frame(page, 'band'));
    await pull(page, from, { x: 20, y: 700 });
    await image(page);
    const shown = await block(page, 'band').boundingBox();
    await page.mouse.up();
    await expectAtRest(page, 'band');
    expect(await steps(page)).toBe(1);
    const dropped = await block(page, 'band').boundingBox();
    expect(shown?.x).toBeCloseTo(dropped?.x ?? 0, 0);
    expect(shown?.y).toBeCloseTo(dropped?.y ?? 0, 0);
  });

  test('deselects by a click beside the page, not at the end of a drag', async ({ page }) => {
    await open(page);
    await frame(page, 'repairs').click();
    const from = await pointOf(frame(page, 'repairs'));
    await pull(page, from, { x: 100, y: 300 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(frame(page, 'repairs')).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.click(100, 300);
    await expect(frame(page, 'repairs')).toHaveAttribute('aria-pressed', 'false');
    await expect(status(page)).toHaveText('Aucun bloc sélectionné');
  });

  test('says that the page is read-only, and does not offer to move', async ({ page }) => {
    await open(page);
    await expect(frame(page, 'repairs')).toHaveCSS('cursor', 'move');
    await page.evaluate(() => (window as unknown as Demo).editor.store.getState().setReadOnly(true));
    await expect(frame(page, 'repairs')).toHaveCSS('cursor', 'default');
    await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note')));
    await page.mouse.up();
    await expect(status(page)).toHaveText('Lecture seule : la page ne peut pas être modifiée');
    expect(await steps(page)).toBe(0);
    await expectAtRest(page, 'repairs');
  });

  test('follows the page when it scrolls under the pointer', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+1');
    await frame(page, 'band').scrollIntoViewIfNeeded();
    const from = await pointOf(frame(page, 'band'));
    await pull(page, from, { x: from.x + 10, y: from.y + 10 });
    await image(page);
    const before = await block(page, 'band').boundingBox();
    await page.getByRole('region', { name: 'Page' }).evaluate((view) => view.scrollBy(0, 60));
    await image(page);
    expect((await block(page, 'band').boundingBox())?.y).toBeCloseTo(before?.y ?? 0, 0);
    await page.mouse.up();
  });
});

const slowDown = (page: Page, delay: number) =>
  page.evaluate((ms) => {
    (window as unknown as Demo).editor.measure.delay = ms;
  }, delay);
// Where a block was, at each change of its style.
const watch = (page: Page, id: string) =>
  page.evaluate((name) => {
    const lefts: number[] = [];
    const moved = document.querySelector(`[data-block="${name}"]`) as Element;
    new MutationObserver(() => lefts.push(moved.getBoundingClientRect().x)).observe(moved, {
      attributes: true,
    });
    Object.assign(window, { [`lefts-${name}`]: lefts });
  }, id);
const leftmost = (page: Page, id: string) =>
  page.evaluate(
    (name) => Math.min(...((window as unknown as Record<string, number[]>)[`lefts-${name}`] ?? [])),
    id,
  );

test.describe('while the page is being composed', () => {
  test('a dropped block stays there, and the next one follows the pointer', async ({ page }) => {
    await open(page);
    const old = (await block(page, 'repairs').boundingBox())?.x ?? 0;
    await slowDown(page, 30);
    const [from, to] = [await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2)];
    const next = await pointOf(frame(page, 'comment'));
    const rest = await block(page, 'comment').boundingBox();
    await pull(page, from, to);
    await watch(page, 'repairs');
    await page.mouse.up();
    await pull(page, next, { x: next.x + 10, y: next.y + 10 });
    await image(page);
    await expect(block(page, 'repairs')).toHaveCSS('will-change', 'transform');
    // The page arrives under the second gesture, whose pointer does not move.
    await expect(block(page, 'repairs')).toHaveCSS('will-change', 'auto');
    const held = await block(page, 'comment').boundingBox();
    expect(held?.x).toBeCloseTo((rest?.x ?? 0) + 10, 0);
    expect(held?.y).toBeCloseTo((rest?.y ?? 0) + 10, 0);
    await page.mouse.up();
    await expectAtRest(page, 'comment');
    await expectAtRest(page, 'repairs');
    expect(await leftmost(page, 'repairs')).toBeGreaterThan(old + 50);
  });
  test('a dropped block can be taken again', async ({ page }) => {
    await open(page);
    await slowDown(page, 30);
    const [from, to] = [await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2)];
    await pull(page, from, to);
    await image(page);
    const dropped = await block(page, 'repairs').boundingBox();
    await page.mouse.up();
    await pull(page, to, { x: to.x + 10, y: to.y + 10 });
    await image(page);
    expect((await block(page, 'repairs').boundingBox())?.x).toBeCloseTo((dropped?.x ?? 0) + 10, 0);
    // Given up: where the first drop left it, not where it was before.
    await page.keyboard.press('Escape');
    expect((await block(page, 'repairs').boundingBox())?.x).toBeCloseTo(dropped?.x ?? 0, 0);
    await page.mouse.up();
    await expectAtRest(page, 'repairs');
    expect(await steps(page)).toBe(1);
  });
  test('two drops in a row both hold', async ({ page }) => {
    await open(page);
    const old = (await block(page, 'repairs').boundingBox())?.x ?? 0;
    await slowDown(page, 30);
    const to = await pointOf(frame(page, 'note'), 0.2);
    const next = await pointOf(frame(page, 'comment'));
    await pull(page, await pointOf(frame(page, 'repairs')), to);
    for (const id of ['repairs', 'comment']) await watch(page, id);
    await page.mouse.up();
    // The first page to come knows the first drop only.
    await page.waitForTimeout(100);
    await pull(page, next, to);
    await image(page);
    await watch(page, 'comment');
    await page.mouse.up();
    await expectAtRest(page, 'repairs');
    await expectAtRest(page, 'comment');
    for (const id of ['repairs', 'comment']) expect(await leftmost(page, id)).toBeGreaterThan(old + 50);
    expect(await slotOf(page, 'main')).toEqual(['intro']);
  });
});

test('says when a page could not be composed, and goes on', async ({ page }) => {
  await open(page);
  const fail = (fails: boolean) =>
    page.evaluate((value) => {
      (window as unknown as Demo).editor.measure.fails = value;
    }, fails);
  await fail(true);
  await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2));
  await page.mouse.up();
  await expect(warning(page)).toHaveText(
    'La page n’a pas pu être mise à jour. Vos modifications sont conservées.',
  );
  // The change is kept, the block is shown where the last page has it.
  expect(await slotOf(page, 'side')).toEqual(['repairs', 'note', 'method']);
  await expectAtRest(page, 'repairs');
  await fail(false);
  await page.keyboard.press('Control+z');
  await expect(warning(page)).toHaveText('');
});

test.describe('a gesture given up leaves no trace', () => {
  const ways: Record<string, (page: Page) => Promise<unknown>> = {
    Escape: (page) => page.keyboard.press('Escape'),
    'a cancelled pointer': (page) =>
      frame(page, 'repairs').evaluate((element) =>
        element.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })),
      ),
    // The browser tells it with the next event of the pointer.
    'a lost capture': async (page) => {
      await frame(page, 'repairs').evaluate((element) => element.releasePointerCapture(1));
      await page.mouse.move(400, 400);
    },
    'the loss of the window': (page) => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
    'a second pointer': (page) =>
      frame(page, 'note').evaluate((element) =>
        element.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true })),
      ),
    'a button released outside': (page) =>
      page.evaluate(() =>
        window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 0, clientX: 5 })),
      ),
    'read-only mode': (page) =>
      page.evaluate(() => (window as unknown as Demo).editor.store.getState().setReadOnly(true)),
    'the wheel zoom': async (page) => {
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, 100);
      await page.keyboard.up('Control');
    },
    'the keyboard zoom': (page) => page.keyboard.press('Control+1'),
  };
  for (const [name, giveUp] of Object.entries(ways)) {
    test(name, async ({ page }) => {
      await open(page);
      const before = await definition(page);
      await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note')));
      await expect(markers(page)).toHaveCount(1);
      await giveUp(page);
      await expectAtRest(page, 'repairs');
      await page.mouse.move(300, 300, { steps: 3 });
      await page.mouse.up();
      await expectAtRest(page, 'repairs');
      expect(await definition(page)).toEqual(before);
      expect(await steps(page)).toBe(0);
      // Escape gives up the drag, not the selection.
      await expect(frame(page, 'repairs')).toHaveAttribute('aria-pressed', 'true');
    });
  }

  test('the removal of the block', async ({ page }) => {
    await open(page);
    await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note')));
    await page.evaluate(() =>
      (window as unknown as Demo).editor.store.getState().change('retirer', (draft) => {
        draft.pages[0]?.blocks.splice(5, 1);
      }),
    );
    await expect(block(page, 'repairs')).toHaveCount(0);
    await expect(markers(page)).toHaveCount(0);
    await page.mouse.up();
    expect(await steps(page)).toBe(1);
  });
  test('a drag right after it works', async ({ page }) => {
    await open(page);
    const [from, to] = [await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2)];
    await pull(page, from, to);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await pull(page, from, to);
    await page.mouse.up();
    expect(await slotOf(page, 'side')).toEqual(['repairs', 'note', 'method']);
  });
});

test.describe('the keyboard', () => {
  test('gives the same page as the pointer', async ({ page }) => {
    await open(page);
    await pull(page, await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2));
    await page.mouse.up();
    await expectAtRest(page, 'repairs');
    const from = await pointOf(frame(page, 'repairs').locator('[data-handle]'));
    const box = await block(page, 'repairs').boundingBox();
    const rows = await rowsOf(page, 'repairs');
    await pull(page, from, { x: from.x, y: from.y - (box?.height ?? 0) / rows });
    await page.mouse.up();
    const pointed = await definition(page);

    await open(page);
    await frame(page, 'repairs').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => slotOf(page, 'side')).toEqual(['repairs', 'note', 'method']);
    await expectAtRest(page, 'repairs');
    await expect
      .poll(async () => (await block(page, 'repairs').boundingBox())?.x)
      .toBeCloseTo(box?.x ?? 0, 0);
    await page.keyboard.press('Control+ArrowUp');
    expect(await definition(page)).toEqual(pointed);
  });

  test('announces each action, in a region that stays mounted', async ({ page }) => {
    await open(page);
    const region = await status(page).elementHandle();
    await expect(status(page)).toHaveText('');
    await frame(page, 'repairs').focus();
    await expect(status(page)).toHaveText('Bloc Réparations, emplacement principal, 2 sur 3');
    await page.keyboard.press('ArrowRight');
    await expect(status(page)).toHaveText('Bloc Réparations, emplacement principal, 3 sur 3');
    await expect(frame(page, 'repairs')).toBeFocused();
    await page.keyboard.press('Control+ArrowLeft');
    await expect(status(page)).toHaveText(/^Bloc Réparations, \d colonnes? sur \d+ rangées?$/);
    await page.keyboard.press('Control+z');
    await expect(status(page)).toHaveText('Annulé : redimensionner un bloc');
    await page.keyboard.press('Control+Shift+z');
    await expect(status(page)).toHaveText('Rétabli : redimensionner un bloc');
    await page.keyboard.press('Escape');
    await expect(status(page)).toHaveText('Aucun bloc sélectionné');
    await expect(frame(page, 'repairs')).toHaveAttribute('aria-pressed', 'false');
    expect(await region?.evaluate((element) => element.isConnected)).toBe(true);
  });

  test('says the same words again, as a new content of the same region', async ({ page }) => {
    await open(page);
    await frame(page, 'repairs').focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Control+z');
    await expect(status(page)).toHaveText('Annulé : déplacer un bloc');
    await status(page).evaluate((region) => {
      Object.assign(window, { region, added: 0 });
      new MutationObserver((records) => {
        for (const { addedNodes } of records)
          (window as unknown as { added: number }).added += addedNodes.length;
      }).observe(region, { childList: true, subtree: true, characterData: true });
    });
    await page.keyboard.press('Control+z');
    await expect.poll(() => steps(page)).toBe(1);
    await image(page);
    expect(await page.evaluate(() => (window as unknown as { added: number }).added)).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { region: Element }).region.isConnected)).toBe(
      true,
    );
    await expect(status(page)).toHaveText('Annulé : déplacer un bloc');
  });

  test('keeps the focus on the page when an undo removes the block', async ({ page }) => {
    await open(page);
    await page.evaluate(() =>
      (window as unknown as Demo).editor.store.getState().change('ajouter', (draft) => {
        const [first] = draft.pages[0]?.blocks.filter(({ id }) => id === 'note') ?? [];
        if (first) draft.pages[0]?.blocks.push({ ...first, id: 'added' });
      }),
    );
    await frame(page, 'added').focus();
    await page.keyboard.press('Control+z');
    await expect(frame(page, 'added')).toHaveCount(0);
    await expect(frame(page, 'method')).toBeFocused();
    await expect(status(page)).toHaveText(
      /^Annulé : ajouter\. Bloc Méthode.*, emplacement latéral, 2 sur 2$/,
    );
  });

  test('removes one block however long the key is held', async ({ page }) => {
    await open(page);
    await frame(page, 'intro').focus();
    for (let i = 0; i < 5; i++) await page.keyboard.down('Delete');
    await page.keyboard.up('Delete');
    expect(await steps(page)).toBe(1);
  });

  test('scrolls an empty page', async ({ page }) => {
    await open(page, `${URL}?empty`);
    await expectAccessible(page);
    await page.keyboard.press('Control+1');
    await page.getByRole('button', { name: 'Taille réelle' }).focus();
    await page.keyboard.press('Tab');
    const view = page.getByRole('region', { name: 'Page' });
    await expect(view).toBeFocused();
    await view.evaluate((element) => element.scrollTo(0, 0));
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => view.evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(0);
  });

  test('reaches the blocks with Tab, in the reading order', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Taille réelle' }).focus();
    const reached: (string | undefined)[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      reached.push(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.frame));
    }
    expect(reached).toEqual([
      ...['title', 'visits', 'parts', 'delay', 'intro', 'repairs', 'comment', 'note', 'method'],
      ...['sources', 'badge', 'band'],
    ]);
    const shown = await page
      .locator('[data-block]')
      .evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.block));
    expect(shown).toEqual(reached);
  });

  test('removes a block and goes on from the next one', async ({ page }) => {
    await open(page);
    await frame(page, 'repairs').focus();
    await page.keyboard.press('Delete');
    await expect(block(page, 'repairs')).toHaveCount(0);
    await expect(frame(page, 'comment')).toBeFocused();
    await expect(status(page)).toHaveText(
      /^Bloc Réparations supprimé\. Bloc Commentaire.*, emplacement principal, 2 sur 2$/,
    );
  });

  test('is silent in a field, in a toolbar and in a dialog', async ({ page }) => {
    await open(page);
    await frame(page, 'repairs').focus();
    await page.keyboard.press('ArrowDown');
    const before = await definition(page);
    const field = page.getByRole('textbox', { name: 'Nom' });
    await field.fill('ab');
    for (const key of ['ArrowLeft', 'Delete', 'Control+z', 'Escape']) await field.press(key);
    await page.getByRole('button', { name: 'Agrandir' }).focus();
    for (const key of ['ArrowLeft', 'Delete']) await page.keyboard.press(key);
    await page.getByRole('button', { name: 'Ouvrir' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    for (const key of ['Delete', 'Control+z', 'ArrowDown']) await page.keyboard.press(key);
    expect(await definition(page)).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(frame(page, 'repairs')).toHaveAttribute('aria-pressed', 'true');
  });
});

test('tells when a size asked for was reduced', async ({ page }) => {
  await open(page);
  await expect(warning(page)).toHaveText('');
  await frame(page, 'sources').focus();
  await page.keyboard.press('Control+ArrowLeft');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp');
  await expect(warning(page)).toHaveText(
    /^Bloc Source : atelier : place insuffisante, 4 colonnes sur 1 rangée au lieu de 11 colonnes sur 1 rangée\.$/,
  );
  await page.keyboard.press('Control+ArrowLeft');
  await expect(warning(page)).toHaveText('');
});

test('resizes a reduced block to the same page with the pointer and the keyboard', async ({ page }) => {
  const reduced = async () => {
    await open(page);
    await page.evaluate(() =>
      (window as unknown as Demo).editor.store.getState().change('agrandir', (draft) => {
        const placement = draft.pages[0]?.blocks.find(({ id }) => id === 'note')?.placement;
        if (placement?.mode === 'grid') placement.span = { cols: 8, rows: 4 };
      }),
    );
    await expect(warning(page)).toHaveText(/4 colonnes sur 4 rangées au lieu de 8 colonnes/);
    await frame(page, 'note').focus();
  };
  await reduced();
  const from = await pointOf(frame(page, 'note').locator('[data-handle]'));
  const cell = ((await block(page, 'note').boundingBox())?.width ?? 0) / 4;
  await pull(page, from, { x: from.x - cell, y: from.y });
  await page.mouse.up();
  const pointed = await definition(page);
  expect(await placementOf(page, 'note')).toMatchObject({ span: { cols: 3, rows: 4 } });
  await reduced();
  await page.keyboard.press('Control+ArrowLeft');
  expect(await definition(page)).toEqual(pointed);
});

test('tells when a text is too long, without moving the page', async ({ page }) => {
  await open(page);
  const view = page.getByRole('region', { name: 'Page' });
  const before = await view.boundingBox();
  await page.evaluate(() =>
    (window as unknown as Demo).editor.store.getState().change('écrire', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'sources');
      if (block?.type === 'text' && block.text[0])
        block.text[0].runs = [{ text: 'Source : atelier. '.repeat(80) }];
    }),
  );
  await expect(warning(page)).toHaveText(
    'Bloc Source : atelier. Source : atelier.… : le texte est trop long pour son cadre.',
  );
  expect(await view.boundingBox()).toEqual(before);
  const cut = await page
    .locator('[data-block]')
    .evaluateAll((all) => all.map((one) => getComputedStyle(one).overflow));
  expect(new Set(cut)).toEqual(new Set(['clip']));
});

// Writes the text of a block, as the author would.
const write = (page: Page, id: string, words: string) =>
  page.evaluate(
    ([name, text]) =>
      (window as unknown as Demo).editor.store.getState().change('écrire', (draft) => {
        const block = draft.pages[0]?.blocks.find((one) => one.id === name);
        if (block?.type === 'text' && block.text[0]) block.text[0].runs = [{ text: text ?? '' }];
      }),
    [id, words],
  );

test('says whole words where the page cuts them', async ({ page }) => {
  await open(page);
  const words = 'Approvisionnement, accompagnement, développement, renouvellement, fonctionnement.';
  await write(page, 'note', words);
  const lines = block(page, 'note').locator('[data-line]');
  await expect(lines.filter({ hasText: /-$/ })).not.toHaveCount(0);
  await expect(block(page, 'note').locator('[data-copy]')).toHaveText(words);
  await expect(block(page, 'note').locator('[aria-hidden="true"] [data-line]')).toHaveCount(
    await lines.count(),
  );
  // The hidden copy takes neither the focus nor the name of the block.
  await frame(page, 'comment').focus();
  await page.keyboard.press('Tab');
  await expect(frame(page, 'note')).toBeFocused();
  await expect(frame(page, 'note')).toHaveAccessibleName(/^Bloc Approvisionnement, accompagnement/);
  await expect(status(page)).toHaveText(/^Bloc Approvisionnement, accompagnement.*, emplacement latéral/);
  await expectAccessible(page);
});

test('keeps the object of the blocks that did not change', async ({ page }) => {
  await open(page);
  const changed = await page.evaluate(async () => {
    const { store, composeNow } = (window as unknown as Demo).editor;
    const blocksOf = ({ document }: Composition): readonly ComputedBlock[] => document.pages[0]?.blocks ?? [];
    const after = async (previous: Composition) => {
      const next = await composeNow(previous);
      return {
        next,
        ids: blocksOf(next)
          .filter((one) => !blocksOf(previous).includes(one))
          .map(({ id }) => id),
      };
    };
    const first = await composeNow(null);
    const same = await after(first);
    store.getState().change('écrire', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'note');
      if (block?.type === 'text' && block.text[0]) block.text[0].runs = [{ text: 'Autre' }];
    });
    const written = await after(same.next);
    store.getState().undo();
    const undone = await after(written.next);
    return [same.ids, written.ids, undone.ids];
  });
  expect(changed).toEqual([[], ['note'], ['note']]);
});

test('opens with the lines saved with the page', async ({ page }) => {
  const shown = () =>
    block(page, 'intro')
      .locator('[data-line]')
      .evaluateAll((all) => all.map((one) => one.textContent));
  await open(page);
  const measured = await shown();
  // As another browser may have cut it: the last word of the first line goes down.
  const saved = await page.evaluate(async () => {
    const { composeNow, frozenLayoutOf } = (window as unknown as Demo).editor;
    const { document, definition } = await composeNow(null);
    const content = document.pages[0]?.blocks.find(({ id }) => id === 'intro')?.content;
    const lines = content?.kind === 'text' ? content.paragraphs[0]?.lines : undefined;
    const [first, second] = [lines?.[0]?.runs[0], lines?.[1]?.runs[0]];
    if (!first || !second) throw new Error('too short');
    const at = first.text.trimEnd().lastIndexOf(' ') + 1;
    second.text = first.text.slice(at) + second.text;
    first.text = first.text.slice(0, at);
    return frozenLayoutOf(document, definition);
  });
  await page.addInitScript((layout) => Object.assign(window, { saved: layout }), saved);
  await open(page);
  const reopened = await shown();
  expect(reopened[0]).not.toBe(measured[0]);
  expect(measured[0]?.startsWith(reopened[0] ?? '')).toBe(true);
  expect(reopened.join('')).toBe(measured.join(''));
});

test('gives the page shown to who saves or exports it', async ({ page }) => {
  await open(page);
  const [title, count] = await page.evaluate(async () => {
    const { store, composer } = (window as unknown as Demo).editor;
    store.getState().change('renommer', (draft) => {
      draft.title = { mode: 'locked', text: 'Bilan' };
    });
    const { document } = (await composer.current?.settled()) ?? {};
    return [document?.title, document?.pages[0]?.blocks.length];
  });
  expect([title, count]).toEqual(['Bilan', 12]);
});

test('says that the page cannot be shown without its fonts', async ({ page }) => {
  await page.route(/source-serif-4-latin-700-normal.*woff/, (route) => route.abort());
  await page.goto(URL);
  await expect(warning(page)).toHaveText('La page n’a pas pu être affichée. Rechargez l’application.');
  await expect(page.getByText('Chargement…')).toHaveCount(0);
  await expect(page.locator('[data-block]')).toHaveCount(0);
});

test('names three warnings, and counts the others, beside the page', async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    (window as unknown as Demo).editor.store.getState().change('agrandir', (draft) => {
      for (const { placement } of draft.pages[0]?.blocks ?? [])
        if (placement.mode === 'grid') placement.span = { cols: 12, rows: 1 };
    }),
  );
  await expect(warning(page).locator('div > div')).toHaveCount(4);
  await expect(warning(page)).toHaveText(/Et \d autres\.$/);
  // Over the page, they would hide what they speak of, and nothing could be pressed there.
  const [view, warned] = [
    await page.getByRole('region', { name: 'Page' }).boundingBox(),
    await warning(page).boundingBox(),
  ];
  expect(warned?.x).toBeGreaterThanOrEqual((view?.x ?? 0) + (view?.width ?? Number.NaN));
});

test('undoes and redoes with buttons, which keep the focus', async ({ page }) => {
  await open(page);
  const before = await definition(page);
  await frame(page, 'repairs').focus();
  await page.keyboard.press('ArrowDown');
  const after = await definition(page);
  const undo = page.getByRole('button', { name: 'Annuler (Ctrl+Z)' });
  await undo.click();
  expect(await definition(page)).toEqual(before);
  await expect(status(page)).toHaveText('Annulé : déplacer un bloc');
  await undo.click();
  await expect(status(page)).toHaveText('Rien à annuler');
  await expect(undo).toBeFocused();
  const redo = page.getByRole('button', { name: 'Rétablir (Ctrl+Maj+Z)' });
  await redo.click();
  expect(await definition(page)).toEqual(after);
  await redo.click();
  await expect(status(page)).toHaveText('Rien à rétablir');
});

test.describe('the zoom', () => {
  const lines = (page: Page) =>
    page.locator('[data-block="intro"] [data-line]').evaluateAll((all) => all.map((one) => one.textContent));
  // Of the letters, not of the box around them.
  const widths = (page: Page) =>
    page.locator('[data-block="intro"] [data-line]').evaluateAll((all) =>
      all.map((one) => {
        const range = document.createRange();
        range.selectNodeContents(one);
        return range.getBoundingClientRect().width;
      }),
    );
  const label = (page: Page) => page.getByRole('button', { name: 'Taille réelle' });

  test('keeps the lines of text at 50 % and 200 %', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+1');
    await expect(label(page)).toHaveText(/^100/);
    const [before, real] = [await lines(page), await block(page, 'intro').boundingBox()];
    const drawn = await widths(page);
    expect(before.length).toBeGreaterThan(2);
    for (const [name, clicks, text, ratio] of [
      ['Agrandir', 2, /^150/, 1.5],
      ['Agrandir', 1, /^200/, 2],
      ['Réduire', 4, /^75/, 0.75],
      ['Réduire', 1, /^50/, 0.5],
    ] as const) {
      for (let i = 0; i < clicks; i++) await page.getByRole('button', { name }).click();
      await expect(label(page)).toHaveText(text);
      expect((await block(page, 'intro').boundingBox())?.width).toBeCloseTo((real?.width ?? 0) * ratio, 0);
      expect(await lines(page)).toEqual(before);
      const now = (await widths(page)).map((width) => width / ratio);
      expect(now).toEqual(drawn.map((width) => expect.closeTo(width, 0)));
    }
  });
  test('follows the keyboard, and fits the page to the window', async ({ page }) => {
    await open(page);
    const fitted = await label(page).textContent();
    await page.keyboard.press('Control+1');
    await page.keyboard.press('Control+=');
    await expect(label(page)).toHaveText(/^125/);
    await page.keyboard.press('Control+-');
    await page.keyboard.press('Control+-');
    await expect(label(page)).toHaveText(/^75/);
    await page.keyboard.press('Control+0');
    await expect(label(page)).toHaveText(fitted ?? '');
    const view = page.getByRole('region', { name: 'Page' });
    expect(await view.evaluate((e) => e.scrollHeight - e.clientHeight + e.scrollWidth - e.clientWidth)).toBe(
      0,
    );
  });
  test('keeps the point under the pointer with the wheel', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+1');
    // Wider than the window: a page that fits stays centred.
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+=');
    await expect(label(page)).toHaveText(/^200/);
    const at = await pointOf(frame(page, 'intro'), 0.3, 0.6);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect(label(page)).toHaveText(/^257/);
    const after = await pointOf(frame(page, 'intro'), 0.3, 0.6);
    expect(Math.abs(after.x - at.x)).toBeLessThan(1.5);
    expect(Math.abs(after.y - at.y)).toBeLessThan(1.5);
  });
});

test('is accessible, with a block selected and with a dialog open', async ({ page }) => {
  await open(page);
  await expectAccessible(page);
  await frame(page, 'repairs').click();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Ouvrir' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectAccessible(page);
  expect(await page.locator('svg:empty').count()).toBe(0);
});

test('refuses to measure the images of a replaced clock', async ({ page }) => {
  await page.goto('/tests/pages/blank.html');
  await expect(recordFrames(page, () => page.waitForTimeout(50))).rejects.toThrow('fixedClock');
});

test('names a dimension that the indicator lost', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { store } = (window as unknown as Demo).editor;
    store.getState().change('regrouper', (draft) => {
      for (const block of draft.pages[0]?.blocks ?? [])
        if (block.type === 'chart' && block.data.from === 'catalogue')
          block.data.request.groupBy = { kind: 'dimension', dimension: 'old', limit: 5 };
    });
  });
  await frame(page, 'repairs').click();
  const group = page.getByRole('combobox', { name: /Regroupement$/ });
  await expect(group.locator('option:checked')).toHaveText('Dimension supprimée');
  await group.click();
  await expect(listbox(page).getByRole('option', { name: 'Dimension supprimée' })).toBeDisabled();
});
test('only offers to try again what can work', async ({ page }) => {
  await open(page);
  const fail = (message: string, more: { isLasting?: true } = {}) =>
    page.evaluate(
      ([message, more]) => {
        const { store, results } = (window as unknown as Demo).editor;
        results.set('visits', { status: 'error', message, ...more });
        store.getState().change(message, (draft) => void draft.pages[0]?.blocks.pop());
      },
      [message, more] as const,
    );
  const retry = page.getByRole('button', { name: 'Réessayer' });
  await fail('Le serveur de données ne répond pas.');
  await expect(retry).toBeVisible();
  await fail('Cet indicateur n’est plus disponible.', { isLasting: true });
  await expect(warning(page)).toContainText('Cet indicateur n’est plus disponible.');
  await expect(retry).toHaveCount(0);
});

test.describe('the images during a gesture', () => {
  test.use({ fixedClock: false });
  const slow = async (page: Page) => {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  };
  const percent = (share: number) => `${(100 * share).toFixed(1)} %`;
  // Longest interaction, in milliseconds. It ignores the moves: a slow drag does not show in it (ADR-41).
  const watchInteractions = (page: Page) =>
    page.evaluate(() => {
      const found = { longest: 0 };
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { interactionId?: number })[])
          if (entry.interactionId) found.longest = Math.max(found.longest, entry.duration);
      }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
      Object.assign(window, { found });
    });
  const longest = (page: Page) =>
    page.evaluate(() => (window as unknown as { found: { longest: number } }).found.longest);

  test('keep the rhythm of a blank page', async ({ page }) => {
    await page.goto('/tests/pages/blank.html');
    await slow(page);
    const blank = await recordFrames(page, () => page.waitForTimeout(1500));
    await open(page, `${URL}?blocks=30`);
    await watchInteractions(page);
    const [from, to] = [await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await image(page);
    const drag = await recordFrames(page, () => page.mouse.move(to.x, to.y, { steps: 90 }));
    await page.mouse.up();
    await expect.poll(() => slotOf(page, 'side')).toContain('repairs');
    await expectAtRest(page, 'repairs');
    const handle = await pointOf(frame(page, 'repairs').locator('[data-handle]'));
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await image(page);
    const resize = await recordFrames(page, () =>
      page.mouse.move(handle.x - 60, handle.y + 60, { steps: 90 }),
    );
    await page.mouse.up();
    for (const [name, { perSecond, slowShare }] of Object.entries({ blank, drag, resize }))
      console.log(`${name}: ${perSecond.toFixed(1)} images/s, ${percent(slowShare)} of 25 ms or more`);
    console.log(`longest interaction: ${await longest(page)} ms`);
  });

  test('show a drag slowed on purpose', async ({ page }) => {
    await open(page, `${URL}?blocks=30`);
    await slow(page);
    await page.evaluate(() =>
      addEventListener('pointermove', () => {
        const end = performance.now() + 50;
        while (performance.now() < end);
      }),
    );
    const [from, to] = [await pointOf(frame(page, 'repairs')), await pointOf(frame(page, 'note'), 0.2)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const { slowShare } = await recordFrames(page, () => page.mouse.move(to.x, to.y, { steps: 30 }));
    await page.mouse.up();
    console.log(`slowed on purpose: ${percent(slowShare)} of 25 ms or more`);
    expect(slowShare, 'the measure does not see a slow drag: it is worth nothing').toBeGreaterThan(0.2);
  });
});
test('the keys work in a browser that does not know `:open`', async ({ page }) => {
  await page.addInitScript(() => {
    const known = CSS.supports.bind(CSS) as (...asked: string[]) => boolean;
    CSS.supports = (...asked: string[]) => !asked[0]?.includes(':open') && known(...asked);
    const { closest } = Element.prototype;
    Element.prototype.closest = function (selector: string) {
      if (selector.includes(':open')) throw new SyntaxError(selector);
      return closest.call(this, selector);
    };
  });
  await open(page);
  await frame(page, 'note').click();
  await page.keyboard.press('Delete');
  await expect(frame(page, 'note')).toHaveCount(0);
});
