import { REPAIRS, repairsIn } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test as guarded } from './fixtures.ts';
import { type Portal, signIn, simulatePortal } from './portal.ts';

const test = guarded.extend<{ portal: Portal }>({
  portal: async ({ context, problems }, use) => {
    // After the guard: its routes come first.
    expect(problems).toEqual([]);
    await use(await simulatePortal(context));
  },
});
// 60 in 2023, then 100 in 2024.
const ROWS = [
  ...repairsIn([
    ['Z01', 40],
    ['Z02', 60],
  ]),
  ...repairsIn([
    ['Z01', 40],
    ['Z02', 20],
  ]).map((row) => ({ ...row, repaired_on: (row.repaired_on as number) - 365 * 86_400_000 })),
].map((row, i) => ({ ...row, OBJECTID: i + 1 }));

const WORKSHOP = { id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null };
const HOLDER = '/tests/pages/preview.html';
const LAYER = REPAIRS.source.layerUrl;
const preview = (page: Page) => page.getByRole('region', { name: 'Aperçu de la proposition' });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const settled = (page: Page) => expect(preview(page)).toHaveAttribute('aria-busy', 'false');
const marks = (page: Page) => preview(page).locator('[data-mark]');

test.beforeEach(({ portal }) => {
  portal.tables[LAYER] = ROWS;
});
async function open(page: Page, address = HOLDER, before = 'kpi ready | chart ready') {
  await page.goto(address);
  await signIn(page);
  // The address of the test page belongs to another document.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page introuvable');
  await page.goto(address);
  await expect(page.getByTestId('before')).toHaveText(before);
}

test('three actions, one of them refused: the two others are shown on the page', async ({ page }, info) => {
  await open(page);
  await press(page, 'Trois actions');
  await settled(page);
  await expect(marks(page)).toHaveText(['Modifié', 'Modifié', 'Ajouté']);
  await expect(preview(page).getByRole('status')).toHaveText('Aperçu prêt.');
  await expect(page.getByRole('listitem').nth(1)).toHaveText('gone');
  await expect(page.getByTestId('changes')).toHaveText('kpi 100 → 60 | chart 100 → 60');
  await expect(preview(page).locator('[inert]')).toHaveCount(1);
  // The whole page, as large as its place allows.
  const { height } = (await preview(page).locator('[inert]').boundingBox()) ?? { height: 0 };
  expect(height).toBeGreaterThan(500);
  expect(height).toBeLessThan(640);
  await expectAccessible(page);
  await info.attach('preview', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  await press(page, 'Annuler');
  await expect(preview(page)).toHaveCount(0);
});

test('of two pages, the one shown is drawn, and every change is counted', async ({ page }) => {
  await open(page, `${HOLDER}?page=1`, 'first ready | kpi ready | chart ready');
  await press(page, 'Trois actions');
  await settled(page);
  await expect(marks(page)).toHaveText(['Modifié', 'Modifié', 'Ajouté']);
  await expect(preview(page).locator('[data-block="first"]')).toHaveCount(0);
  await expect(page.getByTestId('changes')).toHaveText('first 100 → 60 | kpi 100 → 60 | chart 100 → 60');
  await expectAccessible(page);
});

test('another form asks nothing of the layer', async ({ page, portal }) => {
  await open(page);
  const { length } = portal.queries;
  await press(page, 'Forme');
  await settled(page);
  await expect(marks(page)).toHaveText(['Modifié']);
  expect(portal.queries).toHaveLength(length);
});

test('a new page without one of its blocks: left in, the block comes back', async ({ page, portal }) => {
  portal.settings = () => ({ subjects: [WORKSHOP] });
  await open(page);
  await press(page, 'Page sans un bloc');
  await settled(page);
  const last = page.getByRole('listitem').last();
  await expect(last).toHaveText(/^Supprimer/);
  const count = await marks(page).count();
  await press(page, 'Sans la dernière');
  await expect(last).toHaveText('off');
  await settled(page);
  await expect(marks(page)).toHaveCount(count + 1);
});

test('in a low place, the page can be made larger, and scrolls', async ({ page }) => {
  await open(page);
  await press(page, 'Forme');
  await settled(page);
  await preview(page).evaluate((node) =>
    (node.parentElement as HTMLElement).style.setProperty('height', '300px'),
  );
  await page.getByRole('button', { name: 'Agrandir l’aperçu' }).click();
  const room = preview(page).locator('[data-large]');
  const sizes = () =>
    room.evaluate((node) => ({
      width: node.querySelector('[inert]')?.getBoundingClientRect().width ?? 0,
      scrolls: node.scrollHeight > node.clientHeight,
    }));
  await expect.poll(async () => (await sizes()).width).toBeGreaterThan(600);
  expect((await sizes()).scrolls).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(room).toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => room.evaluate((node) => node.scrollTop)).toBeGreaterThan(100);
  await expectAccessible(page);
});

test('a small count tells nothing: neither the values, nor their difference', async ({ page, portal }) => {
  // Its groups are only shown from a list that is known before.
  const values = ['Z01', 'Z02'].map((code) => ({ code, label: code }));
  const dimensions = REPAIRS.dimensions.map((one) =>
    one.id === 'zone' ? { ...one, zoning: null, values } : one,
  );
  const few = { ...REPAIRS, dimensions, disclosureThreshold: 70 };
  portal.indicators = [few];
  await open(page);
  await press(page, 'Période');
  await settled(page);
  await expect(page.getByTestId('changes')).toHaveText('kpi protégé | chart protégé');
  await expect(preview(page)).toContainText('Donnée protégée');
});

test('a layer that is refused says so in the block', async ({ page, portal }) => {
  await open(page);
  portal.tables[LAYER] = null;
  await press(page, 'Période');
  await settled(page);
  await expect(preview(page)).toContainText('ne répond pas');
  // The page itself is not read: the status says what lacks.
  await expect(preview(page).getByRole('status')).toHaveText(
    /^Aperçu prêt\. Données manquantes : .*Réparations.*, .*Réparations/,
  );
  await expect(page.getByTestId('changes')).toBeEmpty();
});

test('cancelled, the requests on their way stop', async ({ page, portal }) => {
  await open(page);
  portal.before = ({ pathname }) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
  const stopped = page.waitForEvent('requestfailed', (request) => /\/query$/.test(request.url()));
  const asked = page.waitForRequest(/\/query$/);
  await press(page, 'Période');
  await asked;
  await expect(preview(page)).toHaveAttribute('aria-busy', 'true');
  await press(page, 'Annuler');
  expect((await stopped).url()).toMatch(/\/query$/);
});

test('a whole page is there in ten seconds, on a slow machine and a slow network', async ({
  page,
  portal,
}) => {
  portal.settings = () => ({ subjects: [WORKSHOP] });
  await open(page);
  portal.before = () => new Promise((resolve) => setTimeout(resolve, 300));
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    const tasks: number[] = [];
    Object.assign(window, { tasks });
    new PerformanceObserver((list) => {
      for (const { duration } of list.getEntries()) tasks.push(duration);
    }).observe({ type: 'longtask' });
  });
  const start = Date.now();
  await press(page, 'Page');
  await expect(preview(page)).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 });
  const time = Date.now() - start;
  const longest = await page.evaluate(() => Math.max(0, ...(window as unknown as { tasks: number[] }).tasks));
  test.info().annotations.push({ type: 'timing', description: JSON.stringify({ time, longest }) });
  expect(await marks(page).count()).toBeGreaterThan(2);
});
