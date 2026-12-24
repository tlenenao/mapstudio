import type { Change, Definition } from '@mapstudio/core';
import type { Locator, Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import { recordFrames } from './frames.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: Change[] };
        selection: string[];
        setReadOnly: (value: boolean) => void;
        change: (label: string, recipe: (draft: Definition) => void) => void;
      };
    };
    changes: Change[];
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

test.describe('a gesture given up leaves no trace', () => {
  const ways: Record<string, (page: Page) => Promise<unknown>> = {
    Escape: (page) => page.keyboard.press('Escape'),
    'a cancelled pointer': (page) =>
      frame(page, 'repairs').evaluate((element) =>
        element.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })),
      ),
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

test.describe('the zoom', () => {
  const lines = (page: Page) =>
    page.locator('[data-block="intro"] [data-line]').evaluateAll((all) => all.map((one) => one.textContent));
  const label = (page: Page) => page.getByRole('button', { name: 'Taille réelle' });

  test('keeps the lines of text at 50 % and 200 %', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+1');
    await expect(label(page)).toHaveText(/^100/);
    const [before, real] = [await lines(page), await block(page, 'intro').boundingBox()];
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

test.describe('the images during a gesture', () => {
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
