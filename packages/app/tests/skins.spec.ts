import {
  type Block,
  type Definition,
  neutralOptions,
  neutralRequest,
  newDefinition,
  type PageTheme,
  SKINS,
  type SlotId,
  themeOf,
} from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { REPAIRS } from '../../data/src/testing/indicators.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { type Portal, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const GONE = 'L’habillage de cette infographie n’est plus disponible. Voici l’habillage Éditorial.';
const placed = (id: string, slot: SlotId, order: number) =>
  ({
    id,
    mode: 'auto',
    alt: null,
    group: null,
    placement: { mode: 'grid', slot, order, span: null },
  }) as const;
const chart = (id: string, indicator: string, order: number): Block => ({
  ...placed(id, 'main', order),
  ...{ type: 'chart', kind: 'bar', title: null, options: neutralOptions() },
  data: {
    from: 'catalogue',
    request: {
      ...neutralRequest(),
      ...{ indicator, compare: 'none' },
      groupBy: { kind: 'dimension', dimension: 'zone', limit: 7 },
      period: { kind: 'year', year: 2024 },
    },
  },
});
const seeded = (theme: string): Definition => {
  const definition = newDefinition('page-1');
  return {
    ...definition,
    parameters: { ...definition.parameters, theme },
    pages: [
      {
        id: 'page-1',
        grid: null,
        blocks: [
          {
            ...placed('title', 'banner', 0),
            ...{ mode: 'locked', type: 'text', role: 'title' },
            text: [{ kind: 'body', align: 'left', runs: [{ text: 'Les ateliers, repris à la main' }] }],
          },
          chart('first', 'repairs@1', 0),
          chart('other', 'returns@1', 1),
          chart('last', 'repairs@1', 2),
        ],
      },
    ],
  };
};
const skins = (page: Page) => page.getByRole('radiogroup', { name: 'Habillage' });
const skin = (page: Page, name: string) => skins(page).getByRole('radio', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
/** Sends now. */
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
const title = (page: Page) => page.locator('[data-block="title"] [data-line]').first();
const themeNamed = (id: string) => themeOf(`${id}@1`, SKINS) as PageTheme;

/** Of the series that a block draws with, without its panel, which has the colour of the page. */
const colorsIn = (page: Page, block: string, { series }: PageTheme) =>
  page
    .locator(`[data-block="${block}"] svg > g [fill]`)
    .evaluateAll((all) => [...new Set(all.map((one) => one.getAttribute('fill') ?? ''))])
    .then((fills) => fills.filter((fill) => series.includes(fill)));
async function open(page: Page, portal: Portal) {
  portal.indicators = [REPAIRS, { ...REPAIRS, id: 'returns', name: 'Retours' }];
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-block="last"]').getByText('Indigo')).toBeVisible();
  await expect(skins(page)).toBeVisible();
}

test('a click changes the whole page at once, in one step, and asks nothing of the server', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, seeded('editorial@1'));
  await open(page, portal);
  await expect(skin(page, 'Éditorial')).toBeChecked();
  await expectAccessible(page);
  const words = await title(page).textContent();
  const asked = portal.queries.length;
  const family = () => title(page).evaluate((line) => getComputedStyle(line).fontFamily);
  expect(await family()).toContain('Source Serif 4');
  // Looking is not choosing.
  await skin(page, 'Sobre').hover();
  expect(await family()).toContain('Source Serif 4');
  // From the click to the frame that shows it. The best of three: another program may hold the machine.
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    times.push(
      await skin(page, 'Sobre').evaluate(
        (radio, surface) =>
          new Promise<number>((done) => {
            const start = performance.now();
            const look = () =>
              ['first', 'other', 'last'].every((id) =>
                document.querySelector(`[data-block="${id}"] svg [fill="${surface}"]`),
              )
                ? done(performance.now() - start)
                : requestAnimationFrame(look);
            (radio as HTMLInputElement).click();
            requestAnimationFrame(look);
          }),
        themeNamed('sober').colors.surface,
      ),
    );
    expect(await family()).toContain('Source Sans 3');
    await expect(skin(page, 'Sobre')).toBeChecked();
    // One step.
    await button(page, 'Annuler (Ctrl+Z)').click();
    await expect(page.getByRole('main').getByRole('status').nth(1)).toHaveText(/habillage : sobre/i);
    await expect(skin(page, 'Éditorial')).toBeChecked();
    await expect.poll(family).toContain('Source Serif 4');
  }
  expect(Math.min(...times)).toBeLessThan(100);
  expect(portal.queries).toHaveLength(asked);
  // Kept word for word, saved, and there after a reload.
  await skin(page, 'Institutionnel').click();
  await online(page);
  await expect.poll(() => service.find(ID).definition).toEqual(seeded('institutional@1'));
  await page.reload();
  await expect(skin(page, 'Institutionnel')).toBeChecked();
  expect(await title(page).textContent()).toBe(words);
});
test('the arrows choose as a click does', async ({ page, portal, service }) => {
  service.seed(ID, seeded('editorial@1'));
  await open(page, portal);
  await skin(page, 'Éditorial').focus();
  await page.keyboard.press('ArrowDown');
  await expect(skin(page, 'Institutionnel')).toBeFocused();
  await expect(skin(page, 'Institutionnel')).toBeChecked();
  await online(page);
  await expect.poll(() => service.find(ID).definition.parameters.theme).toBe('institutional@1');
  await expectAccessible(page);
});
test('the shortcuts work from the skin that was just chosen', async ({ page, portal, service }) => {
  service.seed(ID, seeded('editorial@1'));
  await open(page, portal);
  await skin(page, 'Sobre').click();
  await expect(skin(page, 'Sobre')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(skin(page, 'Éditorial')).toBeChecked();
  await page.keyboard.press('Control+y');
  await expect(skin(page, 'Sobre')).toBeChecked();
  await page.keyboard.press('Control+z');
  await skin(page, 'Éditorial').focus();
  await page.keyboard.press('ArrowDown');
  await expect(skin(page, 'Institutionnel')).toBeChecked();
  await page.keyboard.press('Control+z');
  await expect(skin(page, 'Éditorial')).toBeChecked();
  const width = () =>
    page.locator('[data-frame="first"]').evaluate((one) => one.getBoundingClientRect().width);
  await page.keyboard.press('Control+1');
  const before = await width();
  await page.keyboard.press('Control+-');
  await expect.poll(width).toBeLessThan(before);
});
test('a box to tick leaves the selected block alone, but not the history', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, seeded('editorial@1'));
  await open(page, portal);
  await skin(page, 'Sobre').click();
  await page.locator('[data-frame="other"]').focus();
  const order = () =>
    page.locator('[data-frame]').evaluateAll((all) => all.map((one) => one.getAttribute('data-frame')));
  const before = await order();
  // No setting of a block has one yet.
  await settings(page).evaluate((panel) => {
    const box = document.createElement('input');
    box.type = 'checkbox';
    panel.append(box);
    box.focus();
  });
  for (const key of ['ArrowUp', 'Control+ArrowRight', 'Delete', 'Escape']) await page.keyboard.press(key);
  await expect(page.locator('[data-frame="other"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await order()).toEqual(before);
  // The skin is the last thing that was done: nothing was written since.
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('main').getByRole('status').nth(1)).toHaveText(/habillage : sobre/i);
});
test('an indicator keeps one colour on the page, in each skin and in any order', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, seeded('editorial@1'));
  await open(page, portal);
  const shown = async (theme: PageTheme) =>
    Promise.all(['first', 'other', 'last'].map((id) => colorsIn(page, id, theme)));
  for (const { id, name } of SKINS) {
    const theme = themeNamed(id);
    const [one = '', two = ''] = theme.series;
    await skin(page, name).click();
    await expect.poll(() => shown(theme)).toEqual([[one], [two], [one]]);
  }
  // Moved before the first one, the other indicator comes first everywhere.
  const theme = themeNamed('sober');
  const [one = '', two = ''] = theme.series;
  await page.locator('[data-frame="other"]').focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => shown(theme)).toEqual([[two], [one], [two]]);
});
test('a skin that is gone leaves the page visible, says so, and is kept in the definition', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, seeded('gone@4'));
  await open(page, portal);
  await expect(settings(page).getByRole('status').first()).toContainText(GONE);
  await expect(title(page)).toBeVisible();
  await expect(skins(page).getByRole('radio', { checked: true })).toHaveCount(0);
  expect(service.find(ID).definition).toEqual(seeded('gone@4'));
  await skin(page, 'Sobre').click();
  await expect(settings(page)).not.toContainText(GONE);
});
test('a page made before the skins says that it keeps its own', async ({ page, portal, service }) => {
  service.seed(ID, seeded('default@1'));
  await open(page, portal);
  await expect(settings(page)).toContainText('garde son habillage d’origine');
  await expect(skins(page).getByRole('radio', { checked: true })).toHaveCount(0);
});
test('a new page takes the first skin', async ({ page, service }) => {
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'Page vide' }).click();
  await expect(page).toHaveURL(/\/e\/[0-9a-f-]{36}$/);
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  expect(service.find(id).definition.parameters.theme).toBe('editorial@1');
});
