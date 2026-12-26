import { type ChartKind, neutralOptions, neutralRequest, newDefinition } from '@mapstudio/core';
import type { Locator, Page } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ ready: undefined }>({
  ready: [
    async ({ portal, service }, use) => {
      service.seed(ID, newDefinition('page-1'));
      // Only 2024 is recorded, and a new block shows the last whole year, 2025.
      portal.before = ({ pathname }, { where }) =>
        pathname.endsWith('/query') && !['', '2024'].includes(yearOf(where))
          ? new Promise(() => {})
          : undefined;
      await use(undefined);
    },
    { auto: true },
  ],
});
/** The year that a query asks for: it also names the first day of the next one. */
const yearOf = (where = '') => /\d{4}(?=-01-01)/.exec(where)?.[0] ?? '';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
// After the one of the session.
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
const warnings = (page: Page) => settings(page).getByRole('status').first();
const sheet = (page: Page) => page.getByRole('region', { name: 'Page' });
const drawing = (page: Page, name: RegExp | string) => sheet(page).getByRole('img', { name });
const blocks = (page: Page) => page.locator('[data-block]');

async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Éditeur');
  await expect(button(page, 'Chiffre clé')).toBeVisible();
}
async function choose(page: Page, label: string, option: string) {
  // Its value, then its label: « Indicateur » is not « Deuxième indicateur ».
  await page.getByRole('combobox', { name: new RegExp(`${label}$`) }).click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}
/** What a new chart starts with. Its settings are there after it. */
async function ask(page: Page, question: string) {
  await button(page, question).click();
  await expect(form(page, 'Barres')).toHaveAttribute('aria-pressed', 'true');
}
const form = (page: Page, name: string) =>
  settings(page).getByRole('listitem').getByRole('button', { name, exact: true });
/** Every form that is not advised, even those that these data cannot draw. */
async function allForms(page: Page) {
  await settings(page).getByText('Autres formes', { exact: true }).click();
  await settings(page).getByText('Formes impossibles avec ces données', { exact: true }).click();
}
/** A new block, on the recorded year. */
async function insert(page: Page, type: 'Chiffre clé' | 'Graphique') {
  await button(page, type).click();
  await expect(page.getByRole('heading', { level: 2, name: type })).toBeFocused();
  if (type === 'Graphique') await ask(page, 'Qui est devant ?');
  await choose(page, 'Période', 'Une année');
  await field(page, 'Année').fill('2024');
}
const FIGURE = 'Réparations : 240, année 2024.';

test('an empty page leads to the insertion, and a figure shows its real value', async ({ page, portal }) => {
  await open(page);
  await expect(settings(page)).toContainText('La page est vide.');
  await expectAccessible(page);
  await insert(page, 'Chiffre clé');
  await expect(settings(page)).not.toContainText('La page est vide.');
  await expect(drawing(page, FIGURE)).toBeVisible();
  await expect(drawing(page, FIGURE).locator('text').first()).toHaveText('240');
  await expect(warnings(page)).toHaveText('');
  await expectAccessible(page);
  await expectNoLeak(page, portal);
  // No figure either in what outlives the page.
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(
    /240|Indigo/,
  );
});
test('a chart by zone keeps four groups, and refuses the forms that cannot show them', async ({ page }) => {
  await open(page);
  await insert(page, 'Graphique');
  await field(page, 'Nombre de groupes, « Autres » compris').fill('4');
  const chart = drawing(page, /^Graphique en barres\. Réparations par zone/);
  for (const text of ['Indigo', '51', 'Cobalt', '45', 'Ochre', '37', 'Autres', '107'])
    await expect(chart.getByText(text, { exact: true })).toHaveCount(1);
  await expect(sheet(page).getByRole('heading', { name: 'Réparations par zone' })).toBeVisible();
  await allForms(page);
  await expect(form(page, 'Barres groupées')).toHaveAccessibleDescription(
    'Il faut une comparaison. Choisissez une « Comparaison ».',
  );
  await expect(form(page, 'Courbe')).toHaveAttribute('aria-disabled', 'true');
  await expectAccessible(page);
  await form(page, 'Anneau').click();
  await expect(drawing(page, /^Graphique en anneau/)).toBeVisible();
});
test('the sources come with the first figure, once, and can be added again', async ({ page }) => {
  await open(page);
  for (let i = 0; i < 3; i++) await insert(page, 'Chiffre clé');
  await expect(drawing(page, FIGURE)).toHaveCount(3);
  await expect(blocks(page)).toHaveCount(4);
  const cited = blocks(page).filter({
    hasText: /Source\s:\sSuivi\sdes\sréparations\s\(données\s.*\s\d{4}\)\./,
  });
  await expect(cited).toHaveCount(1);
  await page.getByRole('button', { name: 'Bloc sources' }).click();
  await page.keyboard.press('Delete');
  await expect(blocks(page)).toHaveCount(3);
  await expect(warnings(page)).toHaveText('Des données de la page sont affichées sans leur source.');
  await button(page, 'Ajouter les sources').click();
  await expect(cited).toHaveCount(1);
  await expect(warnings(page)).toHaveText('');
  await expect(settings(page)).toBeFocused();
});
test('a text is written on the page, saved, and read again', async ({ page, service }) => {
  await open(page);
  await button(page, 'Titre').click();
  const text = page.getByRole('textbox', { name: 'Texte', exact: true });
  await expect(text).toBeFocused();
  await page.keyboard.type('Bilan : 12 %');
  // Sends now what waits.
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect
    .poll(() => JSON.stringify(service.find(ID).definition.pages[0]?.blocks))
    .toContain('"runs":[{"text":"Bilan : 12 %"}]');
  // Without leaving the text.
  await page.reload();
  await expect(sheet(page).getByRole('heading', { level: 1 }).locator('[data-line]')).toHaveText(
    /^Bilan\s:\s12\s%$/,
  );
  await expect(text).toHaveCount(0);
});
/** Holds the page back, with the settings already there, until the returned function is called. */
async function openEarly(page: Page) {
  let show = () => {};
  const isShown = new Promise<void>((resolve) => {
    show = resolve;
  });
  await page.route(/source-serif-4-latin-700-normal.*woff/, async (route) => {
    await isShown;
    await route.continue();
  });
  await open(page);
  return show;
}
test('a text inserted before the page is shown is written there as soon as it is', async ({ page }) => {
  const show = await openEarly(page);
  await button(page, 'Titre').click();
  // On the button, the space would insert again.
  await page.keyboard.type('Mon titre');
  await expect(sheet(page)).toHaveCount(0);
  show();
  await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toBeFocused();
  await page.keyboard.type('Bilan');
  await page.keyboard.press('Escape');
  await expect(sheet(page).getByRole('heading', { level: 1 }).locator('[data-line]')).toHaveText('Bilan');
  await expect(blocks(page)).toHaveCount(1);
});
test('a text inserted before the page is shown does not call back who went elsewhere', async ({ page }) => {
  const show = await openEarly(page);
  await button(page, 'Titre').click();
  await button(page, 'Se déconnecter').focus();
  await expect(sheet(page)).toHaveCount(0);
  show();
  await expect(blocks(page)).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await expect(button(page, 'Se déconnecter')).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toHaveCount(0);
});
test('the last letters typed are found again when the page is left at once', async ({ page }) => {
  await open(page);
  await button(page, 'Titre').click();
  await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toBeFocused();
  // The browser asks while a letter is written nowhere: this person stays, then leaves again. Never a silent loss.
  page.on('dialog', (question) => question.dismiss());
  await page.keyboard.type('Bilan de fin');
  await expect(() => page.reload({ timeout: 2000 })).toPass({ timeout: 15_000 });
  await expect(sheet(page).getByRole('heading', { level: 1 }).locator('[data-line]')).toHaveText(
    'Bilan de fin',
  );
});
test('without an indicator, neither a figure nor a chart can be inserted', async ({ page, portal }) => {
  portal.indicators = [];
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(settings(page)).toContainText(
    'Aucun indicateur n’est configuré : ni chiffre clé ni graphique ne peuvent être insérés.',
  );
  await expect(settings(page).getByRole('toolbar').getByRole('button')).toHaveText([
    ...['Tableau', 'Carte'],
    ...['Titre', 'Sous-titre', 'Sur-titre', 'Chapô', 'Texte', 'Citation', 'Note de méthode', 'Sources'],
    ...['Pictogramme', 'Image', 'Forme', 'QR code'],
    'Ajouter une page',
  ]);
});
test('two blocks that ask the same thing send one request', async ({ page, portal }) => {
  await open(page);
  await insert(page, 'Chiffre clé');
  await expect(drawing(page, FIGURE)).toHaveCount(1);
  const recorded = () => portal.queries.filter(({ where }) => yearOf(where) === '2024').length;
  const before = recorded();
  expect(before).toBeGreaterThan(0);
  await insert(page, 'Chiffre clé');
  await expect(drawing(page, FIGURE)).toHaveCount(2);
  expect(recorded()).toBe(before);
});
test('three quick changes of the period: two are aborted, and the last value stays meanwhile', async ({
  page,
}) => {
  await open(page);
  await insert(page, 'Chiffre clé');
  await expect(drawing(page, FIGURE)).toBeVisible();
  const aborted: string[] = [];
  page.on('requestfailed', (request) => {
    aborted.push(new URLSearchParams(request.postData() ?? '').get('where') ?? '');
  });
  for (const year of ['2022', '2023']) {
    const sent = page.waitForRequest((request) => !!request.postData()?.includes(`${year}-01-01`));
    await field(page, 'Année').fill(year);
    await sent;
  }
  const waiting = drawing(page, `Mise à jour en cours. Dernière valeur : ${FIGURE}`);
  await expect(waiting.locator('text').first()).toHaveText('240');
  await expect(waiting).toHaveAttribute('fill', '#8c8c8c');
  await field(page, 'Année').fill('2024');
  await expect(drawing(page, new RegExp(`^${FIGURE}`))).toHaveAttribute('fill', '#000000');
  await expect.poll(() => aborted.map(yearOf)).toEqual(['2022', '2023']);
});
test('says what failed in the block, and tries again', async ({ page, portal }) => {
  await open(page);
  portal.down.layers = true;
  await insert(page, 'Chiffre clé');
  const message = 'Le serveur de données ne répond pas.';
  await expect(sheet(page).getByText(message).last()).toBeVisible();
  await expect(warnings(page)).toContainText(`Bloc chiffre clé : ${message}`);
  await expectAccessible(page);
  portal.down.layers = false;
  await button(page, 'Réessayer').click();
  await expect(settings(page)).toBeFocused();
  await expect(drawing(page, FIGURE)).toBeVisible();
  await expect(warnings(page)).toHaveText('');
});
test('composes nothing at rest', async ({ page }) => {
  // Every composition with data compares the labels of the sources, which calls this.
  await page.addInitScript(() => {
    const { normalize } = String.prototype;
    Object.assign(window, { composed: 0 });
    String.prototype.normalize = function (...form) {
      (window as unknown as { composed: number }).composed++;
      return normalize.apply(this, form);
    };
  });
  const composed = () => page.evaluate(() => (window as unknown as { composed: number }).composed);
  await open(page);
  await insert(page, 'Chiffre clé');
  await expect(drawing(page, FIGURE)).toBeVisible();
  await page.waitForTimeout(300);
  const before = await composed();
  expect(before).toBeGreaterThan(0);
  await page.waitForTimeout(700);
  expect(await composed()).toBe(before);
  await field(page, 'Libellé').fill('Vélos');
  await expect.poll(composed).toBeGreaterThan(before);
});

test.describe('the settings', () => {
  test('write one step for a field typed in one go, and give the automatic text back', async ({ page }) => {
    await open(page);
    await insert(page, 'Chiffre clé');
    await expect(drawing(page, FIGURE)).toBeVisible();
    await field(page, 'Libellé').pressSequentially('Vélos');
    await expect(drawing(page, 'Vélos : 240, année 2024.')).toBeVisible();
    await button(page, 'Annuler (Ctrl+Z)').click();
    await expect(drawing(page, FIGURE)).toBeVisible();
    await expect(field(page, 'Libellé')).toHaveValue('');
    const alt = field(page, 'Texte alternatif');
    await expect(alt).toHaveAccessibleDescription(`Automatique si vide : ${FIGURE}`);
    await alt.fill('Deux cent quarante');
    await expect(drawing(page, 'Deux cent quarante')).toBeVisible();
    await button(page, 'Rétablir le texte automatique').click();
    await expect(drawing(page, FIGURE)).toBeVisible();
    await expect(alt).toHaveValue('');
    const label = field(page, 'Libellé');
    await label.fill('x'.repeat(201));
    await expect(label).toHaveAttribute('aria-invalid', 'true');
    await button(page, 'Rétablir le texte automatique').click();
    await expect(label).toHaveValue('');
    await expect(label).not.toHaveAttribute('aria-invalid', 'true');
    await expect(button(page, 'Rétablir le texte automatique')).toBeFocused();
  });
  test('tie an error to its field, and write nothing wrong', async ({ page }) => {
    await open(page);
    await insert(page, 'Chiffre clé');
    await expect(drawing(page, FIGURE)).toBeVisible();
    const year = field(page, 'Année');
    await year.fill('20');
    await expect(year).toHaveAccessibleDescription('Un nombre entier de 1900 à 2200.');
    await expect(year).toHaveAttribute('aria-invalid', 'true');
    await field(page, 'Libellé').fill('x'.repeat(201));
    await expect(field(page, 'Libellé')).toHaveAccessibleDescription('200 caractères au plus.');
    await field(page, 'Libellé').fill('Ici\u0001');
    await expect(field(page, 'Libellé')).toHaveAccessibleDescription(/ne peut pas être enregistré/);
    await expect(drawing(page, FIGURE)).toBeVisible();
    await expectAccessible(page);
  });
  test('take two days in any order of typing', async ({ page }) => {
    await open(page);
    await insert(page, 'Chiffre clé');
    await choose(page, 'Période', 'Entre deux jours');
    const [from, to] = [page.getByLabel('Premier jour'), page.getByLabel('Dernier jour')];
    await to.fill('2024-12-31');
    await expect(to).toHaveAccessibleDescription('Le dernier jour doit suivre le premier.');
    await from.fill('2024-01-01');
    await expect(to).toHaveAccessibleDescription('');
    await expect(drawing(page, /^Réparations : 240/)).toBeVisible();
  });
  test('only offer what the indicator allows, and say why', async ({ page, portal }) => {
    const [repairs] = portal.indicators;
    if (!repairs) throw new Error('no indicator');
    portal.indicators = [repairs, { ...repairs, id: 'stock', name: 'Stock', date: null }];
    await open(page);
    await button(page, 'Graphique').click();
    await ask(page, 'Qui est devant ?');
    portal.before = ({ pathname }) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
    await choose(page, 'Regroupement', 'mois');
    await choose(page, 'Indicateur', 'Stock');
    await expect(settings(page)).toContainText('Cet indicateur n’a pas de date');
    await expect(page.getByRole('combobox', { name: 'Période' })).toHaveCount(0);
    await page.getByRole('combobox', { name: /Regroupement$/ }).click();
    await expect(listbox(page).getByRole('option')).toHaveText(['Aucun, le total seul', 'Zone', 'Issue']);
  });
  test('keep the block selected, and the focus when an undo takes it away', async ({ page }) => {
    await open(page);
    await button(page, 'Chiffre clé').click();
    await expect(announced(page)).toHaveText('Bloc chiffre clé inséré');
    await page.getByRole('heading', { level: 2 }).click();
    await expect(page.locator('[data-frame][aria-pressed="true"]')).toHaveCount(1);
    await page.keyboard.press('Control+z');
    await expect(blocks(page)).toHaveCount(0);
    await expect(sheet(page)).toBeFocused();
  });
  test('take the focus when an undo removes the field that had it', async ({ page, portal }) => {
    const [repairs] = portal.indicators;
    if (!repairs) throw new Error('no indicator');
    portal.indicators = [{ ...repairs, id: 'stock', name: 'Stock', date: null }, repairs];
    // The values do not matter here.
    portal.before = ({ pathname }) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
    await open(page);
    await button(page, 'Chiffre clé').click();
    await choose(page, 'Indicateur', 'Réparations');
    const period = page.getByRole('combobox', { name: 'Période' });
    await period.focus();
    await page.keyboard.press('Control+z');
    await expect(period).toHaveCount(0);
    await expect(settings(page)).toBeFocused();
  });
  test('are reached and used with the keyboard alone', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Taille réelle' }).focus();
    // The empty page, then the insertion.
    for (let i = 0; i < 2; i++) await page.keyboard.press('Tab');
    await expect(button(page, 'Chiffre clé')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 2 })).toBeFocused();
    // The settings may still be loading.
    await expect(page.getByRole('combobox', { name: 'Indicateur' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('combobox', { name: 'Indicateur' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('combobox', { name: 'Période' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    await expect(listbox(page).getByRole('option', { name: 'Entre deux jours' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    // The list gives the focus back once it is closed.
    await expect(page.getByRole('combobox', { name: 'Période' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(field(page, 'Année')).toBeFocused();
    await page.keyboard.type('2024');
    await expect(drawing(page, FIGURE)).toBeVisible();
  });
});

test.describe('the settings, from another time zone', () => {
  test.use({ timezoneId: 'Etc/UTC' });
  test('start from the last year of the configured time zone', async ({ page }) => {
    // Already 2026 in the time zone of the service.
    await page.clock.setFixedTime('2025-12-31T23:30:00Z');
    await open(page);
    await button(page, 'Chiffre clé').click();
    await choose(page, 'Période', 'Une année');
    await expect(field(page, 'Année')).toHaveValue('2025');
  });
});

test.describe('the session', () => {
  test('lost, stays in view on a narrow screen, and never hides the field in use', async ({
    page,
    portal,
  }) => {
    await open(page);
    await insert(page, 'Chiffre clé');
    await expect(drawing(page, FIGURE)).toBeVisible();
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    portal.before = () => undefined;
    await field(page, 'Année').fill('2022');
    await expect(page.getByRole('alert')).toBeAttached();
    // A telephone, then 1280 × 720 enlarged to 200 %.
    for (const [width, height] of [
      [380, 700],
      [640, 360],
    ] as const) {
      await page.setViewportSize({ width, height });
      // Shift+Tab below ends on another block.
      await page.getByRole('button', { name: 'Bloc chiffre clé' }).focus();
      await button(page, 'Rétablir le texte automatique').focus();
      let fields = 0;
      for (; await settings(page).evaluate((e) => e.contains(document.activeElement)); fields++) {
        await expect(button(page, 'Se reconnecter')).toBeInViewport({ ratio: 1 });
        const room = await page.evaluate(() => {
          const banner = document.querySelector('[role="alert"]')?.getBoundingClientRect().bottom ?? 0;
          return (document.activeElement?.getBoundingClientRect().top ?? 0) - banner;
        });
        expect(room, `field ${fields} from the end, ${width} px wide`).toBeGreaterThanOrEqual(0);
        await page.keyboard.press('Shift+Tab');
      }
      expect(fields).toBeGreaterThan(6);
    }
  });
  test('lost, keeps the page and its work, and finds them again', async ({
    page,
    portal,
    service,
    baseURL,
  }) => {
    await open(page);
    await insert(page, 'Chiffre clé');
    await expect(drawing(page, FIGURE)).toBeVisible();
    // The token is refused, then its renewal.
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    await field(page, 'Année').fill('2023');
    const { before } = portal;
    portal.before = () => undefined;
    await field(page, 'Année').fill('2022');
    await expect(page.getByRole('alert')).toContainText(
      'Votre session a expiré. Votre travail est conservé.',
    );
    await expect(page).toHaveURL(`${baseURL}/e/${ID}`);
    await expect(blocks(page)).toHaveCount(2);
    await expectAccessible(page);
    expect(service.log).toEqual([]);
    portal.oauth.options.failure = 'none';
    // 2022 is not recorded.
    portal.before = before;
    await button(page, 'Se reconnecter').click();
    await expect(page.getByText(/modifications de votre dernière visite/)).toBeVisible();
    await expect(blocks(page)).toHaveCount(2);
    // Still its own: neither read only, nor « ouverte dans un autre onglet ».
    await expect(button(page, 'Chiffre clé')).toBeVisible();
    await expect(page).toHaveURL(`${baseURL}/e/${ID}`);
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(2);
    await expectNoLeak(page, portal);
  });
  test('ends with a button, once the page is saved', async ({ page, portal, service }) => {
    await open(page);
    await insert(page, 'Chiffre clé');
    await button(page, 'Se déconnecter').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connexion');
    expect(service.find(ID).definition.pages[0]?.blocks).toHaveLength(2);
    expect(service.find(ID).lock).toBeNull();
    await expectNoLeak(page, portal);
    await signIn(page);
    await expect(blocks(page)).toHaveCount(2);
  });
  test('ends from the library too', async ({ page }) => {
    await page.goto('/');
    await signIn(page);
    await page.getByRole('banner').getByRole('button', { name: 'Se déconnecter' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connexion');
  });
});
test('says that the data client did not load, and tries again', async ({ page, portal }) => {
  expect(portal.queries).toEqual([]);
  await page.route(/\/assets\/open-.*\.js/, (route) => route.abort());
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText(/ne répond pas/);
  await page.unroute(/\/assets\/open-.*\.js/);
  await button(page, 'Réessayer').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Éditeur');
});
/** A chart of the whole width, by zone, on the recorded year. */
function seedChart(service: FakeService, kind: ChartKind) {
  const definition = newDefinition('page-1');
  definition.pages = [
    {
      id: 'page-1',
      grid: null,
      blocks: [
        {
          ...{ id: 'chart', type: 'chart', kind, mode: 'auto', alt: null, group: null, title: null },
          placement: { mode: 'grid', slot: 'main', order: 0, span: { cols: 12, rows: 4 } },
          options: neutralOptions(),
          data: {
            from: 'catalogue',
            request: {
              ...{ ...neutralRequest(), indicator: 'repairs@1', compare: 'none' },
              groupBy: { kind: 'dimension', dimension: 'zone', limit: 10 },
              period: { kind: 'year', year: 2024 },
            },
          },
        },
      ],
    },
  ];
  service.seed(ID, definition);
}
test('a form whose file comes late is offered as soon as the page draws it', async ({ page, service }) => {
  seedChart(service, 'lollipop');
  const file = /\/assets\/amounts-.*\.js/;
  await page.route(file, (route) => route.abort());
  await open(page);
  await page.locator('[data-frame="chart"]').click();
  const alt = field(page, 'Texte alternatif');
  await expect(alt).toHaveAccessibleDescription(/n’a pas pu être chargé/);
  await page.unroute(file);
  await page.keyboard.press('Control+ArrowUp');
  const drawn = drawing(page, /Réparations par zone.* Total : 240\./);
  await expect(drawn).toBeVisible();
  await expect(alt).toHaveAccessibleDescription(
    `Automatique si vide : ${await drawn.getAttribute('aria-label')}`,
  );
  await expect(form(page, 'Sucettes')).toBeVisible();
  await expect(form(page, 'Sucettes')).not.toHaveAttribute('aria-disabled', 'true');
});
test('a chart whose file did not come says so, here and to the export, and another try draws it', async ({
  page,
  service,
}) => {
  seedChart(service, 'bar');
  const file = /\/assets\/basic-.*\.js/;
  await page.route(file, (route) => route.abort());
  await open(page);
  await expect(warnings(page)).toContainText('ce graphique n’a pas pu être chargé.');
  await expect(sheet(page)).toContainText('Ce graphique n’a pas pu être chargé');
  await page.getByRole('button', { name: 'Exporter…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await expect(dialog).toContainText('ce graphique n’a pas pu être chargé. Appuyez sur « Réessayer »');
  await expect(dialog).not.toContainText('Choisissez une autre forme');
  await expectAccessible(page);
  // Still refused: the same words, and the button stays.
  await button(page, 'Réessayer').click();
  await expect(settings(page)).toBeFocused();
  await expect(warnings(page)).toContainText('ce graphique n’a pas pu être chargé.');
  await page.unroute(file);
  await button(page, 'Réessayer').click();
  await expect(drawing(page, /^Graphique en barres\. Réparations par zone/)).toBeVisible();
  await expect(warnings(page)).not.toContainText('chargé');
  await expect(dialog).not.toContainText('chargé');
  await expect(button(page, 'Réessayer')).toHaveCount(0);
});
test('the forms whose file did not come are said, and asked for again', async ({ page, service }) => {
  seedChart(service, 'bar');
  const file = /\/assets\/amounts-.*\.js/;
  await page.route(file, (route) => route.abort());
  await open(page);
  await page.locator('[data-frame="chart"]').click();
  await expect(settings(page).getByRole('alert')).toHaveText('Certaines formes n’ont pas pu être chargées.');
  await expect(drawing(page, /^Graphique en barres/)).toBeVisible();
  await expectAccessible(page);
  await page.unroute(file);
  await button(page, 'Recharger les formes').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Graphique' })).toBeFocused();
  await expect(button(page, 'Recharger les formes')).toHaveCount(0);
  await expect(form(page, 'Sucettes')).toBeVisible();
});
test('a page asks only for the forms that it draws, until a chart is selected', async ({ page, service }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    const [, family] = /\/assets\/(basic|amounts|time|relations|maps)-/.exec(request.url()) ?? [];
    if (family) asked.push(family);
  });
  await open(page);
  await expect(page.getByRole('radiogroup', { name: 'Habillage' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  seedChart(service, 'bar');
  await page.reload();
  await expect(drawing(page, /^Graphique en barres/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual(['basic']);
  await page.locator('[data-frame="chart"]').click();
  await expect(form(page, 'Barres')).toBeVisible();
  expect(asked.sort()).toEqual(['amounts', 'basic', 'maps', 'relations', 'time']);
});
// Their renders were half of the time of a press.
test('ten new sizes of a block render neither the toolbars nor its settings again', async ({
  page,
  service,
}) => {
  seedChart(service, 'bar');
  await open(page);
  await page.locator('[data-frame="chart"]').click();
  await expect(field(page, 'Titre')).toBeVisible();
  await expect(drawing(page, /Total : 240\./)).toBeVisible();
  // React gives an element a new object of properties at each render of what holds it.
  const buttons = [
    ...['Annuler (Ctrl+Z)', 'Chiffre clé'].map((name) => page.getByRole('button', { name })),
    page.getByRole('combobox', { name: 'Question' }),
    form(page, 'Barres'),
  ];
  const propertiesOf = (one: Locator) =>
    one.evaluateHandle((element) => {
      const key = Object.keys(element).find((name) => name.startsWith('__reactProps$'));
      if (!key) throw new Error('not rendered by React');
      return (element as unknown as Record<string, unknown>)[key];
    });
  const first = await Promise.all(buttons.map(propertiesOf));
  const block = page.locator('[data-block="chart"]');
  for (let i = 0; i < 10; i++) {
    const before = await block.getAttribute('style');
    await page.keyboard.press(i % 2 ? 'Control+ArrowDown' : 'Control+ArrowUp');
    await expect(block).not.toHaveAttribute('style', before ?? '');
  }
  const last = await Promise.all(buttons.map(propertiesOf));
  for (const [i, before] of first.entries())
    expect
      .soft(await page.evaluate(([one, other]) => one === other, [before, last[i]]), `${buttons[i]}`)
      .toBe(true);
});
test('keeps the page when the settings did not load, and tries again', async ({ page }) => {
  await page.route(/\/assets\/BlockPanel-.*\.js/, (route) => route.abort());
  await open(page);
  await button(page, 'Chiffre clé').click();
  await expect(page.getByRole('alert')).toHaveText('Les réglages n’ont pas pu être chargés.');
  await expect(blocks(page)).toHaveCount(2);
  await page.unroute(/\/assets\/BlockPanel-.*\.js/);
  await button(page, 'Réessayer').click();
  await expect(field(page, 'Libellé')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toBeFocused();
});
test('only the settings of a chart wait for the other forms of chart', async ({ page }) => {
  let come = () => {};
  const forms = new Promise<void>((resolve) => {
    come = resolve;
  });
  let held = 0;
  await page.route(/\/assets\/(amounts|time|relations|maps)-.*\.js/, async (route) => {
    held++;
    await forms;
    await route.continue();
  });
  await open(page);
  await button(page, 'Chiffre clé').click();
  await expect(field(page, 'Libellé')).toBeVisible();
  expect(held).toBe(0);
  await button(page, 'Graphique').click();
  await button(page, 'Qui est devant ?').click();
  await expect(settings(page).getByText('Chargement…')).toBeVisible();
  await expect.poll(() => held).toBe(4);
  come();
  await expect(form(page, 'Barres')).toBeVisible();
});
