import { type EditionResults, newDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import type { BlockData } from '../data/bindings.ts';
import { createRequest } from '../persistence/api.ts';
import { createEditions, Unsure } from '../persistence/editions.ts';
import { createFakeService, type Fate } from '../persistence/testing/service.ts';
import { figuresOf, nameFor } from './run.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const fresh = async () => ({ token: 'secret', username: 'demo', expiresAt: 0 });
function begin() {
  const service = createFakeService();
  service.seed(ID, newDefinition('page-1'));
  const deps = {
    auth: { freshToken: fresh, refresh: fresh },
    fetch: service.fetch,
    tab: crypto.randomUUID(),
  };
  /** From now on, for this call only. */
  const fail = (name: string, ...fates: Fate[]) => {
    service.fate = (call) => (call.name === name ? (fates.shift() ?? 'served') : 'served');
  };
  return { service, fail, editions: createEditions(createRequest(deps)) };
}
const never = () => new AbortController().signal;
const body = { name: 'Janvier', document: {}, results: [] } as never;
const figures = (queriedAt: string, period: { from: string; to: string } | null = null): EditionResults => [
  {
    block: 'a',
    result: {
      ...{ indicator: 'repairs@1', name: 'Réparations', unit: '', decimals: 0, additivity: 'sum' },
      ...{ direction: 'neutral', period, grouping: { kind: 'none' }, compare: 'none', points: [], total: 1 },
      source: { label: 'Suivi', updatedAt: null, queriedAt },
    },
  },
];

test('the name says the period and the day', () => {
  const now = new Date('2026-01-31T23:30:00Z');
  const month = figures('2026-01-15T09:00:00.000Z', { from: '2025-12-01', to: '2025-12-31' });
  expect(nameFor(month, now, 'Europe/Paris')).toBe('Décembre 2025, au 1er février 2026');
  expect(nameFor([], now, 'UTC')).toBe('Au 31 janvier 2026');
});

test('an edition whose answer is lost is found again, and never made twice', async () => {
  const { service, fail, editions } = begin();
  fail('POST editions', 'lost');
  expect((await editions.freeze(ID, body, never())).edition.name).toBe('Janvier');
  expect(service.names().filter((name) => name === 'POST editions')).toHaveLength(1);
  // One of the same name, from before, is not this one.
  fail('POST editions', 'unreachable');
  await expect(editions.freeze(ID, body, never())).rejects.toMatchObject({ code: 'offline' });
  expect(await editions.list(ID)).toHaveLength(1);
});
test('when nothing answers any more, it is not said to have failed', async () => {
  const { service, editions } = begin();
  let isDown = false;
  service.fate = ({ name }) => {
    if (name === 'POST editions') isDown = true;
    return isDown ? 'lost' : 'served';
  };
  await expect(editions.freeze(ID, body, never())).rejects.toBeInstanceOf(Unsure);
});

test('an edition keeps the figures that came, by block', () => {
  const [figure] = figures('2026-01-15T09:00:00.000Z');
  const definition = newDefinition('page-1');
  const block = { id: 'a', type: 'kpi', data: { from: 'catalogue' } };
  const page = { ...definition.pages[0], blocks: [block, { ...block, id: 'b' }, { id: 'c', type: 'text' }] };
  const ready = { status: 'ready', loaded: { result: figure?.result } } as BlockData;
  const results = new Map<string, BlockData>([
    ['a', ready],
    ['b', { status: 'error', message: '' }],
    ['c', ready],
  ]);
  expect(figuresOf({ ...definition, pages: [page] } as never, results)).toEqual([figure]);
});
