import type { Page } from '@playwright/test';
import { EXAMPLES } from '../src/examples/index.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { signIn } from './portal.ts';

const see = (page: Page) => page.getByRole('button', { name: 'Voir un exemple', exact: true });
const example = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const [first, second] = EXAMPLES.map(({ name }) => name) as [string, string, string];
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await signIn(page);
  await expect(page.getByText(/^Aucune infographie.*« Voir un exemple »/)).toBeVisible();
}

test('from an empty library, with the keyboard: a copy of the person opens', async ({
  page,
  service,
}, info) => {
  await open(page);
  await expect(see(page)).toHaveAttribute('aria-expanded', 'false');
  await see(page).focus();
  await page.keyboard.press('Enter');
  await expect(see(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('list', { name: 'Exemples' }).getByRole('button')).toHaveText(
    EXAMPLES.map(({ name }) => name),
  );
  await expectAccessible(page);
  await info.attach('examples', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Tab');
  await expect(example(page, first)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Éditeur' })).toBeVisible();
  await expect(page.locator('[data-block]').first()).toBeVisible();
  await info.attach('opened', { body: await page.screenshot(), contentType: 'image/png' });
  // The library is no longer empty, and the examples are still there.
  await page.goto('/');
  await expect(page.getByRole('link', { name: first })).toBeVisible();
  await see(page).click();
  await example(page, second).dblclick();
  await expect(page.getByRole('heading', { name: 'Éditeur' })).toBeVisible();
  expect(service.names().filter((name) => name === 'POST /')).toHaveLength(2);
});

test('one that does not load, or is not created: told, and nothing is made', async ({ page, service }) => {
  await open(page);
  const CONTENTS = /\/assets\/repairs-.*\.js$/;
  await page.route(CONTENTS, (route) => route.abort());
  await see(page).click();
  await example(page, first).click();
  await expect(page.getByRole('alert')).toContainText('L’exemple n’a pas pu être chargé.');
  await expectAccessible(page);
  expect(service.names()).not.toContain('POST /');
  await page.reload();
  await page.unroute(CONTENTS);
  service.fate = ({ name }) => (name === 'POST /' ? 429 : 'served');
  await see(page).click();
  await example(page, first).click();
  await expect(page.getByRole('alert')).toContainText('L’infographie n’a pas été créée');
});
