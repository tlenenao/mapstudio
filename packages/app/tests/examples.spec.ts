import { EXAMPLES } from '../src/examples/index.ts';
import { expect, expectAccessible, test } from './fixtures.ts';
import type { Found } from './pages/examples.tsx';

for (const { id, name } of EXAMPLES) {
  test(`${name}: drawn by the code of the pages, without any remark`, async ({ page }) => {
    await page.goto(`/tests/pages/examples.html?id=${id}`);
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
    const found = await page.evaluate(() => (window as unknown as { found: Found }).found);
    expect(found.document.pages).toHaveLength(id === 'guide' ? 4 : 1);
    // A text is there twice: what is drawn, and what is copied.
    if (id !== 'guide')
      await expect(page.locator('[data-block="sources"]')).toContainText(
        'Source : Données imaginaires (donnée saisie, 5 janvier 2026).',
      );
    expect(found.problems).toEqual([]);
    expect(found.exports).toEqual([]);
    expect(found.findings).toEqual([]);
    expect(found.drawn.filter((one) => /Cadre trop petit|indisponible|…/.test(one))).toEqual([]);
    await expectAccessible(page);
  });
}
