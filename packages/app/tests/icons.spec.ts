import { expect, test } from './fixtures.ts';
import type { Kit } from './pages/icons.ts';

declare const kit: Kit;

test('the pictograms come with their own file, which carries the notices', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.js')) scripts.push(request.url());
  });
  await page.goto('/tests/pages/icons.html');
  const before = scripts.length;
  expect(await page.evaluate(() => kit.loadIcon('house'))).toMatchObject({ name: 'Maison' });
  const [drawings = '', ...others] = scripts.slice(before);
  expect(others).toEqual([]);
  const source = await (await page.request.get(drawings)).text();
  for (const text of ['ISC License', 'Lucide Icons and Contributors', 'The MIT License (MIT)', 'Cole Bemis'])
    expect(source).toContain(text);
});
test('every pictogram stays in its square', async ({ page }) => {
  await page.goto('/tests/pages/icons.html');
  expect(await page.evaluate(() => kit.outside())).toEqual([]);
});
