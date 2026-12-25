import { expect, test } from 'vitest';
import { sampleContext } from '../testing/index.ts';
import { type TurnRequest, turnEventSchema, turnRequestSchema } from './index.ts';

const turn = (changes: object = {}): TurnRequest =>
  ({
    ...{ request: 'en courbe', context: sampleContext(), history: [], step: 1, repair: null },
    ...changes,
  }) as TurnRequest;
const accepts = (changes: object) => turnRequestSchema.safeParse(turn(changes)).success;

test('a turn as the browser sends it', () => {
  expect(turnRequestSchema.parse(turn({ request: ' en courbe ' }))).toEqual(turn());
  const problems = [{ code: 'schema', path: '/result' }];
  expect(accepts({ step: 3, repair: { answer: '{', problems } })).toBe(true);
});
test.each<[string, object]>([
  ['an empty request', { request: '  ' }],
  ['a long request', { request: 'x'.repeat(1001) }],
  ['a fourth step', { step: 4 }],
  ['seven exchanges', { history: Array(7).fill({ request: 'x', say: 'x' }) }],
  ['a repair without a problem', { repair: { answer: '{', problems: [] } }],
  ['a long answer', { repair: { answer: 'x'.repeat(16_001), problems: [{ code: 'schema', path: '' }] } }],
  ['an unknown code', { repair: { answer: '{', problems: [{ code: 'x', path: '' }] } }],
  ['a token', { token: 'x' }],
  ['headers', { headers: {} }],
  ['the name of a person', { username: 'x' }],
])('refuses %s', (_, changes) => {
  expect(accepts(changes)).toBe(false);
});
test('the events of an answer', () => {
  const accepted = (event: unknown) => turnEventSchema.safeParse(event).success;
  expect([{ say: 'Voi' }, { text: '{}' }, { error: 'quota' }].every(accepted)).toBe(true);
  expect(
    [
      { say: 'x', text: '{}' },
      { error: 'x' },
      { text: 'x'.repeat(16_001) },
      { say: 'x'.repeat(16_001) },
      {},
    ].some(accepted),
  ).toBe(false);
});
