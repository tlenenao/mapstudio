import type { Page } from '@playwright/test';
import {
  act,
  button,
  field,
  ID,
  open,
  openPanel,
  panel,
  preview,
  saved,
  send,
  tell,
  test,
} from './assistant.ts';
import { expect, expectAccessible } from './fixtures.ts';

const bar = (page: Page) => page.getByRole('dialog', { name: 'Commandes de la page' });
const typed = (page: Page) => bar(page).getByRole('combobox');
const rows = (page: Page) => bar(page).getByRole('option');
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
async function openBar(page: Page) {
  await page.keyboard.press('Control+k');
  await expect(typed(page)).toBeFocused();
}

test('a command by its name, then the block has the focus again', async ({ page, service }, info) => {
  await open(page);
  await frame(page, 'main-1').click();
  await page.keyboard.press('ArrowUp');
  await openBar(page);
  await expect(bar(page)).toContainText('À propos de : ');
  // There before its words, or they may not be announced.
  await expect(bar(page).locator('[role="status"]')).toHaveCSS('display', 'block');
  await expectAccessible(page);
  await info.attach('palette', { body: await page.screenshot(), contentType: 'image/png' });
  await typed(page).fill('annuler');
  await expect(rows(page)).toHaveText([/^Annuler/, 'Demander à l’assistant : « annuler »']);
  await expect(rows(page).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByText(/^Annulé/)).toBeVisible();
  await expect(frame(page, 'main-1')).toBeFocused();
  // With the arrows and the pointer too, and the focus goes where the command puts it.
  await openBar(page);
  await typed(page).fill('bloc');
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.press('ArrowUp');
  await expect(rows(page).last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await rows(page).getByText('Supprimer le bloc').click();
  await expect(frame(page, 'main-1')).toHaveCount(0);
  await expect(page.locator('[data-frame]:focus')).toHaveCount(1);
  await send(page);
  await expect.poll(() => saved(service).map(({ id }) => id)).not.toContain('main-1');
});

test('a request about the chosen block: seen first, and « Appliquer » has the focus', async ({
  page,
  assistant,
  service,
}) => {
  await open(page);
  await frame(page, 'main-1').click();
  await openBar(page);
  await typed(page).fill('ce graphique en barres triées');
  await expect(rows(page)).toHaveText(['Demander à l’assistant : « ce graphique en barres triées »']);
  await page.keyboard.press('Enter');
  await expect(preview(page)).toBeVisible();
  await expect(button(page, 'Appliquer')).toBeFocused();
  expect(assistant.turns[0]?.context.selection).toEqual(['main-1']);
  // The page waits under the proposal.
  await page.keyboard.press('Control+k');
  await expect(page.getByText('Une proposition est affichée')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(preview(page)).toHaveCount(0);
  // The same words again, from the open panel.
  await openBar(page);
  await typed(page).fill('ce graphique en barres triées');
  await page.keyboard.press('Enter');
  await expect.poll(() => assistant.turns.length).toBe(2);
  await expect(field(page)).toHaveValue('ce graphique en barres triées');
  await send(page);
  await expect
    .poll(() => saved(service).find(({ id }) => id === 'main-1'))
    .toMatchObject({ kind: 'ranking' });
});

test('a proposal that comes while the bar is open closes it', async ({ page, assistant }) => {
  const shown = Promise.withResolvers<void>();
  assistant.answers = [
    async () => {
      await shown.promise;
      return act('Au carré.', [{ do: 'set-format', format: 'square' }]);
    },
  ];
  await open(page);
  await openPanel(page);
  await tell(page, 'au carré');
  await openBar(page);
  shown.resolve();
  await expect(preview(page)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
});

test('a bar that is still loading when the proposal comes does not open over it', async ({
  page,
  context,
  assistant,
}) => {
  const [chunk, shown] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let isAsked = false;
  await context.route(/\/Palette-[^/]*\.js/, async (route) => {
    isAsked = true;
    await chunk.promise;
    await route.continue();
  });
  assistant.answers = [
    async () => {
      await shown.promise;
      return act('Au carré.', [{ do: 'set-format', format: 'square' }]);
    },
  ];
  await open(page);
  await openPanel(page);
  await tell(page, 'au carré');
  await page.keyboard.press('Control+k');
  await expect.poll(() => isAsked).toBe(true);
  shown.resolve();
  await expect(preview(page)).toHaveAttribute('aria-busy', 'false');
  chunk.resolve();
  await expect(page.getByText('Une proposition est affichée')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await button(page, 'Appliquer').click();
  await expect(preview(page)).toHaveCount(0);
});

test('without a block, nothing is said of one; Escape and a click beside change nothing', async ({
  page,
  service,
}) => {
  await open(page);
  const before = JSON.stringify(service.find(ID).definition);
  await openBar(page);
  await expect(bar(page)).not.toContainText('À propos de');
  await expect(rows(page).filter({ hasText: 'Supprimer' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await frame(page, 'kpi-1').click();
  await openBar(page);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(frame(page, 'kpi-1')).toBeFocused();
  await expect(frame(page, 'kpi-1')).toHaveAttribute('aria-pressed', 'true');
  await openBar(page);
  await page.mouse.click(5, 5);
  await expect(bar(page)).toHaveCount(0);
  await send(page);
  expect(JSON.stringify(service.find(ID).definition)).toBe(before);
});

test('while a text is typed: the bar opens, and the text is kept', async ({ page, service }) => {
  await open(page);
  await frame(page, 'text-0').click();
  await page.keyboard.press('Enter');
  const text = page.locator('[contenteditable="true"]');
  await expect(text).toBeFocused();
  await page.keyboard.type('Bonjour');
  await openBar(page);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(text).toBeFocused();
  // No hand is faster: the editor of texts puts its caret back once more, 20 ms after the focus.
  await page.waitForTimeout(50);
  await page.keyboard.type(' encore');
  await expect(text).toContainText('Bonjour encore');
  await send(page);
  await expect.poll(() => JSON.stringify(service.find(ID).definition)).toContain('Bonjour encore');
});

test('the assistant is off: only the commands, and nothing of it is loaded', async ({ page, portal }) => {
  const plain = portal.settings;
  portal.settings = () => ({ ...plain(), assistant: null });
  await open(page);
  await openBar(page);
  await typed(page).fill('ce graphique');
  await expect(rows(page)).toHaveCount(0);
  await expect(bar(page)).toContainText('Aucune commande ne correspond.');
  await expect(bar(page)).not.toContainText('assistant');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  expect(portal.addresses.filter((address) => /\/(?:Assistant|command)-[^/]+\.js$/.test(address))).toEqual(
    [],
  );
});
