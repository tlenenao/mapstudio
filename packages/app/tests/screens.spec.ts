import { readFileSync } from 'node:fs';
import { type Block, type Definition, newDefinition, pageOf, type SlotId } from '@mapstudio/core';
import {
  drawn,
  LOCATED,
  PARTS,
  REPAIRS,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  ZONE_ROWS,
  ZONES,
} from '@mapstudio/data/testing';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { createFakeCatalogue } from '../src/admin/testing/catalogue.ts';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { simulateJobs } from './jobs.ts';
import { type Portal, signIn } from './portal.ts';
import { madeId, ready, SERIES, simulateSeries, waiting } from './series.ts';
import { openWorkshop } from './workshop.ts';

// What a tool can see, on each screen and in each state: part of the faults only. It does not replace an audit.

// A window of 1280 × 800 at a zoom of 200 %, for a person who asked for less motion.
// Each on its own, so that the workers of a machine share them.
test.describe.configure({ mode: 'parallel' });
test.use({ viewport: { width: 640, height: 400 }, contextOptions: { reducedMotion: 'reduce' } });

/** The region that shows the drawn page, which may be wider than the window. */
const SHEET = '[role="region"][aria-label="Page"]';
const MAX_STOPS = 120;

/** What scrolls sideways, the drawn page aside. */
const sideways = (page: Page) =>
  page.evaluate((sheet) => {
    const root = document.documentElement;
    const scrolls = [...document.querySelectorAll<HTMLElement>('body *')].filter(
      (element) =>
        element.scrollWidth > element.clientWidth &&
        ['auto', 'scroll'].includes(getComputedStyle(element).overflowX) &&
        !element.closest(sheet),
    );
    return [...(root.scrollWidth > root.clientWidth ? [root] : []), ...scrolls].map(
      (element) => `${(element.cloneNode() as Element).outerHTML}: ${element.scrollWidth}`,
    );
  }, SHEET);
/** What still moves for more than 10 ms. */
const moving = (page: Page) =>
  page.evaluate(() => {
    const longest = (times: string) => Math.max(...times.split(',').map(Number.parseFloat));
    return [...document.querySelectorAll('*')].flatMap((element) =>
      [undefined, '::before', '::after'].flatMap((part) => {
        const { transitionDuration, animationName, animationDuration } = getComputedStyle(element, part);
        const animation = animationName === 'none' ? 0 : longest(animationDuration);
        return Math.max(longest(transitionDuration), animation) > 0.01
          ? [`${(element.cloneNode() as Element).outerHTML}${part ?? ''}`]
          : [];
      }),
    );
  });
/** What has the focus, and whether it had it before. Nothing between the last stop and the first one. */
const stopOf = (page: Page) =>
  page.evaluate(() => {
    const { stops } = window as unknown as { stops: Element[] };
    const element = document.activeElement;
    if (!element || element === document.body) return null;
    const rank = stops.indexOf(element);
    // A panel that follows the focus may have taken the first stops away: the next one still there counts.
    const isFirst = rank >= 0 && !stops.slice(0, rank).some(({ isConnected }) => isConnected);
    const isSame = rank >= 0 && rank === stops.length - 1;
    if (rank < 0) stops.push(element);
    const { left, right, top, bottom } = element.getBoundingClientRect();
    // The middle, or a corner.
    const points = [[(left + right) / 2, (top + bottom) / 2]].concat(
      [left + 3, right - 3].flatMap((x) => [top + 3, bottom - 3].map((y) => [x, y])),
    );
    const isSeen =
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      points.some(([x = 0, y = 0]) => element.contains(document.elementFromPoint(x, y)));
    return { isKnown: rank >= 0, isFirst, isSame, isSeen, html: (element.cloneNode() as Element).outerHTML };
  });
/** From where the focus is, all around the page with the Tab key: what is wrong on the way. */
async function walk(page: Page): Promise<string[]> {
  const wrong: string[] = [];
  let hasStops = false;
  let isBetween = false;
  await page.evaluate(() => Object.assign(window, { stops: [] }));
  for (let i = 0; i < MAX_STOPS; i++) {
    await page.keyboard.press('Tab');
    const stop = await stopOf(page);
    if (!stop) {
      // Twice: nothing on this page takes the focus.
      if (isBetween && !hasStops) return wrong;
      isBetween = true;
      continue;
    }
    if (stop.isFirst && (isBetween || !stop.isSame)) return wrong;
    if (stop.isKnown) return [...wrong, `the focus does not leave ${stop.html}`];
    hasStops = true;
    isBetween = false;
    if (!stop.isSeen) wrong.push(`not visible: ${stop.html}`);
    const named = expect(page.locator(':focus')).toHaveAccessibleName(/\S/, { timeout: 500 });
    await named.catch(() => wrong.push(`without a name: ${stop.html}`));
  }
  return [...wrong, `the focus does not come back to the first of ${MAX_STOPS} stops`];
}
/**
 * The four checks. The last one moves the focus: `walks` is false for an open list, which keeps it until Escape, and
 * for what only repeats the stops of a state already checked.
 */
const check = (page: Page, state: string, { walks = true, except = [] as string[] } = {}) =>
  test.step(state, async () => {
    await expectAccessible(page, except);
    expect(await sideways(page), `${state}: scrolls sideways`).toEqual([]);
    expect(await moving(page), `${state}: moves`).toEqual([]);
    if (walks) expect(await walk(page), `${state}: focus`).toEqual([]);
  });

test.describe('the checks see', () => {
  /** A page with one correct button, then the fault. */
  const faulty = async (page: Page, html: string, style = '') => {
    await page.goto('/tests/pages/blank.html');
    await page.evaluate(
      ([html, style]) => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(style as string);
        document.adoptedStyleSheets = [sheet];
        document.body.innerHTML = `<main><h1>Essai</h1><button>Correct</button>${html}</main>`;
      },
      [html, style],
    );
    return check(page, 'faulty');
  };
  test('nothing on a correct page, the drawn page wider than the window included', async ({ page }) => {
    const sheet = '<div role="region" aria-label="Page" tabindex="0"><p>Page</p></div>';
    await faulty(page, sheet, '[role=region] { overflow: auto } p { width: 2000px }');
  });
  for (const [fault, html, style, said] of [
    ['a button without a name', '<button></button>', 'button { padding: 1rem }', /button-name/],
    [
      'targets too small and too close',
      '<p><button>a</button><button>b</button></p>',
      'p button { width: 12px; height: 12px; padding: 0; border: 0 }',
      /target-size/,
    ],
    ['a wide part', '<p>Large</p>', 'p { width: 800px }', /scrolls sideways/],
    [
      'a wide part that scrolls alone',
      '<div tabindex="0" role="group" aria-label="Large"><p>Large</p></div>',
      'div { overflow: auto } p { width: 800px }',
      /scrolls sideways/,
    ],
    ['a transition', '<button>Lent</button>', 'button { transition: color 200ms }', /moves/],
    [
      'a stop that nobody sees',
      '<button class="off">Caché</button>',
      '.off { position: absolute; left: -999px }',
      /not visible/,
    ],
    [
      'a stop under another part',
      '<button class="off">Dessous</button><div>Dessus</div>',
      '.off, div { position: absolute; top: 9rem; left: 0; width: 9rem; height: 3rem } div { background: white }',
      /not visible/,
    ],
    ['a stop without a name', '<div tabindex="0">Zone</div>', '', /without a name/],
  ] as const)
    test(fault, async ({ page }) => {
      await expect(faulty(page, html, style)).rejects.toThrow(said);
    });
  test('a focus that is held', async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('keydown', (event) => {
        if ((event.target as Element).matches('#hold')) event.preventDefault();
      });
    });
    const held = faulty(page, '<button id="hold">Garde</button>');
    await expect(held).rejects.toThrow(/does not leave/);
  });
});

const ID = '00000000-0000-4000-8000-000000000001';
const EDITOR = `/e/${ID}`;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
const press = (page: Page, name: string | RegExp) => button(page, name).click();
const says = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
const titled = (page: Page, name: string) =>
  expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const seed = (service: FakeService, change: (definition: Definition) => void = () => {}, id = ID) => {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'auto', text: 'Bilan' };
  definition.parameters.period = { kind: 'year', year: 2024 };
  change(definition);
  return service.seed(id, definition);
};
const written = (id: string, slot: SlotId, words: string, order = 0, times = 1): Block => ({
  ...{ id, mode: 'locked', alt: null, group: null, type: 'text', role: 'body' },
  text: [{ kind: 'body', align: 'left', runs: Array(times).fill({ text: words }) }],
  placement: { mode: 'grid', slot, order, span: slot === 'footer' ? { cols: 12, rows: 1 } : null },
});
async function enter(page: Page, path: string) {
  await page.goto(path);
  await signIn(page);
}
/** Sends now what waits. */
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
/** A list of the settings, by the end of its name, which starts with what is chosen. */
const openList = (page: Page, name: string) =>
  settings(page)
    .getByRole('combobox', { name: new RegExp(`(^| )${name}$`) })
    .click();
async function choose(page: Page, name: string, option: string) {
  await openList(page, name);
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}
/** Everything that the settings of the editor can offer: two indicators, references, and zonings with contours. */
function equip(portal: Portal) {
  const parts = { ...LOCATED, ...PARTS, entityFields: LOCATED.entityFields, dimensions: LOCATED.dimensions };
  portal.indicators = [LOCATED, parts];
  const zonings = [ZONES, SECTORS].map((zoning) => ({ ...zoning, hasShapes: true }));
  portal.settings = () => ({ zonings, projection: 3035 });
  portal.tables = {
    [REPAIRS.source.layerUrl]: repairsIn([
      ['Z01', 10],
      ['Z02', 20],
      ['Z03', 5],
      ['Z04', 12],
    ]),
    [ZONES.source.layerUrl]: drawn(ZONE_ROWS),
    [SECTORS.source.layerUrl]: drawn(SECTOR_ROWS),
  };
}
/** The catalogue of the service, with one entry of each kind. */
async function manage(context: BrowserContext, portal: Portal) {
  const catalogue = createFakeCatalogue();
  catalogue.seed('subject', { id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null });
  catalogue.seed('indicator', REPAIRS);
  // What the service can no longer read.
  for (const kind of ['subject', 'indicator'] as const)
    catalogue.rows.push({ kind, id: 'broken', version: 4, retired: false, content: {} });
  portal.settings = () => ({ rights: catalogue.rights, subjects: catalogue.offered('subject') });
  await context.route('**/api/catalogue/**', async (route) => {
    const request = route.request();
    const body = request.postData();
    const response = await catalogue.fetch(request.url(), {
      method: request.method(),
      ...(body ? { body } : {}),
    });
    await route.fulfill({ status: response.status, json: await response.json() });
  });
  return catalogue;
}

type Stage = { page: Page; context: BrowserContext; portal: Portal; service: FakeService };
/**
 * Every screen, and its states. A new screen adds its line: the path as App.tsx writes it, a name, and the way
 * through its states, with `check` at each of them.
 */
const SCREENS: readonly (readonly [path: string, name: string, visit: (stage: Stage) => Promise<void>])[] = [
  [
    'CALLBACK',
    'the sign-in',
    async ({ page, portal }) => {
      portal.down.service = true;
      await page.goto('/');
      await says(page, /ne répond pas/);
      await check(page, 'the service is silent');
      portal.down.service = false;
      await press(page, 'Réessayer');
      await titled(page, 'Connexion');
      await check(page, 'signed out');
      portal.oauth.options.failure = 'refused';
      await signIn(page);
      await says(page, 'Le Portal a refusé la connexion.');
      await check(page, 'refused');
    },
  ],
  [
    '/',
    'what is on its way',
    async ({ page, context, portal, service }) => {
      const held = Promise.withResolvers<'served'>();
      portal.before = ({ pathname }) => (pathname === '/api/config' ? held.promise : undefined);
      await page.goto('/');
      await says(page, 'Chargement…');
      await check(page, 'the application');
      held.resolve('served');
      const list = Promise.withResolvers<'served'>();
      service.fate = () => list.promise;
      await signIn(page);
      await titled(page, 'Bibliothèque');
      await says(page, 'Chargement…');
      await check(page, 'the library');
      seed(service);
      await page.goto(EDITOR);
      await says(page, 'Ouverture…');
      await check(page, 'the editor');
      list.resolve('served');
      await manage(context, portal);
      const entries = Promise.withResolvers<void>();
      await context.route('**/api/catalogue/**', async (route) => {
        await entries.promise;
        await route.fallback();
      });
      await page.goto('/admin');
      await expect(page.getByRole('tab').first()).toBeVisible();
      await says(page, 'Chargement…');
      await check(page, 'the administration');
      entries.resolve();
      await expect(page.getByRole('list', { name: 'Sujets' })).toBeVisible();
    },
  ],
  [
    '/new',
    'the creation',
    async ({ page, portal }) => {
      await enter(page, '/new');
      await says(page, /^Aucun sujet/);
      await check(page, 'no subject');
      openWorkshop(portal);
      await page.reload();
      await titled(page, 'Ce que vous voulez montrer');
      await check(page, 'the subjects');
      await page.getByRole('link', { name: /Atelier vélo/ }).click();
      await titled(page, 'Où et quand');
      await check(page, 'the place');
      await press(page, 'Suivant');
      await titled(page, 'Sur quel support');
      await check(page, 'the formats');
      await page.getByRole('link', { name: 'Suivant' }).click();
      await says(page, '4 points de départ sont prêts.');
      await check(page, 'the pages');
      portal.down.layers = true;
      await page.reload();
      await says(page, /^Non disponible/);
      await check(page, 'without the figures');
    },
  ],
  [
    '/',
    'the library',
    async ({ page, context, portal, service }) => {
      await enter(page, '/');
      await says(page, /^Aucune infographie/);
      await check(page, 'empty');
      await manage(context, portal);
      const title = `Bilan ${'interminable'.repeat(12)}`;
      seed(service, (definition) => {
        definition.title.text = title;
      });
      await page.reload();
      await expect(button(page, /^Supprimer/)).toBeVisible();
      await check(page, 'full');
      await press(page, /^Supprimer/);
      await says(page, /déplacée dans la corbeille\.$/);
      await check(page, 'after a removal');
      for (let i = 10; i < 61; i++) seed(service, undefined, ID.replace(/01$/, `${i}`));
      await page.reload();
      await expect(button(page, 'Afficher la suite')).toBeVisible();
      await check(page, 'with more to show', { walks: false });
      service.fate = () => 'unreachable';
      await page.reload();
      await expect(page.getByRole('alert')).toBeVisible();
      await check(page, 'the service is silent');
    },
  ],
  [
    '/e/:id',
    'the editor, the settings of the page and of a figure',
    async ({ page, portal, service }) => {
      equip(portal);
      seed(service);
      await enter(page, EDITOR);
      await says(page, 'La page est vide.');
      await expect(page.getByRole('radiogroup', { name: 'Habillage' })).toBeVisible();
      await check(page, 'empty, with the templates, the formats, the densities and the looks');
      await page.getByRole('radio', { name: 'Panorama', exact: true }).click();
      await choose(page, 'Territoire', 'Un territoire choisi');
      await choose(page, 'Découpage', 'Zone');
      await page.getByRole('combobox', { name: 'Zone' }).press('ArrowDown');
      await expect(listbox(page)).toBeVisible();
      // The open list hides the rest from a screen reader, and its field keeps the focus. axe refuses what is hidden and
      // could take the focus: what counts is that nothing hidden takes it, in both directions.
      const except = ['aria-hidden-focus'];
      await check(page, 'the open list of the territories', { walks: false, except });
      await page.evaluate(() => {
        const taken: boolean[] = [];
        Object.assign(window, { taken });
        addEventListener('focusin', ({ target }) => {
          taken.push((target as Element).closest('[aria-hidden="true"]') !== null);
        });
      });
      const taken = () => page.evaluate(() => (window as unknown as { taken: boolean[] }).taken);
      const territory = page.getByRole('combobox', { name: 'Zone' });
      await page.keyboard.press('Tab');
      await expect(listbox(page)).toHaveCount(0);
      await territory.press('ArrowDown');
      await expect(listbox(page)).toBeVisible();
      await page.keyboard.press('Shift+Tab');
      await expect(listbox(page)).toHaveCount(0);
      const seen = await taken();
      expect(seen).toContain(false);
      expect(seen).not.toContain(true);
      await territory.press('ArrowDown');
      await listbox(page).getByRole('option', { name: 'Émeraude' }).click();
      await press(page, 'Chiffre clé');
      await expect(page.getByRole('img', { name: /^Réparations : 20/ })).toBeVisible();
      await field(page, 'Libellé').fill('x'.repeat(201));
      await says(page, '200 caractères au plus.');
      await check(page, 'the settings of a figure, with an error');
      await press(page, 'Titre');
      await expect(field(page, 'Texte')).toBeFocused();
      await page.keyboard.type('Bilan');
      await check(page, 'a text being written, on a page with a template');
      portal.oauth.accessTokens.clear();
      portal.oauth.options.failure = 'refused';
      await press(page, 'Sous-titre');
      await online(page);
      await expect(page.getByRole('alert')).toContainText('Votre session a expiré');
      await check(page, 'a lost session');
    },
  ],
  [
    '/e/:id',
    'the editor, the settings of a chart',
    async ({ page, portal, service }) => {
      equip(portal);
      seed(service);
      await enter(page, EDITOR);
      await press(page, 'Graphique');
      await expect(button(page, 'Qui est devant ?')).toBeVisible();
      await check(page, 'the choice of a question');
      await press(page, 'Qui est devant ?');
      await expect(page.getByRole('img', { name: /^Graphique en barres/ })).toBeVisible();
      await settings(page).getByText('Autres formes', { exact: true }).click();
      await settings(page).getByText('Formes impossibles avec ces données', { exact: true }).click();
      await check(page, 'every form, the refused ones too');
      // The checks went through the page: what is selected may have changed.
      await press(page, 'Bloc graphique');
      await choose(page, 'Second regroupement', 'Issue');
      await expect(settings(page).getByText('Un petit graphique par série')).toBeVisible();
      await press(page, 'Ajouter un commentaire');
      await field(page, 'Texte du repère').fill('');
      await says(page, 'Écrivez un texte.');
      await press(page, 'Ajouter une zone');
      await field(page, 'De').fill('99');
      await says(page, 'La première valeur doit être la plus petite.');
      await check(page, 'two groupings, a mark and the form of another, with errors');
      await press(page, 'Bloc graphique');
      await openList(page, 'Regroupement');
      await expect(listbox(page)).toBeVisible();
      await check(page, 'an open list', { walks: false });
      await page.keyboard.press('Escape');
      await press(page, 'Graphique');
      await press(page, 'Où ?');
      await expect(page.getByRole('img', { name: /^Carte schématique/ })).toBeVisible();
      await check(page, 'the settings of a map');
      await press(page, 'Graphique');
      await press(page, 'Le détail');
      await expect(page.getByRole('img', { name: /^Tableau/ })).toBeVisible();
      await settings(page).getByRole('checkbox', { name: 'Flèches d’évolution' }).check();
      await says(page, 'Les flèches demandent une comparaison.');
      await check(page, 'the settings of a table');
    },
  ],
  [
    '/e/:id',
    'the export',
    async ({ page, portal, service }) => {
      equip(portal);
      seed(service, (definition) => {
        // More than a whole page.
        const words = 'Les ateliers ont rendu les objets réparés dans la semaine. '.repeat(4);
        pageOf(definition).blocks = [
          written('long', 'main', words, 0, 60),
          written('note', 'side', 'À noter'),
        ];
      });
      const routes: Route[] = [];
      await page.route('**/api/definitions/*/exports', (route) => void routes.push(route));
      await enter(page, EDITOR);
      await expect(page.locator('[data-frame="long"]')).toBeVisible();
      await press(page, 'Exporter…');
      const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
      const start = dialog.getByRole('button', { name: 'Exporter', exact: true });
      await expect(dialog).toContainText('À corriger avant l’export');
      await start.click();
      await says(page, /^Export non lancé/);
      await check(page, 'refused, with what to correct');
      await dialog.getByRole('combobox', { name: /Fichier$/ }).click();
      await check(page, 'the list of the files', { walks: false });
      await listbox(page)
        .getByRole('option', { name: /imprimeur/ })
        .click();
      await says(page, /^Avec fond perdu/);
      await page.locator('[data-frame="long"]').press('Delete');
      await expect(dialog).not.toContainText('À corriger avant l’export');
      await start.click();
      await expect.poll(() => routes.length).toBe(1);
      await says(page, /^Temps écoulé/);
      await check(page, 'on its way, for a printer');
      await routes[0]?.fulfill({ status: 503, json: { error: 'unavailable' } });
      await expect(dialog.getByRole('alert')).toBeVisible();
      await check(page, 'failed');
      await start.click();
      await expect.poll(() => routes.length).toBe(2);
      await routes[1]?.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
      await says(page, /^Le téléchargement/);
      await check(page, 'done');
    },
  ],
  [
    '/e/:id',
    'the actions and the versions',
    async ({ page, service }) => {
      seed(service, (definition) => {
        pageOf(definition).blocks = [written('first', 'main', 'Une ligne')];
      });
      await enter(page, EDITOR);
      await press(page, 'Actions');
      await expect(page.getByRole('menuitem', { name: 'Versions' })).toBeVisible();
      await check(page, 'the open menu', { walks: false });
      await page.getByRole('menuitem', { name: 'Versions' }).click();
      await says(page, /^Aucune version/);
      await press(page, 'Nommer cette version');
      await says(page, 'Donnez un nom à cette version.');
      await check(page, 'no version, with an error');
      await field(page, 'Nom de la version').fill('Validée');
      await press(page, 'Nommer cette version');
      await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(1);
      await check(page, 'one version');
      await press(page, /^Comparer la version/);
      await expect(page.getByRole('figure', { name: 'Page actuelle' })).toBeVisible();
      await check(page, 'two versions compared');
    },
  ],
  [
    '/e/:id',
    'the editor when something is gone or has no place',
    async ({ page, portal, service }) => {
      equip(portal);
      portal.indicators = [{ ...LOCATED, version: 2 }];
      portal.versions = [{ content: LOCATED, retired: false }];
      seed(service, (definition) => {
        definition.template.ref = 'gone@4';
        definition.parameters.theme = 'gone@4';
        pageOf(definition).blocks = [
          { ...dataBlock('kpi', 'figure', LOCATED), placement: written('', 'main', '').placement },
          written('first', 'footer', 'Une ligne'),
          written('lost', 'footer', 'Une autre', 1),
        ];
      });
      const PANEL = /\/assets\/PagePanel-.*\.js/;
      await page.route(PANEL, (route) => route.abort());
      await enter(page, EDITOR);
      await says(page, 'Les réglages de la page n’ont pas pu être chargés.');
      await check(page, 'the settings did not load');
      await page.unroute(PANEL);
      await page.reload();
      await expect(page.getByRole('radiogroup', { name: 'Habillage' })).toBeVisible();
      await says(page, /^L’habillage de cette infographie n’est plus disponible/);
      await says(page, /^Le gabarit de cette infographie n’est plus disponible/);
      await says(page, 'Un bloc n’a pas de place sur cette page');
      await press(page, 'Bloc chiffre clé');
      await says(page, 'Une version plus récente existe.');
      await check(page, 'a template, a look, a version and a place');
    },
  ],
  [
    '/e/:id',
    'the editor when something fails',
    async ({ page, portal, service }) => {
      equip(portal);
      seed(service);
      await enter(page, EDITOR);
      portal.down.layers = true;
      await press(page, 'Chiffre clé');
      await says(page, /Le serveur de données ne répond pas\./);
      await check(page, 'the data are silent');
      service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'Changé ailleurs' }]);
      await press(page, 'Chiffre clé');
      await online(page);
      await says(page, /^Ouverte dans un autre onglet/);
      await check(page, 'read only, with changes that wait');
      await page.reload();
      await expect(page.getByRole('alert')).toContainText('modifiée ailleurs');
      await check(page, 'a conflict');
      await press(page, 'Choisir la version à garder');
      await expect(page.getByRole('dialog', { name: 'Quelle version garder ?' })).toBeVisible();
      await check(page, 'the choice of a version');
      service.definitions.clear();
      await page.reload();
      await expect(page.getByRole('alert')).toContainText('supprimée ailleurs');
      await check(page, 'removed elsewhere, with changes kept here');
      await page.goto(EDITOR.replace(/1$/, '2'));
      await expect(page.getByRole('alert')).toContainText('n’existe pas, ou plus');
      await check(page, 'an infographic that does not exist');
    },
  ],
  [
    '/admin',
    'the administration, each tab',
    async ({ page, context, portal }) => {
      const catalogue = await manage(context, portal);
      await enter(page, '/admin');
      const tabs = page.getByRole('tab');
      await expect(tabs.first()).toBeVisible();
      for (const tab of await tabs.all()) {
        const name = await tab.innerText();
        await tab.click();
        await expect(page.getByRole('list', { name })).toBeVisible();
        await says(page, 'MapStudio ne peut pas lire cette version.');
        await press(page, /^Retirer « (Atelier|Réparations) »/);
        await says(page, /est retiré/);
        await check(page, `${name}, one retired and one that cannot be read`);
        await press(page, /^Créer/);
        await expect(page.getByRole('heading', { level: 2 })).toBeFocused();
        await press(page, /^(Publier|Essayer)/);
        await says(page, 'Remplissez ce champ.');
        await check(page, `${name}, a form with its errors`);
        await field(page, 'Nom').fill('Vélos');
        await press(page, 'Fermer sans publier');
        await expect(page.getByRole('dialog', { name: 'Quitter sans publier ?' })).toBeVisible();
        await check(page, `${name}, before leaving`);
        await press(page, 'Quitter sans publier');
      }
      catalogue.rights = [];
      await page.reload();
      await titled(page, 'Vous n’avez pas accès à cet écran');
      await check(page, 'without a right');
    },
  ],
  [
    '/admin',
    'the administration, the versions and what fails',
    async ({ page, context, portal }) => {
      const catalogue = await manage(context, portal);
      // The trial reads the last whole month.
      const { source, date } = REPAIRS;
      const row = { OBJECTID: 1, zone_code: 'Z01', outcome: 'fixed', parts: 1, wait_min: 5 };
      portal.tables[source.layerUrl] = [{ ...row, [date?.field ?? '']: Date.UTC(2025, 11, 5) }];
      await enter(page, '/admin');
      await page.getByRole('tab', { name: 'Indicateurs' }).click();
      await press(page, 'Modifier « Réparations »');
      await press(page, 'Essayer l’indicateur');
      await says(page, /^Essai terminé/);
      await check(page, 'an indicator, after its trial');
      await page.getByRole('tab', { name: 'Sujets' }).click();
      const elsewhere = (version: number, name: string) =>
        catalogue.seed('subject', { id: 'workshop', version, name, description: 'Tous.', icon: null });
      elsewhere(2, 'Ateliers');
      await page.reload();
      await press(page, 'Modifier « Ateliers »');
      await says(page, /^Changé depuis la version 1/);
      await field(page, 'Nom').fill('Ma saisie');
      elsewhere(3, 'Ailleurs');
      await press(page, 'Publier la version 3');
      await says(page, /^Quelqu’un a publié la version 3 pendant votre saisie/);
      await check(page, 'versions compared, and one published elsewhere');
      portal.oauth.accessTokens.clear();
      portal.oauth.options.failure = 'refused';
      await context.unroute('**/api/catalogue/**');
      await context.route('**/api/catalogue/**', (route) =>
        route.fulfill({ status: 401, json: { error: 'unauthenticated' } }),
      );
      await press(page, /^Publier/);
      await says(page, /^Votre session a expiré/);
      await check(page, 'a lost session');
    },
  ],
  [
    '/refresh',
    'what is to refresh',
    async ({ page, service }) => {
      await enter(page, '/refresh');
      await says(page, 'Rien à actualiser pour le moment.');
      await check(page, 'nothing is due');
      seed(service);
      service.refreshes.push({
        ...{ id: ID, title: 'Bilan', every: 'month', lastEdition: null, isRolling: true },
      });
      await page.reload();
      await says(page, /^Aucune édition avant celle-ci/);
      await check(page, 'a first draft');
    },
  ],
  [
    '/a-propos',
    'the page about the application',
    async ({ page }) => {
      await page.goto('/a-propos');
      await titled(page, 'À propos de MapStudio');
      await check(page, 'read');
    },
  ],
  [
    '*',
    'an unknown page',
    async ({ page }) => {
      await enter(page, '/unknown/address');
      await titled(page, 'Page introuvable');
      await check(page, 'unknown');
    },
  ],
  [
    '/s/:id',
    'the board of a series',
    async ({ page, context, portal, service }) => {
      const series = await simulateSeries(context, portal, await simulateJobs(context, portal));
      portal.settings = () => ({ jobs: true });
      const problems = [{ block: '', kind: 'other-entity', detail: '' }];
      series.board.items = [
        ...[ready(1, 'Ambre'), { ...ready(2, 'Bleuet'), state: 'review' as const, problems }],
        ...[waiting(3, 'Cobalt'), { ...waiting(4, 'Doré'), state: 'failed' as const }],
      ];
      for (const n of [1, 2]) seed(service, () => {}, madeId(n));
      await enter(page, `/s/${SERIES}`);
      await expect(page.getByRole('img', { name: 'Bleuet, à revoir' })).toBeVisible();
      await check(page, 'its pages');
      await press(page, 'Tout choisir');
      await press(page, 'Exporter la sélection');
      await says(page, /^Il vous reste 30 exports/);
      await check(page, 'the export');
      await page.goto('/s/30000000-0000-4000-8000-000000000009');
      await says(page, /^Cette planche n’existe pas/);
      await check(page, 'gone');
    },
  ],
  [
    '/render',
    'the page to print',
    async ({ page }) => {
      await page.goto('/render');
      await expect(page.getByRole('main')).toBeAttached();
      await check(page, 'nothing to print yet');
    },
  ],
];

test('every route has its line', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const routes = [...app.matchAll(/<Route(?=[\s>])([^>]*)>/g)].map(
    ([, props = '']) => /path=["{]([^"}]+)["}]/.exec(props)?.[1] ?? '*',
  );
  expect(routes.length).toBeGreaterThan(5);
  const covered = SCREENS.map(([path]) => path);
  expect(routes.filter((path) => !covered.includes(path))).toEqual([]);
});
for (const [path, name, visit] of SCREENS)
  test(`${name} (${path})`, ({ page, context, portal, service }) =>
    visit({ page, context, portal, service }));

test('the buttons of the editor keep their place when the page comes: a press is not lost', async ({
  page,
  service,
}) => {
  seed(service);
  const held = Promise.withResolvers<void>();
  // The page waits for its fonts.
  await page.route('**/*.woff2', async (route) => {
    await held.promise;
    await route.fallback();
  });
  await enter(page, EDITOR);
  const sheet = page.getByRole('region', { name: 'Page', exact: true });
  const top = async () => (await button(page, 'Texte').boundingBox())?.y;
  await expect(button(page, 'Texte')).toBeVisible();
  await expect(sheet).toHaveCount(0);
  const before = await top();
  held.resolve();
  await expect(sheet).toBeVisible();
  expect(await top()).toBeCloseTo(before ?? 0, 0);
});
