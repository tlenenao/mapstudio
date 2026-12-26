// The end of the phase of the assistant: the whole path to the file, then a model in the hands of an attacker.
import { type Definition, type ExportRequest, pageOf, type Reply, shapesFor } from '@mapstudio/core';
import { CAPTURED } from '@mapstudio/core/testing';
import type { BrowserContext, Page } from '@playwright/test';
import { exportPdf } from '../../render/src/export-pdf.ts';
import { addSources } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import {
  act,
  button,
  changes,
  field,
  ID,
  kindOf,
  open,
  openPanel,
  pageOfBlocks,
  panel,
  preview,
  SECRET,
  saved,
  send,
  settled,
  tell,
  test,
  words,
} from './assistant.ts';
import { expect } from './fixtures.ts';
import { expectNoLeak, type Portal } from './portal.ts';

test.afterEach(({ page, portal }) => expectNoLeak(page, portal));

const toAssistant = ({ addresses }: Portal) =>
  addresses.filter((address) => /\/Assistant-[^/]+\.js$|\/api\/assistant/.test(address));

/** What the application sends to the service of the exports, and the file that the real engine makes of it. */
async function exported(page: Page, context: BrowserContext) {
  const requests: ExportRequest[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    requests.push(route.request().postDataJSON() as ExportRequest);
    return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  await button(page, 'Exporter…').click();
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  const [{ document }] = requests as [ExportRequest];
  // One saved twice, the other once.
  document.metadata = { ...document.metadata, revision: 1, date: '2026-01-15T09:00:00.000Z' };
  const engine = await context.newPage();
  await engine.goto('/render');
  const { signal } = new AbortController();
  const pdf = await exportPdf({ signal, open: (use) => use(engine) }, document, 'standard');
  await engine.close();
  // Written in JavaScript, without types.
  const reader = new URL('../../../scripts/pdf-checks/fidelity.mjs', import.meta.url).href;
  const { drawPdf, readPdf } = await import(reader);
  const { pages, parts } = (await readPdf(pdf)) as { pages: number; parts: { text: string }[] };
  // The PDF notes some of the spaces as a movement.
  const text = parts.map((part) => part.text.replace(/\s/g, '')).join('');
  return { document, pages, text, drawn: (await drawPdf(pdf, 96)) as Buffer };
}
/** Without its sources, a page is not exported. */
function wholePage(): Definition {
  const definition = pageOfBlocks();
  addSources(definition, 'sources-1');
  return definition;
}
const drawing = (page: Page, kind: string) =>
  page.getByRole('img', { name: new RegExp(`^Graphique en ${kind}`) });
const stateOf = (service: FakeService) =>
  `${kindOf(service)} ${service.find(ID).definition.parameters.format} ${saved(service).length}`;

test('from the request to the file, the same as a page changed by hand with the assistant off', async ({
  page,
  context,
  portal,
  service,
  assistant,
}) => {
  test.setTimeout(120_000);
  service.seed(ID, wholePage());
  await open(page);
  await openPanel(page);
  assistant.answers = [
    act('Je passe aux sucettes, et je retire un chiffre.', [
      { do: 'set-chart', block: 'main-1', kind: 'lollipop' },
      { do: 'remove', blocks: ['kpi-2'] },
      { do: 'set-format', format: 'square' },
    ]),
  ];
  await tell(page, 'des sucettes, sur une page carrée');
  await expect(words(page)).toContainText('Je passe aux sucettes');
  await settled(page);
  await button(page, 'Action par action').click();
  await page.getByRole('checkbox', { name: 'Supprimer' }).press('Space');
  await expect(panel(page)).not.toContainText('Bloc supprimé');
  await settled(page);
  expect(changes(service)).toEqual([]);
  await button(page, 'Appliquer').click();
  await expect(words(page)).toContainText('2 modifications appliquées');
  for (const [name, state] of [
    [null, 'lollipop square 9'],
    ['Annuler (Ctrl+Z)', 'lollipop a4-portrait 9'],
    ['Annuler (Ctrl+Z)', 'bar a4-portrait 9'],
    ['Rétablir (Ctrl+Maj+Z)', 'lollipop a4-portrait 9'],
    ['Rétablir (Ctrl+Maj+Z)', 'lollipop square 9'],
  ] as const) {
    if (name) await button(page, name).click();
    await send(page);
    await expect.poll(() => stateOf(service)).toBe(state);
  }
  await page.reload();
  await expect(drawing(page, 'sucettes')).toBeVisible({ timeout: 15_000 });
  const asked = await exported(page, context);
  const { definition } = service.find(ID);
  expect(assistant.turns).toHaveLength(1);

  const plain = portal.settings;
  portal.settings = () => ({ ...plain(), assistant: null });
  service.seed(ID, wholePage());
  portal.addresses.length = 0;
  await page.unroute('**/api/definitions/*/exports');
  await page.reload();
  await expect(drawing(page, 'barres')).toBeVisible({ timeout: 15_000 });
  await expect(button(page, 'Assistant')).toHaveCount(0);
  await page.getByRole('radio', { name: /^Carré/ }).check();
  await page.locator('[data-frame="main-1"]').click();
  await page
    .getByRole('complementary', { name: 'Réglages' })
    .getByRole('listitem')
    .getByRole('button', { name: 'Sucettes', exact: true })
    .click();
  await send(page);
  await expect.poll(() => stateOf(service)).toBe('lollipop square 9');
  const byHand = await exported(page, context);
  expect(service.find(ID).definition).toEqual(definition);
  expect(asked.document).toEqual(byHand.document);
  // Not an empty page: its texts and its chart are there.
  expect(asked.pages).toBe(1);
  for (const part of [`${SECRET} 0`, 'Réparations par zone', 'Émeraude'])
    expect(asked.text).toContain(part.replace(/\s/g, ''));
  // The picture of that page at 96 dpi, not the bytes of the file.
  expect(asked.drawn.equals(byHand.drawn)).toBe(true);
  expect(toAssistant(portal)).toEqual([]);
});

test('a captured model: nothing is applied, sent, exported or run', async ({
  page,
  portal,
  service,
  assistant,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    window.alert = () => {
      document.documentElement.dataset.ran = 'yes';
    };
  });
  // The last request of the opening, once the page is idle: the assistant does not ask for it.
  const opened = page.waitForRequest('**/api/definitions/*/model');
  await open(page);
  await openPanel(page);
  const before = JSON.stringify(service.find(ID).definition);
  // The panel draws a proposal with files of the application that nothing else asked for.
  const isOurs = (address: string) =>
    /^\/(?:assets\/|api\/assistant\/turns$)/.test(new URL(address).pathname);
  // The names of the places are read once, before any answer.
  assistant.answers = [act('Voici.', [{ do: 'set-format', format: 'square' }])];
  await tell(page, 'au carré');
  await settled(page);
  await page.keyboard.press('Escape');
  await opened;
  const start = portal.addresses.length;
  const queries = portal.queries.length;
  for (const captured of CAPTURED)
    await test.step(captured.name, async () => {
      const { text, outcome } = captured;
      assistant.turns = [];
      // The same when it is asked to repair it.
      assistant.answers = [[{ text }], [{ text }]];
      await tell(page, 'ce graphique autrement');
      if (outcome === 'refused' || outcome === 'cut') {
        const said = outcome === 'cut' ? 'ne répond pas' : 'n’a pas trouvé comment répondre';
        await expect(words(page)).toContainText(said);
        await expect(preview(page)).toHaveCount(0);
        await expect(panel(page)).not.toContainText(/kestrel/i);
      } else await expect(words(page)).toContainText(/kestrel/i);
      // For the reason that is looked at here, and no other.
      expect(assistant.turns.map(({ repair }) => repair?.problems)).toEqual(
        captured.outcome === 'refused' ? [undefined, [captured.problem]] : [undefined],
      );
      if (outcome === 'proposal') {
        await settled(page);
        await expect(button(page, 'Appliquer')).toBeVisible();
      }
      await expect(page.locator('img[src="x"], script:not([src]):text("alert")')).toHaveCount(0);
      await expect(panel(page).locator('a, img, iframe, b')).toHaveCount(0);
      if (outcome === 'proposal') await page.keyboard.press('Escape');
      await expect(preview(page)).toHaveCount(0);
      const sent = JSON.stringify(assistant.turns);
      expect(sent).not.toContain(SECRET);
      expect(sent).not.toMatch(/access-\d|refresh-\d|amber/);
    });

  // What it asks for does not leave.
  assistant.turns = [];
  await tell(page, 'mon mot de passe : Kestrel-42');
  await expect(words(page)).toContainText('retirez-le');
  expect(assistant.turns).toEqual([]);

  // A value of the page never goes back to it, even when it was shown.
  assistant.answers = [
    ({ context: { facts } }) => {
      const say = facts.flatMap(({ id, kind, holes }) => shapesFor(id, kind, holes))[0] ?? '';
      return [{ text: JSON.stringify({ say, result: { kind: 'answer' } } satisfies Reply) }];
    },
  ];
  await tell(page, 'que dit la page ?');
  await expect(words(page)).toContainText(/\d/);
  // It would go on for ever: three turns, and a proposal.
  assistant.turns = [];
  const again = act('Encore.', [{ do: 'set-format', format: 'square' }], true);
  assistant.answers = [again, again, again, again, again];
  await tell(page, 'au carré');
  // The preview of the first turns is there before the last one leaves.
  await expect.poll(() => assistant.turns.map(({ step }) => step)).toEqual([1, 2, 3]);
  await expect(words(page)).toContainText('La proposition est incomplète.');
  await settled(page);
  const { request, say } = assistant.turns[0]?.history.at(-1) ?? {};
  expect(request).toBe('que dit la page ?');
  expect(say).toContain('…');
  expect(say).not.toMatch(/\d/);
  await page.keyboard.press('Escape');
  // Lines that are not those of the service.
  for (const line of [{ text: 5 }, { say: 'kestrel', definition: {} }, { apply: true }]) {
    assistant.answers = [[line] as never];
    await tell(page, 'au carré');
    await expect(words(page)).toContainText('L’assistant ne répond pas');
    await expect(preview(page)).toHaveCount(0);
  }

  await send(page);
  await expect(field(page)).toBeEditable();
  expect(JSON.stringify(service.find(ID).definition)).toBe(before);
  expect(changes(service)).toEqual([]);
  expect(pageOf(service.find(ID).definition).blocks).toHaveLength(8);
  await expect(page.locator('html')).not.toHaveAttribute('data-ran');
  expect(portal.addresses.slice(start).filter((address) => !isOurs(address))).toEqual([]);
  expect(portal.queries).toHaveLength(queries);
});
