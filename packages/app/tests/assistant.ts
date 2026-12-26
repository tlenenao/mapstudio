import {
  type Block,
  type ChangeRequest,
  type Definition,
  newDefinition,
  pageOf,
  type Reply,
  type TurnEvent,
  type TurnRequest,
} from '@mapstudio/core';
import { LOCATED, repairsIn, SECTOR_ROWS, SECTORS, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { RECORDINGS } from '../../server/src/assistant/recordings.ts';
import { createSimulated } from '../../server/src/assistant/simulated.ts';
import { dataBlock, emptyText } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { expect } from './fixtures.ts';
import { signIn } from './portal.ts';

export const ID = '00000000-0000-4000-8000-000000000001';
export const SECRET = 'Une phrase que la personne a écrite';
export type Actions = Extract<Reply['result'], { kind: 'act' }>['actions'];
export type Answer = TurnEvent[] | { status: number; error: string } | 'never';
export const act = (say: string, actions: Actions, again = false): Answer => [
  { text: JSON.stringify({ say, result: { kind: 'act', actions, again } } satisfies Reply) },
];

/** The answers of the service, one for each call. Without any left, those of the simulated provider. */
export type Assistant = {
  turns: TurnRequest[];
  answers: (Answer | ((turn: TurnRequest) => Answer | Promise<Answer>))[];
};
const simulated = createSimulated(RECORDINGS);
export const test = served.extend<{ assistant: Assistant }>({
  assistant: [
    async ({ context, portal, service }, use) => {
      const assistant: Assistant = { turns: [], answers: [] };
      portal.settings = () => ({
        ...{ assistant: { provider: 'simulated' }, zonings: [ZONES, SECTORS] },
        subjects: [{ id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null }],
      });
      await context.route('**/api/assistant/turns', async (route) => {
        const turn = route.request().postDataJSON() as TurnRequest;
        assistant.turns.push(turn);
        const next = assistant.answers.shift();
        let answer = typeof next === 'function' ? await next(turn) : next;
        if (answer === 'never') return;
        if (!answer) {
          const asked = {
            turn: { ...turn, step: turn.step as 1 | 2 | 3 },
            messages: [],
            schema: {},
            temperature: 0,
          };
          let text = '';
          for await (const piece of simulated.ask(asked, new AbortController().signal)) text += piece;
          answer = [{ say: '' }, { text }];
        }
        if ('status' in answer)
          return route.fulfill({ status: answer.status, json: { ...answer, status: undefined } });
        const body = answer.map((event) => `${JSON.stringify(event)}\n`).join('');
        await route.fulfill({ contentType: 'application/x-ndjson', body });
      });
      portal.indicators = [LOCATED];
      portal.tables = {
        [LOCATED.source.layerUrl]: repairsIn([
          ['Z01', 10],
          ['Z02', 20],
          ['Z03', 5],
        ]),
        [ZONES.source.layerUrl]: ZONE_ROWS,
        [SECTORS.source.layerUrl]: SECTOR_ROWS,
      };
      service.seed(ID, pageOfBlocks());
      await use(assistant);
    },
    { auto: true },
  ],
});

// Two figures and a chart, with the identifiers that the recordings name, and five texts.
export function pageOfBlocks(): Definition {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  const chart = dataBlock('chart', 'main-1', LOCATED);
  if (chart.data.from === 'catalogue')
    chart.data.request.groupBy = { kind: 'dimension', dimension: 'zone', limit: 10 };
  const written = Array.from({ length: 5 }, (_, i): Block => {
    const block = emptyText('body', `text-${i}`);
    if (block.type === 'text')
      block.text = [{ kind: 'body', align: 'left', runs: [{ text: `${SECRET} ${i}` }] }];
    return block;
  });
  pageOf(definition).blocks = [
    dataBlock('kpi', 'kpi-1', LOCATED),
    dataBlock('kpi', 'kpi-2', LOCATED),
    chart,
    ...written,
  ];
  return definition;
}

export const panel = (page: Page) => page.getByRole('complementary', { name: 'Assistant' });
export const field = (page: Page) => page.getByRole('textbox', { name: 'Votre demande' });
export const preview = (page: Page) => page.getByRole('region', { name: 'Aperçu de la proposition' });
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const words = (page: Page) => panel(page).getByRole('status').last();
export const settled = (page: Page) => expect(preview(page)).toHaveAttribute('aria-busy', 'false');
export async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  // The first page of a machine that is busy.
  await expect(page.locator('[data-frame="main-1"]')).toBeVisible({ timeout: 15_000 });
}
export async function openPanel(page: Page) {
  await button(page, 'Assistant').click();
  await expect(field(page)).toBeFocused();
}
export async function tell(page: Page, request: string) {
  await field(page).fill(request);
  await field(page).press('Enter');
}
export const saved = ({ find }: FakeService) => pageOf(find(ID).definition).blocks;
export const kindOf = (service: FakeService) =>
  saved(service).flatMap((block) => (block.id === 'main-1' && block.type === 'chart' ? block.kind : []))[0];
export const changes = ({ calls }: FakeService) =>
  calls.filter(({ name }) => name === 'PATCH').map(({ body }) => body as ChangeRequest);
export const send = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
