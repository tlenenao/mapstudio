import type { Definition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: unknown[] };
        selection: string[];
        change: (label: string, recipe: (draft: Definition) => void) => void;
      };
    };
  };
};
const TYPE = 'application/x-mapstudio+json';
const open = async (page: Page, query = '') => {
  await page.addInitScript(() => localStorage.setItem('mapstudio:advanced', '1'));
  await page.goto(`/tests/pages/editor.html${query}`);
  await expect(page.locator('[data-lasso]')).toBeAttached();
};
const state = (page: Page) =>
  page.evaluate(() => {
    const { history, selection } = (window as unknown as Demo).editor.store.getState();
    return {
      ...{ selection, steps: history.past.length },
      blocks: history.definition.pages[0]?.blocks ?? [],
    };
  });
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const status = (page: Page) => page.getByRole('status').first();
const paste = (page: Page, type: string, words: string) =>
  page.evaluate(
    ([type, words]) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData(type, words);
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    [type, words] as const,
  );

test('two blocks are copied from a page and pasted on another, twice, through the real clipboard', async ({
  page,
}) => {
  await open(page);
  await frame(page, 'visits').click();
  await frame(page, 'badge').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+c');
  await expect(status(page)).toHaveText('2 blocs copiés');
  await open(page, '?empty');
  await page.getByRole('region', { name: 'Page' }).focus();
  await page.keyboard.press('Control+v');
  await expect(status(page)).toHaveText('2 blocs collés');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await state(page)).blocks.length).toBe(4);
  const { blocks, selection } = await state(page);
  expect(new Set(blocks.map(({ id }) => id)).size).toBe(4);
  expect(selection).toHaveLength(2);
  expect(blocks.map(({ type }) => type).sort()).toEqual(['kpi', 'kpi', 'shape', 'shape']);
});

test('Ctrl+D makes a copy 5 mm away, selected; Ctrl+X takes away', async ({ page }) => {
  await open(page);
  await frame(page, 'badge').click();
  await page.keyboard.press('Control+d');
  await expect(status(page)).toHaveText('Bloc dupliqué');
  const { blocks, selection, steps } = await state(page);
  expect(steps).toBe(1);
  expect(blocks.at(-1)).toMatchObject({ id: selection[0], placement: { rect: { x: 165, y: 13 } } });
  await expect(page.locator(`[data-frame="${selection[0]}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`[data-frame="${selection[0]}"]`)).toBeFocused();
  await page.keyboard.press('Control+x');
  expect((await state(page)).blocks).toHaveLength(blocks.length - 1);
  await page.keyboard.press('Control+v');
  expect((await state(page)).blocks).toHaveLength(blocks.length);
});

test('words of another application become a text; hostile blocks and those of another version write nothing', async ({
  page,
}) => {
  await open(page);
  await frame(page, 'note').click();
  await paste(page, TYPE, '{"version":4,"from":"../..","blocks":[{"type":"text"}],"tables":[]}');
  await paste(page, TYPE, '{"version":99}');
  await expect(status(page)).toContainText('Rechargez la page');
  expect((await state(page)).steps).toBe(0);
  await paste(page, 'text/plain', '<img src=x onerror=alert(1)>\nDeux');
  await expect(status(page)).toHaveText('Bloc collé');
  const { blocks } = await state(page);
  expect(blocks.at(-1)).toMatchObject({
    type: 'text',
    text: [{ runs: [{ text: '<img src=x onerror=alert(1)>' }] }, { runs: [{ text: 'Deux' }] }],
  });
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
});

test('in a field and in an open text, the browser copies and pastes as anywhere', async ({ page }) => {
  await open(page);
  await frame(page, 'note').click();
  const field = page.getByRole('textbox', { name: 'Nom' });
  await field.fill('Amber');
  await field.press('Control+a');
  await field.press('Control+c');
  await field.press('End');
  await field.press('Control+v');
  await expect(field).toHaveValue('AmberAmber');
  await frame(page, 'note').dblclick();
  const text = page.locator('[contenteditable="true"]');
  await expect(text).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+v');
  await expect(text).toHaveText('Amber');
  expect((await state(page)).blocks).toHaveLength(12);
});

test('the palette copies, and takes the style of a block to another', async ({ page }) => {
  await open(page);
  await frame(page, 'badge').click();
  const palette = async (typed: string) => {
    await page.keyboard.press('Control+k');
    await expect(page.getByPlaceholder('Cherchez une commande')).toBeFocused();
    await page.keyboard.type(typed);
    await page.keyboard.press('Enter');
  };
  await palette('copier le style');
  await expect(status(page)).toHaveText('Style copié');
  await frame(page, 'visits').click();
  await palette('appliquer');
  await expect(status(page)).toHaveText('Rien à reprendre pour ce type de bloc.');
  await palette('copier');
  await expect(status(page)).toHaveText('Bloc copié');
  await page.keyboard.press('Control+v');
  await expect(status(page)).toHaveText('Bloc collé');
});

test('Ctrl+X takes away only what it copied, and says what stays', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { store } = (window as unknown as Demo).editor;
    store.getState().change('essai', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'note');
      if (block?.type === 'text') Object.assign(block, { role: 'summary', mode: 'auto', text: [] });
    });
  });
  await frame(page, 'badge').click();
  await frame(page, 'note').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+x');
  await expect(status(page)).toContainText('Bloc supprimé. Le sommaire ne se copie pas');
  const ids = async () => (await state(page)).blocks.map(({ id }) => id);
  expect(await ids()).toContain('note');
  expect(await ids()).not.toContain('badge');
});
