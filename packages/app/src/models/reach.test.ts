import { type Definition, type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import { DataError } from '@mapstudio/data';
import { LOCATED } from '@mapstudio/data/testing';
import { QueryClient } from '@tanstack/react-query';
import { expect, test } from 'vitest';
import { dataBlock, refOf } from '../blocks/data-blocks.ts';
import type { DataSession } from '../data/open.ts';
import { placesIn, refusedIn } from './reach.ts';

const named = (id: string): Indicator => ({ ...LOCATED, id, name: id });
const [first, second, third] = [named('first'), named('second'), named('third')];
function page(...indicators: Indicator[]): Definition {
  const definition = newDefinition('page-1');
  pageOf(definition).blocks.push(...indicators.map((one) => dataBlock('kpi', `block-${one.id}`, one)));
  return definition;
}
/** `states`: why the layer of an indicator does not answer. */
function open(states: Record<string, DataError['code']>) {
  const asked: string[] = [];
  const session = {
    settings: { indicators: [first, second, third] },
    cache: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    data: {
      fingerprint: async ({ id }: Indicator) => {
        asked.push(id);
        if (states[id]) throw new DataError(states[id]);
        return 'print';
      },
    },
  } as unknown as DataSession;
  return { asked, session };
}
const known = new Map([first, second, third].map((one) => [refOf(one), one]));

test('all is open: nothing else is asked for', async () => {
  const { asked, session } = open({});
  expect([...(await refusedIn(session, page(first), known))]).toEqual([]);
  expect(asked).toEqual(['first']);
});
test('a layer that is closed is looked for a replacement that opens', async () => {
  const { session } = open({ first: 'denied', second: 'sign-in-needed' });
  const refused = await refusedIn(session, page(first), known);
  expect([...refused].sort()).toEqual(['first@1', 'second@1']);
  expect(placesIn(page(first), session.settings, { known, refused, isAsked: false })).toEqual([
    { ref: 'first@1', blocks: ['block-first'], candidates: ['third@1'], isMissing: true },
  ]);
});
test('a layer that fails for now is not closed', async () => {
  const { session } = open({ first: 'unreachable' });
  expect([...(await refusedIn(session, page(first), known))]).toEqual([]);
});
test('asked for all of them: each one of the page, with what could take its place', () => {
  const { session } = open({});
  const places = placesIn(page(first, second), session.settings, {
    ...{ known, refused: new Set(['second@1']), isAsked: true },
  });
  expect(places).toEqual([
    { ref: 'second@1', blocks: ['block-second'], candidates: ['first@1', 'third@1'], isMissing: true },
    { ref: 'first@1', blocks: ['block-first'], candidates: ['third@1'], isMissing: false },
  ]);
});
