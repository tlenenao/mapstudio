import { expect, expectAccessible, test } from './fixtures.ts';
import { signIn, simulatePortal } from './portal.ts';

const PARTS = [
  ['accessibilite', 'Accessibilité'],
  ['donnees', 'Données personnelles'],
  ['licences', 'Licences'],
] as const;

test('opens without a session, and asks nothing of the Portal nor of the service', async ({
  page,
  context,
}) => {
  const { oauth, addresses } = await simulatePortal(context);
  await page.goto('/a-propos');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('À propos de MapStudio');
  for (const [, title] of PARTS) await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(oauth.accessTokens.size).toBe(0);
  expect(addresses.filter((address) => /portal\.example|\/api\//.test(address))).toEqual([]);
});

test('says that no audit was made, and claims no conformity', async ({ page }) => {
  await page.goto('/a-propos');
  const part = page.getByRole('region', { name: 'Accessibilité' });
  await expect(part).toContainText('L’audit de conformité n’a pas encore été fait.');
  await expect(part).toContainText('ne déclare aucune conformité');
  // Neither a rate nor a state: only a person may give them.
  await expect(page.getByRole('main')).not.toContainText(
    /\d\s*%|(totalement|partiellement|non|est|sont) conformes?/i,
  );
});

test('says in each part what a person still has to write', async ({ page }) => {
  await page.goto('/a-propos');
  for (const [, name] of PARTS)
    await expect(page.getByRole('region', { name })).toContainText(
      'À compléter ou à relire par une personne',
    );
});

test('says whom to ask, when no contact is configured', async ({ page }) => {
  await page.goto('/a-propos');
  await expect(page.getByText('Contact : voir la personne qui administre le service')).toBeVisible();
});

test('the address of a part leads to it, and the keyboard goes from one to the other', async ({ page }) => {
  // The last one is below the fold.
  await page.setViewportSize({ width: 800, height: 400 });
  for (const [id, title] of PARTS) {
    await page.goto('about:blank');
    await page.goto(`/a-propos#${id}`);
    await expect(page.getByRole('heading', { name: title })).toBeFocused();
    await expect(page.getByRole('heading', { name: title })).toBeInViewport();
  }
  await page.goto('/a-propos');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  for (const name of ['Revenir à la bibliothèque', ...PARTS.map(([, title]) => title)]) {
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name })).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Licences' })).toBeInViewport();
});

test('is accessible, also at 200 % on a small screen', async ({ page }) => {
  await page.goto('/a-propos');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('À propos de MapStudio');
  await expectAccessible(page);
  // 1280 pixels seen at 400 %, which is stricter.
  await page.setViewportSize({ width: 320, height: 512 });
  await expectAccessible(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the library leads to it, and back', async ({ page, context }) => {
  await simulatePortal(context);
  await page.goto('/');
  await signIn(page);
  await page.getByRole('link', { name: 'À propos' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('À propos de MapStudio');
  await page.getByRole('link', { name: 'Revenir à la bibliothèque' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
});
