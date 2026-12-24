import { test } from './fixtures.ts';

test('shots', async ({ page }) => {
  await page.goto('/tests/pages/export.html');
  await page.getByRole('button', { name: 'Exporter…' }).press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.screenshot({ path: 'shots/open.png' });
  const set = (changes: object) =>
    page.evaluate((c) => (window as unknown as { kit: { set(c: object): void } }).kit.set(c), changes);
  await set({
    isSaved: false,
    problems: [
      { block: 'repairs', kind: 'missing-source', detail: 'Atelier' },
      { block: 'repairs', kind: 'chart', detail: 'all-masked' },
      { block: 'visits', kind: 'no-data', detail: '' },
    ],
  });
  await page.screenshot({ path: 'shots/problems.png' });
  await set({ isSaved: true, problems: [] });
  await page.route('**/exports', () => {});
  await dialog.getByRole('button', { name: 'Exporter' }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'shots/running.png' });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await dialog.getByRole('button', { name: 'Annuler l’export' }).click();
  await page.route('**/exports', (route) => route.fulfill({ status: 429, json: { error: 'export-quota' } }));
  await dialog.getByRole('button', { name: 'Exporter' }).click();
  await dialog.getByRole('alert').waitFor();
  await page.screenshot({ path: 'shots/failure.png' });
});
