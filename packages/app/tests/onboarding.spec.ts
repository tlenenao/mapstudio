import type { Page } from '@playwright/test';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { signIn } from './portal.ts';
import { openWorkshop } from './workshop.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const bubble = (page: Page) => page.getByRole('dialog', { name: /^Visite guidée/ });
const waiting = (page: Page) => page.getByRole('region', { name: 'Visite guidée' });
const offer = (page: Page) => button(page, 'Découvrir en une minute');
const help = (page: Page) => page.getByRole('dialog', { name: 'Aide' });
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
}
/** For the person who reviews: only when a folder is given. */
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}
/** All of it is in the window, and nothing scrolls sideways. */
async function expectWhole(page: Page): Promise<void> {
  const box = await bubble(page).boundingBox();
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  expect(box).not.toBeNull();
  if (!box) return;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}
/** With the keyboard alone, from where the focus is. */
async function reach(page: Page, name: string | RegExp, role: 'button' | 'link' = 'button') {
  const target = page.getByRole(role, { name }).first();
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`not reached: ${name}`);
}

for (const [size, viewport] of [
  ['wide', { width: 1280, height: 800 }],
  ['320', { width: 320, height: 640 }],
  // The first window at a zoom of 200 %.
  ['200', { width: 640, height: 400 }],
] as const)
  test.describe(size, () => {
    test.use({ viewport });

    test('the five steps, with the keyboard alone, from the library to the export', async ({
      page,
      portal,
    }) => {
      openWorkshop(portal);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page);
      // Offered, and nothing more: it neither starts nor takes the focus.
      await expect(offer(page)).toBeVisible();
      await expect(bubble(page)).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
      await expectAccessible(page);

      await reach(page, 'Découvrir en une minute');
      await page.keyboard.press('Enter');
      await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 1 sur 5');
      await expect(bubble(page)).toContainText('Créer');
      await expect(button(page, 'Suivant')).toBeFocused();
      expect(await bubble(page).evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(
        0,
      );
      await expectWhole(page);
      await expectAccessible(page);
      await shoot(page, `1-create-${size}`);

      // The next step is on another screen: the focus is on what leads there.
      await page.keyboard.press('Enter');
      await expect(waiting(page)).toContainText('créez-en une');
      await expect(button(page, 'Nouvelle infographie')).toBeFocused();
      await expectAccessible(page);
      await page.keyboard.press('Enter');
      await reach(page, /Atelier vélo/, 'link');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Où et quand');
      await reach(page, 'Suivant');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sur quel support');
      await reach(page, 'Suivant', 'link');
      await page.keyboard.press('Enter');

      // It comes with its screen: told, and the focus stays where the screen puts it.
      await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 2 sur 5');
      await expect(page.locator('h1:not([inert] h1)')).toBeFocused();
      await expect(page.getByRole('status').filter({ hasText: 'étape 2 sur 5' })).toHaveCount(1);
      await expect(page.getByText('4 points de départ sont prêts.')).toBeVisible({ timeout: 15_000 });
      // The last choice can be seen whole, above the bubble.
      const last = page.getByRole('button', { name: /^Choisir «/ }).last();
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const [choice, over] = [await last.boundingBox(), await bubble(page).boundingBox()];
      expect((choice?.y ?? 0) + (choice?.height ?? 0)).toBeLessThanOrEqual(over?.y ?? 0);
      await page.evaluate(() => scrollTo(0, 0));
      await expectWhole(page);
      await expectAccessible(page);
      await shoot(page, `2-variant-${size}`);
      await reach(page, /^Choisir «/);
      await page.keyboard.press('Enter');

      await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
      await expect(button(page, 'Exporter…')).toBeVisible();
      await expectWhole(page);
      await expectAccessible(page);
      await shoot(page, `3-block-${size}`);
      // The page behind stays usable.
      const block = page.locator('[data-frame]').first();
      await block.focus();
      await expect(block).toHaveAttribute('aria-pressed', 'true');
      await expect(bubble(page)).toBeVisible();

      await reach(page, 'Suivant');
      await page.keyboard.press('Enter');
      await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 4 sur 5');
      await expect(button(page, 'Suivant')).toBeFocused();
      await expectWhole(page);
      await shoot(page, `4-undo-${size}`);
      await page.keyboard.press('Enter');
      await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 5 sur 5');
      // Right under its button.
      const [asked, beside] = [
        await button(page, 'Exporter…').boundingBox(),
        await bubble(page).boundingBox(),
      ];
      expect((beside?.y ?? 0) - (asked?.y ?? 0) - (asked?.height ?? 0)).toBeLessThan(30);
      await expectWhole(page);
      await expectAccessible(page);
      await shoot(page, `5-export-${size}`);
      await expect(button(page, 'Terminer')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(bubble(page)).toHaveCount(0);
      await expect(button(page, 'Aide')).toBeFocused();
    });

    test('the help tells of what is on the screen, and nothing else', async ({ page, portal }) => {
      openWorkshop(portal);
      await open(page);
      await button(page, 'Aide').click();
      await expect(help(page).getByRole('heading', { level: 2 })).toBeFocused();
      await expect(help(page).getByRole('heading', { level: 3 })).toHaveText(['Bibliothèque']);
      await expectAccessible(page);
      await shoot(page, `help-library-${size}`);
      // Its button closes it too.
      await button(page, 'Aide').click();
      await expect(help(page)).toHaveCount(0);
      await page.goto('/new');
      await button(page, 'Aide').click();
      await expect(help(page).getByRole('heading', { level: 3 })).toHaveText(['Nouvelle infographie']);
      await page.keyboard.press('Escape');
      await expect(help(page)).toHaveCount(0);
      await expect(button(page, 'Aide')).toBeFocused();
    });
  });

test('left at the second step, it does not come back, and starts again from the help', async ({
  page,
  portal,
  service,
}) => {
  openWorkshop(portal);
  await open(page);
  await offer(page).click();
  await button(page, 'Suivant').click();
  await expect(waiting(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(waiting(page)).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await expect(button(page, 'Aide')).toBeVisible();
  await expect(offer(page)).toHaveCount(0);
  const kept = await page.evaluate(() => Object.keys(localStorage));
  expect(kept).toEqual([expect.stringMatching(/^mapstudio:tour-1:[0-9a-z]+$/)]);

  // On a page that is open, the first two have nothing to show: skipped.
  await button(page, 'Page vide').click();
  await expect(page).toHaveURL(/\/e\/[^/]+$/);
  await expect(button(page, 'Exporter…')).toBeVisible();
  await expect(bubble(page)).toHaveCount(0);
  await button(page, 'Aide').click();
  await expect(help(page).getByRole('heading', { level: 3 })).toHaveText([
    ...['Annuler et rétablir', 'Exporter', 'Page', 'Réglages généraux'],
  ]);
  await expectAccessible(page);
  await shoot(page, 'help-editor');
  await help(page).getByRole('button', { name: 'Découvrir en une minute' }).click();
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
  await expect(button(page, 'Suivant')).toBeFocused();
  // Under a dialog, it waits.
  await button(page, 'Exporter…').click();
  await expect(page.getByRole('dialog', { name: 'Exporter la page' })).toBeVisible();
  await expect(bubble(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
  await button(page, 'Quitter la visite').click();
  await expect(bubble(page)).toHaveCount(0);
  await expect(button(page, 'Aide')).toBeFocused();
  expect(service.definitions.size).toBe(1);
});

test('in the advanced mode, the help tells how to choose several blocks', async ({ page, portal }) => {
  openWorkshop(portal);
  await page.addInitScript(() => localStorage.setItem('mapstudio:advanced', '1'));
  await open(page);
  await button(page, 'Page vide').click();
  await expect(page.locator('[data-lasso]')).toBeAttached();
  await button(page, 'Aide').click();
  await expect(help(page).getByRole('heading', { level: 3 })).toHaveText([
    ...['Annuler et rétablir', 'Exporter', 'Page', 'Plusieurs blocs', 'Réglages généraux'],
  ]);
});

test('a browser that refuses its storage: offered again at each load, without an error', async ({
  page,
  portal,
}) => {
  openWorkshop(portal);
  const errors: string[] = [];
  page.on('pageerror', ({ message }) => errors.push(message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('refused', 'SecurityError');
      },
    });
  });
  await open(page);
  await offer(page).click();
  await button(page, 'Quitter la visite').click();
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await expect(offer(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('its file does not come: the page says so, and works without it', async ({ page, portal }) => {
  openWorkshop(portal);
  await page.route('**/assets/Help-*.js', (route) => route.abort());
  await open(page);
  await button(page, 'Aide').click();
  await expect(page.getByRole('alert')).toContainText('L’aide n’a pas pu être chargée');
  await expect(button(page, 'Nouvelle infographie')).toBeEnabled();
});

/** Started from the help, which goes away first. */
async function startFromHelp(page: Page): Promise<void> {
  await button(page, 'Aide').click();
  await help(page).getByRole('button', { name: 'Découvrir en une minute' }).click();
  await expect(help(page)).toHaveCount(0);
}
async function openEditor(page: Page): Promise<void> {
  await page.goto('/new');
  await page
    .getByRole('link', { name: /Atelier vélo/ })
    .first()
    .click();
  await button(page, 'Suivant').click();
  await page.getByRole('link', { name: 'Suivant', exact: true }).click();
  await expect(page.getByText('4 points de départ sont prêts.')).toBeVisible({ timeout: 15_000 });
  await page
    .getByRole('button', { name: /^Choisir «/ })
    .first()
    .click();
  await expect(button(page, 'Exporter…')).toBeVisible();
}

test('each setting can be reached beside the step', async ({ page, portal }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  openWorkshop(portal);
  await open(page);
  await openEditor(page);
  await startFromHelp(page);
  const settings = page.getByRole('complementary', { name: 'Réglages' });
  for (const [step, block] of [
    [3, 'Bloc graphique'],
    [3, 'Bloc chiffre clé'],
    [4, 'Bloc chiffre clé'],
    [5, 'Bloc chiffre clé'],
  ] as const) {
    while (!(await bubble(page).getAttribute('aria-label'))?.includes(`étape ${step}`))
      await bubble(page).getByRole('button', { name: 'Suivant' }).click();
    await page.getByRole('button', { name: block }).first().click();
    await expect(settings.getByRole('button', { name: 'Rétablir le texte automatique' })).toBeVisible();
    await expect(bubble(page)).toBeVisible();
    // Under it once it has the focus, for the keyboard, or wherever the panel is scrolled.
    const hidden = await settings.evaluate((side) => {
      const over = document.querySelector('[data-tour-bubble]:popover-open');
      return [...side.querySelectorAll<HTMLElement>('button, input, select, textarea, summary')]
        .filter((control) => control.checkVisibility())
        .filter((control) => {
          control.focus();
          const { x, y, width, height } = control.getBoundingClientRect();
          return over?.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })
        .map((control) => control.closest('label')?.textContent || control.textContent || control.id);
    });
    expect(hidden, `step ${step}, ${block}`).toEqual([]);
    if (step === 3) await shoot(page, `settings-${block.replaceAll(' ', '-')}`);
  }
});

test('asked where nothing can be shown, it does not take the focus of a later screen', async ({
  page,
  portal,
}) => {
  openWorkshop(portal);
  await open(page);
  await page.goto('/new');
  await expect(page.getByRole('link', { name: /Atelier vélo/ }).first()).toBeVisible();
  await startFromHelp(page);
  await expect(waiting(page)).toContainText('créez-en une');
  await page
    .getByRole('link', { name: /Atelier vélo/ })
    .first()
    .click();
  await button(page, 'Suivant').click();
  await page.getByRole('link', { name: 'Suivant', exact: true }).click();
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 2 sur 5');
  await expect(page.locator('h1:not([inert] h1)')).toBeFocused();
});

test('of someone else, it says what leads on: the copy', async ({ page, portal, service }) => {
  openWorkshop(portal);
  await open(page);
  await button(page, 'Page vide').click();
  await expect(button(page, 'Exporter…')).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
  Object.assign(service.find(id), { owner: 'amber', access: 'read', shared: true });
  await page.goto(`/e/${id}`);
  await expect(button(page, 'Dupliquer')).toBeVisible();
  await startFromHelp(page);
  await expect(waiting(page)).toContainText('« Dupliquer »');
  await expect(waiting(page)).not.toContainText('ouvrez-en une');
  await expect(page.getByRole('status').filter({ hasText: '« Dupliquer »' })).toHaveCount(1);
  await expectAccessible(page);
  await shoot(page, 'waiting-reader');
  await button(page, 'Dupliquer').click();
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
  await expect(bubble(page).getByRole('button', { name: 'Suivant' })).not.toBeFocused();
});

test('Escape is for what is open, and never for a tour that is hidden', async ({ page, portal }) => {
  openWorkshop(portal);
  await open(page);
  await openEditor(page);
  await startFromHelp(page);
  await expect(bubble(page)).toBeVisible();
  await page.getByRole('button', { name: 'Bloc graphique' }).first().click();
  const list = page.getByRole('complementary', { name: 'Réglages' }).getByRole('combobox').first();
  await list.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => list.evaluate((element) => element.matches(':open'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => list.evaluate((element) => element.matches(':open'))).toBe(false);
  await expect(bubble(page)).toBeVisible();

  await button(page, 'Exporter…').click();
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await expect(dialog).toBeVisible();
  await expect(bubble(page)).toHaveCount(0);
  await button(page, 'Aide').focus();
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
});

test('a text that is chosen has its own help', async ({ page, portal }) => {
  openWorkshop(portal);
  await open(page);
  await openEditor(page);
  await page.getByRole('button', { name: 'Bloc Titre' }).first().click();
  await button(page, 'Aide').click();
  await expect(help(page).getByRole('heading', { level: 3 })).toContainText(['Texte']);
});

test('with several pages, the step on a block and the help go with the page shown', async ({
  page,
  portal,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  openWorkshop(portal);
  await open(page);
  await openEditor(page);
  await page
    .getByRole('toolbar', { name: 'Insérer' })
    .getByRole('button', { name: 'Ajouter une page' })
    .click();
  const pages = page.getByRole('region', { name: 'Pages', exact: true });
  await expect(pages.getByRole('option')).toHaveCount(2);
  await startFromHelp(page);
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
  await expectWhole(page);
  await shoot(page, 'pages-block');
  // Nothing of the bar of the pages is under the bubble.
  const hidden = await pages.evaluate((bar) =>
    [...bar.querySelectorAll<HTMLElement>('button, [role=option]')]
      .filter((control) => {
        const { x, y, width, height } = control.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('[data-tour-bubble]');
      })
      .map((control) => control.textContent),
  );
  expect(hidden).toEqual([]);
  // A block of the other page can be chosen, without leaving the step.
  await pages.getByRole('option').first().click();
  await page.getByRole('button', { name: 'Bloc graphique' }).first().click();
  await expect(bubble(page)).toHaveAccessibleName('Visite guidée, étape 3 sur 5');
  await button(page, 'Aide').click();
  const topics = help(page).getByRole('heading', { level: 3 });
  await expect(topics).toHaveText(['Annuler et rétablir', 'Exporter', 'Page', 'Graphique']);
  await expectAccessible(page);
});
