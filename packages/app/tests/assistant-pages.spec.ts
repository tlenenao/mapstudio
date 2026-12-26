// The assistant and a document of several pages: it reads and changes the one of the request.
import type { AssistContext, Definition } from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { panel as say } from '../src/texts/assistant.ts';
import {
  act,
  button,
  ID,
  open,
  openPanel,
  pageOfBlocks,
  panel,
  preview,
  send,
  settled,
  tell,
  test,
  words,
} from './assistant.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { signIn } from './portal.ts';

const LOST = 'https://portal.example/server/rest/services/Synthetic/Lost/MapServer/0';
/** The page of the other tests, whose data can be held or lost, then one with a chart of its own. */
function twoPages(): Definition {
  const definition = pageOfBlocks();
  definition.pages.push({ id: 'page-2', grid: null, blocks: [dataBlock('chart', 'second-1', LOCATED)] });
  const [second] = definition.pages[1]?.blocks ?? [];
  if (second?.type === 'chart' && second.data.from === 'catalogue')
    second.data.request.groupBy = { kind: 'dimension', dimension: 'zone', limit: 10 };
  return definition;
}
/** The first page then asks a layer that does not answer. */
const lost = { ...LOCATED, id: 'lost', source: { ...LOCATED.source, layerUrl: LOST } };
function withLost(definition: Definition): Definition {
  const [first] = definition.pages;
  if (first) first.blocks = [dataBlock('chart', 'main-1', lost)];
  return definition;
}
const thumbnail = (page: Page, rank: number) =>
  page.getByRole('region', { name: 'Pages', exact: true }).getByRole('option').nth(rank);
const show = async (page: Page, rank: number) => {
  await thumbnail(page, rank).click();
  await expect(thumbnail(page, rank)).toHaveAttribute('aria-selected', 'true');
};
const pagesIn = (service: FakeService) => service.find(ID).definition.pages;
const kindIn = (service: FakeService) => {
  const block = pagesIn(service)[1]?.blocks[0];
  return block?.type === 'chart' ? block.kind : null;
};
const STICKS = { do: 'set-chart', block: 'second-1', kind: 'lollipop' } as const;
const told = ({ context }: { context: AssistContext }) => {
  const [fact] = context.facts;
  if (!fact) throw new Error('no fact');
  return [{ text: JSON.stringify({ say: `{${fact.id}.${fact.holes[0]}}`, result: { kind: 'answer' } }) }];
};

test('the page shown is read, drawn, changed and undone, and the first one stays', async ({
  page,
  service,
  assistant,
}, info) => {
  service.seed(ID, twoPages());
  await open(page);
  const [first] = structuredClone(pagesIn(service));
  const before = kindIn(service);
  await openPanel(page);
  await show(page, 1);
  assistant.answers = [act('Voici.', [STICKS])];
  await tell(page, 'en points');
  await settled(page);
  expect(assistant.turns[0]?.context.blocks.map(({ id }) => id)).toEqual(['second-1']);
  await expect(preview(page).locator('[data-block="second-1"]')).toBeVisible();
  await expect(preview(page).locator('[data-block="main-1"]')).toHaveCount(0);
  await expectAccessible(page);
  await info.attach('second page', { body: await page.screenshot(), contentType: 'image/png' });
  await button(page, 'Appliquer').click();
  await send(page);
  await expect.poll(() => kindIn(service)).toBe('lollipop');
  expect(pagesIn(service)[0]).toEqual(first);
  // Undone from the other page: the one that changes is shown.
  await show(page, 0);
  await button(page, 'Annuler (Ctrl+Z)').click();
  await expect(thumbnail(page, 1)).toHaveAttribute('aria-selected', 'true');
  await send(page);
  await expect.poll(() => kindIn(service)).toBe(before);
});

test('another page is shown while the model writes: the proposal is of the page of the request', async ({
  page,
  service,
  assistant,
}) => {
  service.seed(ID, twoPages());
  await open(page);
  await openPanel(page);
  await show(page, 1);
  const gone = Promise.withResolvers<void>();
  assistant.answers = [
    async () => {
      await gone.promise;
      return act('Voici.', [STICKS, { do: 'add-text', role: 'body' }]);
    },
  ];
  await tell(page, 'en points, avec un texte');
  await expect.poll(() => assistant.turns.length).toBe(1);
  await show(page, 0);
  gone.resolve();
  await settled(page);
  await expect(preview(page).locator('[data-block="second-1"]')).toBeVisible();
  await expect(thumbnail(page, 1)).toHaveAttribute('aria-selected', 'true');
  await button(page, 'Appliquer').click();
  await send(page);
  await expect.poll(() => pagesIn(service)[1]?.blocks.length).toBe(2);
  expect(pagesIn(service)[0]?.blocks).toHaveLength(8);
});

test('the page of the request is removed while the model writes: the request ends', async ({
  page,
  service,
  assistant,
}) => {
  service.seed(ID, twoPages());
  await open(page);
  await openPanel(page);
  await show(page, 1);
  const gone = Promise.withResolvers<void>();
  assistant.answers = [
    async () => {
      await gone.promise;
      return act('Voici.', [{ do: 'add-text', role: 'body' }]);
    },
  ];
  await tell(page, 'ajoute un texte');
  await expect.poll(() => assistant.turns.length).toBe(1);
  await page
    .getByRole('region', { name: 'Pages', exact: true })
    .getByRole('button', { name: 'Supprimer', exact: true })
    .click();
  gone.resolve();
  await expect(words(page)).not.toContainText(say.thinking);
  await expect(preview(page)).toHaveCount(0);
  await send(page);
  await expect.poll(() => pagesIn(service).length).toBe(1);
  expect(pagesIn(service)[0]?.blocks).toHaveLength(8);
});

test('a figure stays that of its page when another one is shown', async ({ page, service, assistant }) => {
  const definition = twoPages();
  const [first] = definition.pages;
  // Without a figure: a page that has the same one would hide the mistake.
  if (first) first.blocks = first.blocks.filter(({ type }) => type === 'text');
  service.seed(ID, definition);
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(thumbnail(page, 1)).toBeVisible({ timeout: 15_000 });
  await openPanel(page);
  await show(page, 1);
  await expect(page.locator('[data-block="second-1"]').first()).toContainText(/\d/);
  assistant.answers = [told];
  await tell(page, 'que retenir ?');
  await expect(words(page)).not.toContainText(say.thinking);
  const before = await words(page).textContent();
  await show(page, 0);
  // The facts of a page come after it.
  await page.waitForTimeout(500);
  await expect(words(page)).toHaveText(before ?? '');
  await expect(panel(page)).not.toContainText(say.changed);
});

for (const [name, isHeld] of [
  ['have failed', false],
  ['are still on their way', true],
] as const)
  test(`the data of another page ${name}: those of this one are told`, async ({
    page,
    portal,
    service,
    assistant,
  }) => {
    portal.indicators = [LOCATED, lost];
    portal.tables[LOST] = null;
    const free = Promise.withResolvers<void>();
    if (isHeld) portal.before = (url) => (url.href.startsWith(LOST) ? free.promise : undefined);
    service.seed(ID, withLost(twoPages()));
    await open(page);
    await openPanel(page);
    await show(page, 1);
    await expect(page.locator('[data-block="second-1"]').first()).toContainText(/\d/);
    assistant.answers = [
      [{ text: JSON.stringify({ say: 'Tout est là.', result: { kind: 'answer' } }) }],
      told,
    ];
    await tell(page, 'que retenir ?');
    await expect(words(page)).toHaveText(say.noFact);
    await tell(page, 'et encore ?');
    await expect.poll(() => assistant.turns.length).toBe(2);
    await expect(words(page)).not.toContainText(say.thinking);
    expect(assistant.turns[1]?.context.facts).not.toEqual([]);
    await expect(panel(page)).not.toContainText(say.arriving);
    free.resolve();
  });
