import { type AssistContext, type Block, pageOf, plainText, shapesFor } from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import { emptyText } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { panel as say } from '../src/texts/assistant.ts';
import {
  type Answer,
  act,
  button,
  field,
  ID,
  open,
  openPanel,
  pageOfBlocks,
  panel,
  preview,
  saved,
  send,
  settled,
  tell,
  test,
  words,
} from './assistant.ts';
import { expect, expectAccessible } from './fixtures.ts';

const WRITE = { do: 'write-text', block: 'title-1' } as const;
/** The shortest sentence that the model may copy for this page: a title has room for 90 characters. */
const sentenceIn = ({ facts }: AssistContext): string => {
  const [one] = facts
    .flatMap(({ id, kind, holes }) => shapesFor(id, kind, holes))
    .sort((a, b) => a.length - b.length);
  if (!one) throw new Error('no fact');
  return one;
};
const answer = (text: string): Answer => [
  { text: JSON.stringify({ say: text, result: { kind: 'answer' } }) },
];
const titleOf = (service: FakeService) => {
  const title = saved(service).find(({ id }) => id === 'title-1');
  return title?.type === 'text' ? { mode: title.mode, text: plainText(title.text) } : null;
};

test.beforeEach(({ service }) => {
  const definition = pageOfBlocks();
  // Written by the page, from its data.
  pageOf(definition).blocks.unshift({ ...emptyText('title', 'title-1'), mode: 'auto' } as Block);
  service.seed(ID, definition);
});

test('a title: a figure of the model is refused, that of the page is written, in one step', async ({
  page,
  assistant,
  service,
}, info) => {
  await open(page);
  await openPanel(page);
  assistant.answers = [
    act('Je réécris le titre.', [{ ...WRITE, text: 'Une part de 12 %' }]),
    ({ context }) => act('Je réécris le titre.', [{ ...WRITE, text: sentenceIn(context) }]),
  ];
  await tell(page, 'un titre plus court');
  await settled(page);
  await expect(panel(page)).toContainText(say.lasting);
  await expect(panel(page).getByRole('listitem')).not.toContainText(say.unproven);
  await expect(preview(page).locator('[data-block="title-1"]')).toContainText(/\d/);
  await expectAccessible(page);
  await info.attach('title', { body: await page.screenshot(), contentType: 'image/png' });
  expect(assistant.turns[1]?.repair?.problems).toEqual([{ code: 'figure', path: '/result/actions/0/text' }]);
  await button(page, 'Appliquer').click();
  await send(page);
  await expect.poll(() => titleOf(service)?.mode).toBe('locked');
  const { text } = titleOf(service) ?? { text: '' };
  expect(text).toMatch(/\d/);
  expect(text.length).toBeLessThanOrEqual(90);
  // No value left the browser.
  const [value = ''] = text.match(/\d+(?:,\d+)?/) ?? [];
  expect(JSON.stringify(assistant.turns.map(({ context }) => context.facts))).not.toContain(value);
  await button(page, 'Annuler (Ctrl+Z)').click();
  await send(page);
  await expect.poll(() => titleOf(service)).toEqual({ mode: 'auto', text: '' });
});

test('a question: a sentence of the page or ours, and nothing changes', async ({
  page,
  assistant,
  service,
}) => {
  await open(page);
  const before = JSON.stringify(service.find(ID).definition);
  await openPanel(page);
  assistant.answers = [({ context }) => answer(sentenceIn(context)), answer('Tout va pour le mieux.')];
  await tell(page, 'que faut-il retenir ?');
  await expect(words(page)).toContainText(/\d/);
  await expect(words(page)).not.toContainText(say.unproven);
  await expectAccessible(page);
  await tell(page, 'pourquoi ?');
  await expect(words(page)).toHaveText(say.noFact);
  await expect(preview(page)).toHaveCount(0);
  await send(page);
  expect(JSON.stringify(service.find(ID).definition)).toBe(before);
});

test('protected data: no fact leaves, and no sentence comes back', async ({ page, portal, assistant }) => {
  portal.indicators = [{ ...LOCATED, disclosureThreshold: 1000 }];
  await open(page);
  await openPanel(page);
  const text = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  assistant.answers = [answer(text), answer(text)];
  await tell(page, 'que faut-il retenir ?');
  await expect(words(page)).toContainText(say.failures['not-understood']);
  expect(assistant.turns.map(({ context }) => context.facts)).toEqual([[], []]);
  await expect(words(page)).not.toContainText(/\d/);
});

test('a text whose figure the same proposal changes cannot be applied', async ({ page, assistant }) => {
  await open(page);
  await openPanel(page);
  assistant.answers = [
    ({ context }) =>
      act('Je change la période et le titre.', [
        { do: 'set-period', target: 'page', period: { kind: 'year', year: 2023 } },
        { ...WRITE, text: sentenceIn(context) },
      ]),
  ];
  await tell(page, 'en 2023, avec un nouveau titre');
  await settled(page);
  await expect(panel(page)).toContainText(say.outdated);
  await expect(button(page, 'Appliquer')).toBeDisabled();
  await expectAccessible(page);
  await button(page, 'Action par action').click();
  await page.getByRole('checkbox', { name: 'Période de la page' }).press('Space');
  await expect(panel(page)).not.toContainText(say.outdated);
  await expect(button(page, 'Appliquer')).toBeEnabled();
  await button(page, 'Annuler').click();
  await expect(field(page)).toBeFocused();
});
