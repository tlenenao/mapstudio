import { contrastRatio } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
// A change of the title that does not come from its field.
const setTitle = (page: Page, title: string) =>
  page.evaluate(
    (value) => (window as unknown as { setTitle: (value: string) => void }).setTitle(value),
    title,
  );
const calls = (page: Page) => page.getByTestId('calls');

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/pages/ui.html');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test.describe('every component', () => {
  test('is accessible, closed and open', async ({ page }) => {
    await expect(page.getByRole('button')).toHaveCount(11);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Période' }).click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await button(page, 'Ouvrir').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page);
  });
  test('is reached with the Tab key, in order', async ({ page }) => {
    const reached: string[] = [];
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      reached.push(
        await page.evaluate(() => {
          const element = document.activeElement as HTMLInputElement;
          return element.value || element.textContent;
        }),
      );
    }
    expect(reached).toEqual([
      ...['Enregistrer', 'Dupliquer', 'Supprimer', '−'],
      ...['Rapport annuel', '', 'Année', 'Gras', 'Ouvrir', 'Réessayer'],
    ]);
  });
  test('offers targets of 24 px or more', async ({ page }) => {
    const targets = [...(await page.getByRole('button').all()), ...(await page.getByRole('textbox').all())];
    expect(targets.length).toBe(13);
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(24);
      expect(box?.height).toBeGreaterThanOrEqual(24);
    }
  });
  test('shows the focus with an outline of 2 px', async ({ page }) => {
    for (const target of [
      button(page, 'Enregistrer'),
      page.getByRole('textbox', { name: 'Titre' }),
      page.getByRole('button', { name: 'Période' }),
    ]) {
      await expect(target).toHaveCSS('outline-style', 'none');
      while (!(await target.evaluate((element) => element === document.activeElement))) {
        await page.keyboard.press('Tab');
      }
      await expect(target).toHaveCSS('outline-style', 'solid');
      await expect(target).toHaveCSS('outline-width', '2px');
    }
  });
  test('moves nothing when the person prefers reduced motion', async ({ page }) => {
    const duration = () =>
      button(page, 'Enregistrer').evaluate((e) => getComputedStyle(e).transitionDuration);
    expect(await duration()).not.toBe('0s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await duration()).toBe('0s');
  });
});

test.describe('Button', () => {
  for (const key of ['Enter', 'Space']) {
    test(`acts once with ${key}`, async ({ page }) => {
      await button(page, 'Enregistrer').press(key);
      await expect(calls(page)).toHaveText('save');
    });
  }
  test('does nothing when disabled', async ({ page }) => {
    await expect(button(page, 'Indisponible')).toBeDisabled();
    await button(page, 'Indisponible').click({ force: true });
    await button(page, 'Réduire').click();
    await expect(calls(page)).toHaveText('reduce');
  });
});

test.describe('TextField', () => {
  test('describes and announces its error', async ({ page }) => {
    const field = page.getByRole('textbox', { name: 'Titre' });
    await expect(field).toHaveAccessibleDescription('Affiché en haut de la page.');
    // The live region must exist before the error, or nothing is announced.
    const live = page.locator('[aria-live=polite]').first();
    await expect(live).toHaveText('');
    await field.fill('');
    await expect(field).toHaveAccessibleDescription(/Le titre est obligatoire\./);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(live).toHaveText('Le titre est obligatoire.');
    await expectAccessible(page);
  });
  test('commits what was typed, with Enter or when it loses the focus', async ({ page }) => {
    const field = page.getByRole('textbox', { name: 'Titre' });
    await field.fill('Bilan');
    await expect(calls(page)).toHaveText('');
    await field.press('Enter');
    await expect(calls(page)).toHaveText('commit');
    // Already committed, then never changed.
    await field.press('Tab');
    await expect(field).not.toBeFocused();
    await field.press('Enter');
    await field.press('Tab');
    await expect(field).not.toBeFocused();
    await expect(calls(page)).toHaveText('commit');
    await field.fill('Synthèse');
    await field.press('Tab');
    await expect(calls(page)).toHaveText('commit commit');
  });
  test('commits a value typed again after an undo', async ({ page }) => {
    const field = page.getByRole('textbox', { name: 'Titre' });
    await field.fill('Bilan');
    await field.press('Enter');
    await setTitle(page, 'Rapport annuel');
    await expect(field).toHaveValue('Rapport annuel');
    await field.fill('Bilan');
    await field.press('Enter');
    await expect(calls(page)).toHaveText('commit commit');
  });
  test('commits the same value twice when the parent empties the field', async ({ page }) => {
    const field = page.getByRole('textbox', { name: 'Étiquette' });
    for (const expected of ['add-Amber', 'add-Amber add-Amber']) {
      await field.fill('Amber');
      await field.press('Enter');
      await expect(field).toHaveValue('');
      await expect(calls(page)).toHaveText(expected);
    }
    await field.press('Tab');
    await expect(field).not.toBeFocused();
    await expect(calls(page)).toHaveText('add-Amber add-Amber');
  });
  test('commits nothing when only the parent changed the value', async ({ page }) => {
    const field = page.getByRole('textbox', { name: 'Titre' });
    await field.focus();
    await setTitle(page, 'Bilan');
    await expect(field).toHaveValue('Bilan');
    await field.press('Enter');
    await field.press('Tab');
    await expect(field).not.toBeFocused();
    await expect(calls(page)).toHaveText('');
  });
});

test.describe('Select', () => {
  test('follows the arrows, the first letter and Escape', async ({ page }) => {
    const select = page.getByRole('button', { name: 'Période' });
    const focused = page.locator('[role=option]:focus');
    await select.press('ArrowDown');
    await expect(focused).toHaveText('Année');
    await page.keyboard.press('ArrowDown');
    await expect(focused).toHaveText('Trimestre');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(select).toHaveText('Trimestre');
    await expect(select).toBeFocused();

    await page.keyboard.press('Enter');
    await page.keyboard.press('m');
    await expect(focused).toHaveText('Mois');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(select).toHaveText('Trimestre');
    await expect(select).toBeFocused();
  });
});

test.describe('the messages of React Aria', () => {
  test('are in French, and the build holds no German ones', async ({ page }) => {
    await page.getByRole('button', { name: 'Période' }).click();
    await expect(button(page, 'Rejeter').first()).toBeAttached();
    const scripts = await page.evaluate(async () => {
      const files = document.querySelectorAll<HTMLElement>('script[src], link[rel=modulepreload]');
      const urls = [...files].map((file) => file.getAttribute('src') ?? file.getAttribute('href') ?? '');
      return (await Promise.all(urls.map(async (url) => (await fetch(url)).text()))).join();
    });
    expect(scripts).toContain('Rejeter');
    expect(scripts).not.toContain('Schließen');
  });
  // React Aria follows the browser, not the page, and stops with an error when it finds no message.
  test.describe('in a browser of another language', () => {
    test.use({ locale: 'de-DE' });
    test('do not prevent a list from opening', async ({ page }) => {
      await page.getByRole('button', { name: 'Période' }).click();
      await expect(page.getByRole('listbox')).toBeVisible();
    });
  });
});

test.describe('Dialog', () => {
  test('keeps the focus, closes with Escape and gives the focus back', async ({ page }) => {
    await button(page, 'Ouvrir').press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Supprimer la page ?' });
    await expect(dialog).toBeVisible();
    for (const name of ['Garder', 'Confirmer', 'Garder']) {
      await page.keyboard.press('Tab');
      await expect(button(page, name)).toBeFocused();
    }
    await page.keyboard.press('Shift+Tab');
    await expect(button(page, 'Confirmer')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button(page, 'Ouvrir')).toBeFocused();
  });
});

test.describe('Toolbar', () => {
  test('is a single tab stop, with arrows between its buttons', async ({ page }) => {
    await expect(page.getByRole('toolbar', { name: 'Mise en forme' })).toBeVisible();
    await button(page, 'Gras').focus();
    await page.keyboard.press('ArrowRight');
    await expect(button(page, 'Italique')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button(page, 'Ouvrir')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(button(page, 'Italique')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(button(page, 'Gras')).toBeFocused();
  });
});

test.describe('Tooltip', () => {
  test('shows its text and shortcut on focus, and describes the button', async ({ page }) => {
    await button(page, 'Italique').focus();
    await page.keyboard.press('ArrowRight');
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toHaveText('Annuler la dernière action Ctrl+Z');
    await expect(button(page, 'Annuler')).toHaveAccessibleDescription('Annuler la dernière action Ctrl+Z');
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
  });
});

test.describe('Banner', () => {
  test('is a status, or an alert for an error', async ({ page }) => {
    await expect(page.getByRole('status')).toHaveText([
      'Une nouvelle version est disponible.',
      /Le portail ne répond pas\./,
    ]);
    await expect(page.getByRole('alert')).toHaveText('L’enregistrement a échoué.');
    await button(page, 'Réessayer').press('Enter');
    await expect(calls(page)).toHaveText('retry');
  });
});

test.describe('the colours', () => {
  // Every token is in one of the lists below: a new colour cannot escape the check.
  const text = {
    text: ['background', 'surface', 'hover', 'selected'],
    muted: ['background', 'surface'],
    danger: ['background', 'surface'],
    'on-primary': ['primary', 'primary-hover'],
    'on-danger': ['danger', 'danger-hover'],
    'on-info': ['info'],
    'on-warning': ['warning'],
    'on-error': ['error'],
    'on-inverse': ['inverse'],
  };
  // Outlines and borders that show a control or the focus.
  const behind = ['background', 'surface', 'hover', 'info', 'warning', 'error'];
  const graphic = { focus: behind, control: behind };
  const decorative = ['line', 'scrim'];

  test('reach 4.5:1 for text and 3:1 for controls', async ({ page }) => {
    const colors = await page.evaluate(() => {
      const names = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .filter((rule) => rule instanceof CSSStyleRule && rule.selectorText === ':root')
        .flatMap((rule) => [...(rule as CSSStyleRule).style])
        .filter((name) => name.startsWith('--ms-color-'));
      const pen = document.createElement('canvas').getContext('2d');
      if (!pen) throw new Error('No canvas');
      return Object.fromEntries(
        names.map((name) => {
          // The canvas writes any opaque colour as #rrggbb.
          pen.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name);
          return [name.slice('--ms-color-'.length), String(pen.fillStyle)];
        }),
      );
    });
    const listed = [text, graphic].flatMap((pairs) => Object.entries(pairs).flat(2));
    expect(Object.keys(colors).sort()).toEqual([...new Set([...listed, ...decorative])].sort());
    for (const [pairs, minimum] of [[text, 4.5] as const, [graphic, 3] as const]) {
      for (const [front, backs] of Object.entries(pairs)) {
        for (const back of backs) {
          expect(
            contrastRatio(colors[front] ?? '', colors[back] ?? ''),
            `${front} on ${back}`,
          ).toBeGreaterThanOrEqual(minimum);
        }
      }
    }
  });
});
