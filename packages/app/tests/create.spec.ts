import type { AppSettings } from '@mapstudio/core';
import { LOCATED, PARTS } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, type Portal, signIn } from './portal.ts';
import { listen, slowDown } from './scenarios/measure.ts';
import { openWorkshop, WORKSHOP } from './workshop.ts';

const LAYER = LOCATED.source.layerUrl;
// The pages have their own, which nobody can reach.
const heading = (page: Page) => page.locator('h1:not([inert] h1)');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const link = (page: Page, name: string | RegExp) => page.getByRole('link', { name });
const drawn = (page: Page) => page.locator('main li [inert]');
const variants = (page: Page) =>
  page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ has: button(page, /^Choisir/) });
const ready = (page: Page) =>
  expect(page.getByRole('status')).toHaveText('3 points de départ sont prêts.', { timeout: 15_000 });
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function open(page: Page, address = '/new'): Promise<void> {
  await page.goto(address);
  await signIn(page);
  await expect(heading(page)).toBeVisible();
}
/** The first three clicks, from the list of the subjects. */
async function toVariants(page: Page): Promise<void> {
  await link(page, /Atelier vélo/).click();
  await button(page, 'Suivant').click();
  await link(page, 'Suivant').click();
}
const AT_VARIANTS = `/new?subject=${WORKSHOP}&period=month&format=a4-portrait`;

test('four clicks lead from a subject to an infographic open in the editor', async ({
  page,
  portal,
  service,
}) => {
  openWorkshop(portal);
  await open(page, '/');
  await button(page, 'Nouvelle infographie').click();
  await expect(heading(page)).toHaveText('Ce que vous voulez montrer');
  // A subject that shows nothing is not offered.
  await expect(link(page, /Sans indicateur/)).toHaveCount(0);
  await expectAccessible(page);
  await link(page, /Atelier vélo/).click();
  await expect(heading(page)).toHaveText('Où et quand');
  await expect(heading(page)).toBeFocused();
  await expectAccessible(page);
  await button(page, 'Suivant').click();
  await expect(heading(page)).toHaveText('Sur quel support');
  await expectAccessible(page);
  await link(page, 'Suivant').click();
  await expect(heading(page)).toHaveText('Choisissez un point de départ');
  await ready(page);
  await expect(drawn(page)).toHaveCount(3);
  await expectAccessible(page);

  const second = variants(page).nth(1);
  await expect(second.locator('h2:not([inert] h2)')).toHaveText('Comparaison');
  await expect(second.locator('[inert]')).toContainText('+11,1');
  const asked = portal.queries.length;
  await second.getByRole('button').click();
  await expect(page).toHaveURL(/\/e\/[^/]+$/);
  await expect(button(page, 'Exporter…')).toBeVisible();
  await expect(page.getByRole('main')).toContainText('+11,1');
  const [[id, { definition }] = ['', { definition: null }]] = [...service.definitions];
  expect(page.url()).toContain(id);
  expect(service.definitions.size).toBe(1);
  expect(definition?.parameters).toMatchObject({
    format: 'a4-portrait',
    period: { kind: 'last-complete', unit: 'month' },
  });
  expect(definition?.template.ref).toBe('comparison@1');
  // All of it was there: the editor asks for nothing.
  expect(portal.queries.slice(asked)).toEqual([]);
  await expectNoLeak(page, portal);
});

test('the keyboard is enough', async ({ page, portal, service }) => {
  openWorkshop(portal);
  await open(page);
  const reach = async (target: Locator) => {
    for (let i = 0; i < 30; i++) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`not reached: ${target}`);
  };
  const enter = async (target: Locator) => {
    await reach(target);
    await page.keyboard.press('Enter');
  };
  await enter(link(page, /Atelier vélo/));
  await expect(heading(page)).toBeFocused();
  await reach(button(page, /Découpage/));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await reach(page.getByRole('combobox', { name: 'Zone' }));
  await page.keyboard.type('Cob');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/level=zone&code=Z\d\d/);
  await enter(button(page, 'Suivant'));
  await expect(heading(page)).toBeFocused();
  await enter(link(page, /Diapositive/));
  await expect(heading(page)).toBeFocused();
  await ready(page);
  await enter(button(page, /^Choisir/).last());
  await expect(button(page, 'Exporter…')).toBeVisible();
  const [definition] = [...service.definitions.values()].map(({ definition }) => definition);
  expect(definition?.parameters).toMatchObject({ format: 'slide', entity: { level: 'zone' } });
});

test('another format is composed from what is there', async ({ page, portal }) => {
  openWorkshop(portal);
  await open(page);
  await toVariants(page);
  await ready(page);
  const before = portal.queries.length;
  await link(page, 'Support').click();
  await expect(link(page, 'Suivant')).toBeVisible();
  await link(page, /Carré/).click();
  await ready(page);
  await expect(drawn(page)).toHaveCount(3);
  const box = await drawn(page).first().boundingBox();
  expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(1, 1);
  expect(portal.queries.length).toBe(before);
  // The browser goes back over the same steps.
  await page.goBack();
  await expect(heading(page)).toHaveText('Sur quel support');
  await page.reload();
  await expect(heading(page)).toHaveText('Sur quel support');
});

test('another place stops what was asked for the first, and shows nothing of it', async ({
  page,
  portal,
}) => {
  openWorkshop(portal);
  await open(page, `/new?subject=${WORKSHOP}&level=zone&code=Z02&period=year&format=a4-portrait&step=place`);
  const failed: string[] = [];
  page.on('requestfailed', (request) => failed.push(request.postData() ?? ''));
  // Never answered: only the change of mind ends them.
  portal.before = (_url, { where = '' }) => (where.includes("'Z02'") ? wait(60_000) : undefined);
  await page.reload();
  await expect.poll(() => portal.addresses.filter((url) => url.startsWith(LAYER)).length).toBeGreaterThan(1);
  await button(page, 'Suivant').click();
  await link(page, 'Suivant').click();
  await expect(page.getByText('Préparation en cours…').first()).toBeVisible();
  await expect(drawn(page)).toHaveCount(0);
  await link(page, 'Lieu et période').click();
  const zone = page.getByRole('combobox', { name: 'Zone' });
  const first = await zone.inputValue();
  await zone.fill('');
  await page.getByRole('option').filter({ hasNotText: first }).first().click();
  const chosen = await zone.inputValue();
  expect(chosen).not.toBe(first);
  await expect
    .poll(() => failed.filter((body) => decodeURIComponent(body).includes("'Z02'")).length)
    .toBeGreaterThan(0);
  await button(page, 'Suivant').click();
  await link(page, 'Suivant').click();
  await ready(page);
  for (const sheet of await drawn(page).all()) {
    await expect(sheet).toContainText(`${chosen}, année 2025`);
    await expect(sheet).not.toContainText(`${first}, année 2025`);
  }
});

test.describe('a refused layer', () => {
  const OTHER = LAYER.replace(/\d+$/, '77');
  const apart = (portal: Portal, id: string) => {
    openWorkshop(portal);
    portal.indicators = portal.indicators.map((one) =>
      one.id === id ? { ...one, source: { ...one.source, layerUrl: OTHER } } : one,
    );
    portal.tables[OTHER] = null;
  };
  test('leaves the three pages usable', async ({ page, portal }) => {
    apart(portal, PARTS.id);
    await open(page, AT_VARIANTS);
    await ready(page);
    await expect(drawn(page)).toHaveCount(3);
    for (const choose of await button(page, /^Choisir/).all()) await expect(choose).toBeEnabled();
    await expect(page.getByText(/^Non disponible : le chiffre principal/)).toHaveCount(0);
    await expectAccessible(page);
    await button(page, /^Choisir/)
      .first()
      .click();
    await expect(button(page, 'Exporter…')).toBeVisible();
  });
  test('of the key figure is said, and asked again', async ({ page, portal }) => {
    apart(portal, LOCATED.id);
    await open(page, AT_VARIANTS);
    await ready(page);
    const problem = page.getByText(/^Non disponible : le chiffre principal/);
    await expect(problem.first()).toBeVisible();
    await expectAccessible(page);
    portal.tables[OTHER] = portal.tables[LAYER] ?? null;
    await button(page, /^Réessayer/)
      .first()
      .click();
    await expect(problem).toHaveCount(0);
    await expect(drawn(page).first()).toContainText('50');
  });
});

test('what is unknown in the address is left out, and never sent', async ({ page, portal }) => {
  openWorkshop(portal);
  await open(page, '/new?subject=inconnu&period=century&format=a9&step=variant');
  await expect(heading(page)).toHaveText('Ce que vous voulez montrer');
  await expect(page.getByRole('alert')).toHaveCount(0);
  for (const level of ['', '&level=zone', '&level=nowhere']) {
    await page.goto(`/new?subject=${WORKSHOP}&period=month&format=a4-portrait&code=%27%20OR%201%3D1${level}`);
    // An entity that is not in its list is asked again.
    if (level === '&level=zone') {
      await expect(heading(page)).toHaveText('Où et quand');
      await expect(button(page, 'Suivant')).toBeDisabled();
      await expectAccessible(page);
    } else await ready(page);
  }
  expect(portal.queries.length).toBeGreaterThan(0);
  expect(JSON.stringify(portal.queries)).not.toContain('OR 1');
  expect(portal.addresses.filter((url) => !url.includes('/new?') && /OR(%20|\+| )1/.test(url))).toEqual([]);
});

test('a creation that is not confirmed is not made twice', async ({ page, portal, service }) => {
  openWorkshop(portal);
  await open(page, AT_VARIANTS);
  await ready(page);
  service.fate = ({ name }) => (name.startsWith('POST') ? 'lost' : 'served');
  await button(page, /^Choisir/)
    .first()
    .click();
  await expect(page.getByRole('alert')).toContainText('n’a pas confirmé la création');
  await expectAccessible(page);
  await page.getByRole('alert').getByRole('link', { name: 'Aller à la bibliothèque' }).click();
  await expect(heading(page)).toHaveText('Bibliothèque');
  expect(service.definitions.size).toBe(1);
});

test('without any subject, leads to the empty page', async ({ page, portal }) => {
  const settings: Partial<AppSettings> = { subjects: [] };
  portal.settings = () => settings;
  await open(page);
  await expect(page.getByText(/^Aucun sujet n’est encore proposé/)).toBeVisible();
  await expectAccessible(page);
  await link(page, 'Aller à la bibliothèque').click();
  await expect(button(page, 'Page vide')).toBeVisible();
});

test('nothing moves for who asks for less movement', async ({ page, portal }) => {
  openWorkshop(portal);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const moves: string[] = [];
    for (const type of ['animationstart', 'transitionrun'])
      addEventListener(type, ({ target }) => moves.push(`${type} ${(target as Element).className}`), true);
    Object.assign(window, { moves });
  });
  await open(page);
  await toVariants(page);
  await ready(page);
  expect(await page.evaluate(() => (window as unknown as { moves: string[] }).moves)).toEqual([]);
});

test.describe('on a slow network', () => {
  // The clock of the tests replaces the images by a timer.
  test.use({ fixedClock: false });
  for (const isSlow of [true, false])
    test(`the pages come soon${isSlow ? ', on a slow computer' : ' and leave the screen free'}`, async ({
      page,
      portal,
    }) => {
      test.setTimeout(60_000);
      openWorkshop(portal, new Date());
      portal.before = () => wait(300);
      await listen(page);
      await open(page);
      if (isSlow) await slowDown(page);
      await link(page, /Atelier vélo/).click();
      await button(page, 'Suivant').click();
      await expect(link(page, 'Suivant')).toBeVisible();
      await page.evaluate(() => {
        const { seen } = window as unknown as { seen: { tasks: number[] } };
        const times: number[] = [];
        let start = Number.NaN;
        addEventListener(
          'click',
          ({ timeStamp }) => {
            start = timeStamp;
            seen.tasks = [];
          },
          { capture: true, once: true },
        );
        const look = () => {
          const count = document.querySelectorAll('main li [inert]').length;
          while (times.length < count) times.push(performance.now() - start);
          requestAnimationFrame(look);
        };
        look();
        Object.assign(window, { times });
      });
      await link(page, 'Suivant').click();
      await expect(drawn(page)).toHaveCount(3, { timeout: 20_000 });
      await page.waitForTimeout(500);
      const { times, tasks } = await page.evaluate(() => {
        const { times, seen } = window as unknown as { times: number[]; seen: { tasks: number[] } };
        return { times, tasks: seen.tasks };
      });
      const description = JSON.stringify({ isSlow, times: times.map(Math.round), tasks });
      test.info().annotations.push({ type: 'timing', description });
      expect(times[0]).toBeLessThan(2000);
      expect(times[2]).toBeLessThan(5000);
      if (!isSlow) expect(tasks.filter((duration) => duration > 50)).toEqual([]);
    });
});
