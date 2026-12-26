import type { Block, Definition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import type { Composer } from '../src/page/compose.ts';
import { expect, expectAccessible, test } from './fixtures.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: unknown[] };
        page: number;
        setPage: (page: number) => void;
        select: (ids: string[]) => void;
        setReadOnly: (value: boolean) => void;
        change: (label: string, recipe: (draft: Definition) => void) => void;
      };
    };
    composer: { current: Composer | null };
  };
};
const text = (id: string, role: 'title' | 'body', words: string): Block => ({
  ...{ id, type: 'text', role, mode: 'locked', alt: null, group: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
  placement: { mode: 'grid', slot: role === 'title' ? 'banner' : 'main', order: 0, span: null },
});
const PAGES: Definition['pages'] = [
  {
    id: 'one',
    grid: null,
    blocks: [text('t1', 'title', 'Les ateliers'), text('b1', 'body', 'Premier texte')],
  },
  {
    id: 'two',
    grid: null,
    blocks: [text('t2', 'title', 'Les délais'), text('b2', 'body', 'Deuxième texte')],
  },
  { id: 'three', grid: null, blocks: [text('b3', 'body', 'Troisième texte')] },
];
async function open(page: Page, pages = PAGES) {
  await page.goto('/tests/pages/editor.html');
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
  await page.evaluate((pages) => {
    const { change } = (window as unknown as Demo).editor.store.getState();
    change('commencer', (draft) => {
      draft.pages = pages;
    });
    (window as unknown as Demo).editor.store.getState().setPage(0);
  }, pages);
  await expect(options(page)).toHaveCount(pages.length);
}
// The path of the keyboard is to look at: CI keeps the films.
test.use({ video: 'on' });
const bar = (page: Page) => page.getByRole('region', { name: 'Pages', exact: true });
const options = (page: Page) => bar(page).getByRole('option');
const shown = (page: Page) => bar(page).getByRole('option', { selected: true });
const tool = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });
const insert = (page: Page, name: string) =>
  page.getByRole('toolbar', { name: 'Insérer' }).getByRole('button', { name, exact: true });
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const status = (page: Page) => page.getByRole('status').first();
const names = (page: Page) =>
  options(page).evaluateAll((all) => all.map((one) => one.lastElementChild?.textContent));

test('one page: no bar, and a button that adds a page', async ({ page }) => {
  await page.goto('/tests/pages/editor.html');
  await expect(frame(page, 'intro')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await insert(page, 'Ajouter une page').click();
  await expect(shown(page)).toHaveAccessibleName('Page 2');
  await expect(status(page)).toHaveText('Page 2 sur 2');
  await expect(insert(page, 'Ajouter une page')).toHaveCount(0);
  await expect(frame(page, 'intro')).toHaveCount(0);
  // What is inserted is on the page shown.
  await insert(page, 'Titre').click();
  await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toBeFocused();
  await page.keyboard.type('Les délais');
  await page.keyboard.press('Escape');
  await expect(shown(page)).toHaveAccessibleName('Page 2, Les délais');
  await expectAccessible(page);
});

test('the keyboard alone goes through the pages, adds, moves, removes, and comes back', async ({ page }) => {
  await open(page);
  expect(await names(page)).toEqual(['Page 1, Les ateliers', 'Page 2, Les délais', 'Page 3']);
  await options(page).first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toHaveAccessibleName('Page 2, Les délais');
  await expect(frame(page, 'b2')).toBeVisible();
  await expect(frame(page, 'b1')).toHaveCount(0);
  await page.keyboard.press('Control+ArrowRight');
  await expect.poll(() => names(page)).toEqual(['Page 1, Les ateliers', 'Page 2', 'Page 3, Les délais']);
  await expect(shown(page)).toBeFocused();
  await expect(status(page)).toHaveText('Page 3 sur 3');
  // To the tools of the bar.
  await page.keyboard.press('Tab');
  await expect(tool(page, 'Ajouter une page')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(options(page)).toHaveCount(4);
  await expect(shown(page)).toBeFocused();
  await expect(shown(page)).toHaveAccessibleName('Page 4');
  await expect(tool(page, 'Ajouter une page')).toBeDisabled();
  await expect(tool(page, 'Dupliquer')).toBeDisabled();
  // On an empty page too, Tab reaches the page, which may scroll.
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toHaveAttribute('tabindex', '0');
  await expect(bar(page)).toContainText('Quatre pages au plus.');
  await expectAccessible(page);
  await page.screenshot({ path: test.info().outputPath('four.png') });
  await page.keyboard.press('Delete');
  await expect(options(page)).toHaveCount(3);
  await expect(status(page)).toHaveText('Page 4 supprimée. Page 3 sur 3');
  await expect(shown(page)).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(options(page)).toHaveCount(4);
  await expect(status(page)).toHaveText('Annulé : supprimer une page. Page 4 sur 4');
});

test('the page removed gives its place to the next one, and one page is left without a bar', async ({
  page,
}) => {
  await open(page);
  await tool(page, 'Supprimer').click();
  await expect(shown(page)).toHaveAccessibleName('Page 1, Les délais');
  await expect(shown(page)).toBeFocused();
  await tool(page, 'Supprimer').click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(options(page)).toHaveCount(2);
});

test('a change undone from another page goes back to its own, and says it', async ({ page }) => {
  await open(page);
  await frame(page, 'b1').focus();
  await page.keyboard.press('Delete');
  await expect(frame(page, 'b1')).toHaveCount(0);
  await options(page).last().click();
  await expect(frame(page, 'b3')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(frame(page, 'b1')).toBeVisible();
  await expect(status(page)).toHaveText('Annulé : supprimer un bloc. Page 1 sur 3');
});

test('the focus follows an undo to its page, and Delete takes the page that has the focus', async ({
  page,
}) => {
  await open(page);
  await frame(page, 'b1').focus();
  await page.keyboard.press('Delete');
  await options(page).last().click();
  await expect(options(page).last()).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(shown(page)).toHaveAccessibleName('Page 1, Les ateliers');
  await expect(shown(page)).toBeFocused();
  // The list alone moves its focus with Ctrl, and shows nothing else.
  await page.keyboard.press('Control+End');
  await expect(options(page).last()).toBeFocused();
  await page.keyboard.press('Delete');
  await expect.poll(() => names(page)).toEqual(['Page 1, Les ateliers', 'Page 2, Les délais']);
  await expect(status(page)).toHaveText('Page 3 supprimée. Page 2 sur 2');
});

test('an undo that leaves one page gives the focus of the bar to the page', async ({ page }) => {
  await page.goto('/tests/pages/editor.html');
  await expect(frame(page, 'intro')).toBeVisible();
  await insert(page, 'Ajouter une page').click();
  await shown(page).focus();
  await page.keyboard.press('Control+z');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toBeFocused();
});

test('a block moves on its own page, with the pointer and the keys', async ({ page }) => {
  await open(page);
  await options(page).nth(1).click();
  await frame(page, 'b2').focus();
  await page.keyboard.press('ArrowDown');
  const placed = () =>
    page.evaluate(() =>
      (window as unknown as Demo).editor.store
        .getState()
        .history.definition.pages.map(({ blocks }) =>
          blocks.map(({ placement }) => placement.mode === 'grid' && placement.slot),
        ),
    );
  expect(await placed()).toEqual([['banner', 'main'], ['banner', 'side'], ['main']]);
  const box = await frame(page, 'b2').boundingBox();
  const sheet = await page.getByRole('application').boundingBox();
  if (!box || !sheet) throw new Error('not on the screen');
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(sheet.x + sheet.width * 0.3, sheet.y + sheet.height * 0.5, { steps: 8 });
  await page.mouse.up();
  expect(await placed()).toEqual([['banner', 'main'], ['banner', 'main'], ['main']]);
});

test('the summary: one for the document, and a plain text once it is written by hand', async ({ page }) => {
  await open(page);
  await insert(page, 'Sommaire').click();
  await expect(insert(page, 'Sommaire')).toBeDisabled();
  await expect(page.getByText('Un seul sommaire par infographie.')).toBeVisible();
  const list = page.locator('section [data-block]', { hasText: '2 · Les délais' }).first();
  await expect(list).toBeVisible();
  await tool(page, 'Dupliquer').click();
  await expect(status(page)).toHaveText('Le sommaire n’est pas dupliqué. Page 2 sur 4');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: /^Bloc Sommaire/ }).dblclick();
  const typing = page.getByRole('textbox', { name: 'Texte', exact: true });
  await expect(typing).toContainText('Les délais');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' et la suite');
  await page.keyboard.press('Escape');
  const roles = await page.evaluate(() =>
    (window as unknown as Demo).editor.store
      .getState()
      .history.definition.pages[0]?.blocks.flatMap((block) =>
        block.type === 'text' ? [[block.role, block.mode]] : [],
      ),
  );
  expect(roles).toContainEqual(['body', 'locked']);
  expect(roles?.flat()).not.toContain('summary');
  await expect(insert(page, 'Sommaire')).toBeEnabled();
});

test('twenty quick changes of page: the last one is shown, and nothing is asked for', async ({ page }) => {
  await open(page);
  await options(page).first().focus();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const longest = await page.evaluate(async () => {
    const { store } = (window as unknown as Demo).editor;
    let longest = 0;
    for (let i = 1; i <= 20; i++) {
      const start = performance.now();
      store.getState().setPage(i % 3);
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      longest = Math.max(longest, performance.now() - start);
    }
    return longest;
  });
  test.info().annotations.push({ type: 'longest change of page, ms', description: longest.toFixed(0) });
  await expect(frame(page, 'b3')).toBeVisible();
  await expect(shown(page)).toHaveAccessibleName('Page 3');
  expect(requests).toEqual([]);
  // The machine of a developer is shared.
  if (process.env.CI) expect(longest).toBeLessThan(100);
});

test('read only: the pages are still there to look at', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as Demo).editor.store.getState().setReadOnly(true));
  await expect(bar(page).getByRole('button')).toHaveCount(0);
  await options(page).nth(1).click();
  await expect(frame(page, 'b2')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(status(page)).toHaveText('Lecture seule : la page ne peut pas être modifiée');
  await expect(options(page)).toHaveCount(3);
});

test('in a small window: the bar comes after the page, before the settings, and scrolls with them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await open(page);
  const topOf = (one: ReturnType<Page['locator']>) => one.evaluate((e) => e.getBoundingClientRect().top);
  const canvas = page.getByRole('region', { name: 'Page', exact: true });
  expect(await topOf(bar(page))).toBeGreaterThan(await topOf(canvas));
  expect(await topOf(insert(page, 'Titre'))).toBeGreaterThan(await topOf(bar(page)));
  const { left, right } = await bar(page).evaluate((e) => e.getBoundingClientRect());
  expect([left >= 0, right <= 640]).toEqual([true, true]);
  await expectAccessible(page);
});
