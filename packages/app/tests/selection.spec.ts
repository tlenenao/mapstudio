import type { Definition, Rect } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import { recordFrames } from './frames.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: unknown[] };
        selection: string[];
        change: (label: string, recipe: (draft: Definition) => void) => void;
      };
    };
    composer: { current: { settled: () => Promise<unknown> } | null };
  };
};
const open = async (page: Page, query = '') => {
  await page.addInitScript(() => localStorage.setItem('mapstudio:advanced', '1'));
  await page.goto(`/tests/pages/editor.html${query}`);
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
  await expect(page.locator('[data-lasso]')).toBeAttached();
};
const state = (page: Page) =>
  page.evaluate(() => {
    const { history, selection } = (window as unknown as Demo).editor.store.getState();
    return {
      selection,
      steps: history.past.length,
      ids: history.definition.pages[0]?.blocks.map(({ id }) => id) ?? [],
    };
  });
/** Three blocks out of the grid, of unequal widths. */
const RECTS: Record<string, Rect> = {
  badge: { x: 20, y: 200, width: 30, height: 12 },
  band: { x: 72, y: 215, width: 50, height: 10 },
  note: { x: 150, y: 230, width: 40, height: 30 },
};
const detachThree = async (page: Page) => {
  await page.evaluate(async (rects) => {
    const { store, composer } = (window as unknown as Demo).editor;
    store.getState().change('essai', (draft) => {
      for (const block of draft.pages[0]?.blocks ?? []) {
        const rect = rects[block.id];
        if (rect) block.placement = { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 1 };
      }
    });
    await composer.current?.settled();
  }, RECTS);
};
const rects = (page: Page) =>
  page.evaluate(() => {
    const { history } = (window as unknown as Demo).editor.store.getState();
    const of = (id: string) => {
      const placement = history.definition.pages[0]?.blocks.find((block) => block.id === id)?.placement;
      if (placement?.mode !== 'free') throw new Error(`${id} is in the grid`);
      return placement.rect;
    };
    return { badge: of('badge'), band: of('band'), note: of('note') };
  });
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const status = (page: Page) => page.getByRole('status').first();
const boxOf = async (page: Page, id: string) => {
  const box = await frame(page, id).boundingBox();
  if (!box) throw new Error('not on the screen');
  return box;
};
const pick = async (page: Page, ...ids: string[]) => {
  for (const [i, id] of ids.entries()) await frame(page, id).click(i > 0 ? { modifiers: ['Shift'] } : {});
};

test('out of the advanced mode, Shift and a click select one block', async ({ page }) => {
  await page.goto('/tests/pages/editor.html');
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
  await pick(page, 'note', 'badge');
  expect((await state(page)).selection).toEqual(['badge']);
  await page.keyboard.press('Control+a');
  expect((await state(page)).selection).toEqual(['badge']);
});

test('three blocks chosen with Shift go away and come back in one step', async ({ page }) => {
  await open(page);
  await pick(page, 'note', 'badge', 'visits', 'band');
  await expect(status(page)).toHaveText('4 blocs sélectionnés');
  await frame(page, 'band').click({ modifiers: ['Shift'] });
  await expect(page.getByRole('heading', { name: '3 blocs sélectionnés' })).toBeVisible();
  await expect(page.locator('[data-handle]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Supprimer les blocs' })).toBeVisible();
  await expectAccessible(page);
  const before = await state(page);
  expect(before.selection).toEqual(['note', 'badge', 'visits']);
  await page.keyboard.press('Delete');
  await expect(status(page)).toContainText('3 blocs supprimés');
  expect((await state(page)).ids).toHaveLength(before.ids.length - 3);
  await page.keyboard.press('Control+z');
  expect(await state(page)).toMatchObject({ ids: before.ids, steps: before.steps });
});

test('the lasso takes what it touches, and a click beside leaves everything', async ({ page }) => {
  await open(page);
  await detachThree(page);
  const [from, to] = [await boxOf(page, 'badge'), await boxOf(page, 'band')];
  const view = await page.getByRole('region', { name: 'Page', exact: true }).boundingBox();
  if (!view) throw new Error('no page');
  // From beside the page, up to a corner of the second one.
  await page.mouse.move(view.x + 8, to.y + 3);
  await page.mouse.down();
  await page.mouse.move(to.x + 4, from.y + 2, { steps: 5 });
  await expect(page.locator('[data-lasso]')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('[data-lasso]')).toBeHidden();
  expect((await state(page)).selection).toEqual(expect.arrayContaining(['badge', 'band']));
  expect((await state(page)).selection).not.toContain('note');
  await page.mouse.click(view.x + 8, to.y + 3);
  expect((await state(page)).selection).toEqual([]);
});

test('three blocks are dragged as one, then a click takes one of them', async ({ page }) => {
  await open(page);
  await detachThree(page);
  await pick(page, 'badge', 'band', 'note');
  const { steps } = await state(page);
  const { x, y, width, height } = await boxOf(page, 'band');
  const [startX, startY] = [x + width / 2, y + height / 2];
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 13, startY - 41, { steps: 6 });
  // The last move is drawn with the next image.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const during = await boxOf(page, 'note');
  await page.mouse.up();
  await expect(status(page)).toHaveText('3 blocs déplacés');
  const after = await boxOf(page, 'note');
  expect(Math.hypot(after.x - during.x, after.y - during.y)).toBeLessThan(1);
  const now = await rects(page);
  expect(now.band.x).toBeGreaterThan(RECTS.band?.x ?? 0);
  expect(now.band.x - now.badge.x).toBeCloseTo(52, 2);
  expect(now.note.y - now.band.y).toBeCloseTo(15, 2);
  expect(await state(page)).toMatchObject({ steps: steps + 1, selection: ['badge', 'band', 'note'] });
  await frame(page, 'band').click();
  expect((await state(page)).selection).toEqual(['band']);
});

test('with the keys alone: choose three, move them, align them, share them out', async ({ page }) => {
  await open(page);
  await detachThree(page);
  await frame(page, 'note').focus();
  expect((await state(page)).selection).toEqual(['note']);
  await page.keyboard.press('Shift+Space');
  await expect(status(page)).toContainText('gardé');
  for (const id of ['badge', 'band']) {
    // Tab goes from block to block without letting go of the others.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      if (await frame(page, id).evaluate((element) => element === document.activeElement)) break;
      if (i === 11) throw new Error(`Tab does not reach ${id}`);
    }
    await page.keyboard.press('Shift+Space');
  }
  await expect(status(page)).toHaveText('3 blocs sélectionnés');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(status(page)).toHaveText('3 blocs déplacés');
  expect((await rects(page)).badge.y).toBe(190);
  const top = page.getByRole('button', { name: 'En haut', exact: true });
  for (let i = 0; i < 80 && !(await top.evaluate((one) => one === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('3 blocs alignés');
  await expect(top).toBeFocused();
  await page.getByRole('button', { name: 'En largeur' }).focus();
  await page.keyboard.press('Enter');
  const { badge, band, note } = await rects(page);
  expect([band.y, note.y]).toEqual([badge.y, badge.y]);
  expect(band.x - badge.x - badge.width).toBeCloseTo(note.x - band.x - band.width, 1);
  const group = page.getByRole('button', { name: 'Grouper les blocs' });
  await group.focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('3 blocs groupés');
  // The same button now undoes it.
  await expect(page.getByRole('button', { name: 'Dissocier les blocs' })).toBeFocused();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/trois-blocs-alignes.png` });
});

test('a group is taken by a click on any of its blocks, and one of them by two', async ({ page }) => {
  await open(page);
  await detachThree(page);
  await pick(page, 'badge', 'band');
  await page.keyboard.press('Control+g');
  await expect(status(page)).toHaveText('2 blocs groupés');
  await frame(page, 'intro').click();
  expect((await state(page)).selection).toEqual(['intro']);
  await frame(page, 'band').click();
  expect((await state(page)).selection.toSorted()).toEqual(['badge', 'band']);
  await expect(page.getByRole('button', { name: 'Dissocier les blocs' })).toBeVisible();
  await expectAccessible(page);
  await expect(status(page)).toHaveText('Groupe de 2 blocs sélectionné');
  await expect(frame(page, 'band')).toHaveAccessibleName(/Dans un groupe/);
  await frame(page, 'band').dblclick();
  expect((await state(page)).selection).toEqual(['band']);
  // Still alone for what comes next. Between two handles.
  const { width, height } = await boxOf(page, 'band');
  await frame(page, 'band').click({ position: { x: width / 4, y: height / 2 } });
  expect((await state(page)).selection).toEqual(['band']);
  // With the keys: the focus takes the group, and Enter the block.
  await page.keyboard.press('Escape');
  await frame(page, 'title').focus();
  await page.keyboard.press('Escape');
  await frame(page, 'badge').focus();
  expect((await state(page)).selection).toHaveLength(2);
  await page.keyboard.press('Enter');
  expect((await state(page)).selection).toEqual(['badge']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Space');
  await page.keyboard.press('Control+Shift+g');
  await expect(status(page)).toHaveText('Blocs dissociés');
});

test('a handle is no lasso: the same block stays selected after each of them', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { store, composer } = (window as unknown as Demo).editor;
    store.getState().change('essai', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'badge');
      const rect = { x: 80, y: 120, width: 50, height: 50 };
      if (block) block.placement = { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 1 };
    });
    await composer.current?.settled();
  });
  for (const kind of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'turn']) {
    await frame(page, 'badge').click();
    const { steps } = await state(page);
    const box = await page.locator(`[data-handle="${kind}"]`).boundingBox();
    if (!box) throw new Error(`no handle ${kind}`);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 25, y + 20, { steps: 4 });
    await expect(page.locator('[data-lasso]')).toBeHidden();
    await page.mouse.up();
    expect(await state(page), kind).toMatchObject({ selection: ['badge'], steps: steps + 1 });
    await page.keyboard.press('Control+z');
  }
});

test('a key never acts on other blocks than the one that has the focus', async ({ page }) => {
  await open(page);
  await detachThree(page);
  // From one block, Tab selects the next one.
  await frame(page, 'badge').click();
  await page.keyboard.press('Tab');
  const [next] = (await state(page)).selection;
  expect(next).not.toBe('badge');
  await expect(frame(page, next as string)).toBeFocused();
  // Among several, it stays on them, and only looks at the others.
  await pick(page, 'badge', 'band');
  await frame(page, 'note').focus();
  const before = await state(page);
  expect(before.selection).toEqual(['badge', 'band']);
  for (const key of ['Delete', 'ArrowRight', 'Control+d', 'Control+x', 'Control+Alt+v']) {
    await page.keyboard.press(key);
    await expect(status(page), key).toContainText('ne fait pas partie');
    expect(await state(page), key).toEqual(before);
    await page.keyboard.press('Shift');
  }
  await page.keyboard.press('Shift+Space');
  await page.keyboard.press('Delete');
  await expect(status(page)).toContainText('3 blocs supprimés');
});

test('on arrival, with the focus on the title, the keys are those of the page', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeFocused();
  await page.keyboard.press('Control+a');
  const { ids, selection } = await state(page);
  expect(selection).toHaveLength(ids.length);
  await page.keyboard.press('Escape');
  expect((await state(page)).selection).toEqual([]);
});

test('Ctrl+A takes the page; blocks of the grid stay where they are, and it is said', async ({ page }) => {
  await open(page);
  await frame(page, 'note').click();
  await page.keyboard.press('Control+a');
  const { ids, selection } = await state(page);
  expect(selection).toHaveLength(ids.length);
  await page.keyboard.press('ArrowRight');
  await expect(status(page)).toContainText('10 blocs de la grille restent à leur place');
  // In a field, it takes the words.
  await page.getByRole('textbox', { name: 'Nom' }).focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+a');
  expect((await state(page)).selection).toHaveLength(ids.length);
});

test.describe('the images during a gesture', () => {
  test.use({ fixedClock: false });
  test('twenty blocks out of forty: no request, and nothing written before the release', async ({ page }) => {
    await open(page, '?blocks=40');
    await page.evaluate(async () => {
      const { store, composer } = (window as unknown as Demo).editor;
      store.getState().change('essai', (draft) => {
        draft.pages[0]?.blocks.slice(-20).forEach((block, i) => {
          const rect = { x: 20 + (i % 5) * 34, y: 80 + Math.floor(i / 5) * 40, width: 30, height: 30 };
          block.placement = { mode: 'free', slot: null, density: null, rect, rotation: 0, z: i };
        });
      });
      await composer.current?.settled();
    });
    await page.keyboard.press('Control+a');
    await page.waitForLoadState('networkidle');
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    const { steps } = await state(page);
    const { x, y } = await boxOf(page, 'more-39');
    await page.mouse.move(x + 5, y + 5);
    await page.mouse.down();
    const { perSecond, slowShare } = await recordFrames(page, () =>
      page.mouse.move(x + 45, y - 40, { steps: 90 }),
    );
    console.log(`${perSecond.toFixed(1)} images/s, ${(100 * slowShare).toFixed(1)} % of 25 ms or more`);
    expect((await state(page)).steps).toBe(steps);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(requests).toEqual([]);
    expect((await state(page)).steps).toBe(steps);
  });
});
