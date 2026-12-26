import { newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED, repairsIn, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { addSources, dataBlock } from '../../src/blocks/data-blocks.ts';
import { test as served } from '../definitions.ts';
import { expect } from '../fixtures.ts';
import { type Jobs, running, simulateJobs } from '../jobs.ts';
import { signIn } from '../portal.ts';
import { type FakeSeries, madeId, ready, SERIES, simulateSeries, waiting } from '../series.ts';
import { calm, isTimed, listen, longestTask, measure, untilShown } from './measure.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const NAMES = Array.from({ length: 30 }, (_, i) => `Secteur ${i + 1}`);
const DIALOG = '[role="dialog"]';
const CARDS = '[role="grid"] [role="row"]';

function model(title: string) {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: title };
  definition.parameters.period = { kind: 'year', year: 2024 };
  const rect = { x: 15, y: 15, width: 80, height: 60 };
  const placement = { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 0 } as const;
  pageOf(definition).blocks.push({ ...dataBlock('kpi', 'total', LOCATED), placement });
  addSources(definition, 'sources');
  return definition;
}
const test = served.extend<{ jobs: Jobs; series: FakeSeries }>({
  // The polling must go on.
  fixedClock: false,
  jobs: async ({ context, portal, service }, use) => {
    portal.indicators = [LOCATED];
    portal.settings = () => ({ jobs: true, zonings: [ZONES] });
    const zones = NAMES.map((name, i) => {
      const code = `Z${String(i + 1).padStart(2, '0')}`;
      return { ...ZONE_ROWS[0], OBJECTID: i + 1, code, name };
    });
    portal.tables = {
      [LOCATED.source.layerUrl]: repairsIn([['Z01', 10]]),
      [ZONES.source.layerUrl]: zones as typeof ZONE_ROWS,
    };
    service.seed(ID, model('Vélos'));
    await use(await simulateJobs(context, portal));
  },
  series: async ({ context, portal, jobs }, use) => use(await simulateSeries(context, portal, jobs)),
});
test.setTimeout(isTimed ? 180_000 : 60_000);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const card = (page: Page, n: number) => page.locator(`${CARDS}[data-key="${n}"]`);
const pictures = (page: Page) => page.locator(`${CARDS} img`);
const agree = async (page: Page) => {
  const opening = page.context().waitForEvent('page');
  await button(page, 'Autoriser et lancer').click();
  await opening;
};

// The refusals, the keys and the quotas are tested by series.spec.ts.
test('P5 a series of 30 from the editor, and its board while the pages come', async ({
  page,
  jobs,
  series,
}) => {
  await listen(page);
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('main [data-block="total"] [role="img"]')).toBeVisible();
  await button(page, 'Actions').click();
  const create = page.getByRole('menuitem', { name: 'Créer une série…' });
  await expect(create).toBeVisible();
  await calm(page);
  await measure(page, 'P5 Create a series, to its dialog', 100, () =>
    untilShown(page, DIALOG, () => create.click()),
  );
  await expect(page.getByText('30 entités choisies sur 30 au plus.')).toBeVisible();
  await button(page, 'Continuer').click();
  await expect(button(page, 'Autoriser et lancer')).toBeEnabled();
  await calm(page);
  await measure(page, 'P5 Agree and start, to what is waited for', 100, () =>
    untilShown(page, `${DIALOG} a[target="_blank"]`, () => agree(page)),
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(jobs.plans).toMatchObject([{ kind: 'series', definition: ID, codes: { length: 30 } }]);

  series.board.items = NAMES.map((name, i) => waiting(i + 1, name));
  jobs.job = { ...running, done: 0, total: 30, series: SERIES };
  const link = page.getByRole('link', { name: 'Voir la planche' });
  await expect(link).toBeVisible();
  await calm(page);
  await measure(page, 'P5 Open the board of 30', 2000, () =>
    untilShown(page, `${CARDS}[data-key="30"]`, () => link.click()),
  );
  await expect(page.getByText('0 sur 30 infographies faites.')).toBeVisible();

  const come = async (count: number) => {
    series.board.items = NAMES.map((name, i) => (i < count ? ready : waiting)(i + 1, name));
    jobs.job = { ...running, done: count, total: 30, series: SERIES };
    await expect(pictures(page)).toHaveCount(count);
  };
  await calm(page);
  await measure(page, 'P5 The first 10 thumbnails come, longest task', 50, async () => {
    await come(10);
    await calm(page);
    return longestTask(page);
  });
  await measure(page, 'P5 Choose a page while the others come', 100, () =>
    untilShown(page, `${CARDS}[aria-selected="true"]`, () => card(page, 2).click()),
  );
  await calm(page);
  await measure(page, 'P5 The 20 others come, longest task', 50, async () => {
    await come(30);
    await calm(page);
    return longestTask(page);
  });
  // What was chosen, and where the person is, stay.
  await expect(page.getByText('1 infographie choisie')).toBeVisible();
  await expect(card(page, 2)).toBeFocused();
  await expect(page.getByText('30 sur 30 infographies faites.')).toBeVisible();
});

test('P5 a page made again, then the export of the selection', async ({ page, jobs, series, service }) => {
  series.board.items = NAMES.map((name, i) => ready(i + 1, name));
  series.board.items[29] = { ...waiting(30, 'Secteur 30'), state: 'failed', failure: 'source' };
  for (const n of [1, 30]) service.seed(madeId(n), model(`Vélos — Secteur ${n}`));
  const asked: string[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    asked.push(route.request().url().split('/').at(-2) as string);
    return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  await listen(page);
  await page.goto(`/s/${SERIES}`);
  await signIn(page);
  await expect(pictures(page)).toHaveCount(29);
  await calm(page);
  await measure(page, 'P5 Make a page again, to its dialog', 100, () =>
    untilShown(page, DIALOG, () => button(page, 'Relancer Secteur 30').click()),
  );
  await agree(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(series.retried).toEqual([30]);
  series.board.items[29] = ready(30, 'Secteur 30');
  jobs.end({ state: 'done', done: 1, total: 1 });
  await expect(pictures(page)).toHaveCount(30);

  for (const n of [1, 30]) await card(page, n).getByRole('checkbox').press('Space');
  await expect(page.getByText('2 infographies choisies')).toBeVisible();
  await calm(page);
  await measure(page, 'P5 Export the selection, to its dialog', 100, () =>
    untilShown(page, DIALOG, () => button(page, 'Exporter la sélection').click()),
  );
  await button(page, 'Exporter 2 fichiers').click();
  await expect(page.getByRole('dialog')).toContainText('Terminé : 2 sur 2 fichiers faits.', {
    timeout: 60_000,
  });
  expect(asked).toEqual([madeId(1), madeId(30)]);
});
