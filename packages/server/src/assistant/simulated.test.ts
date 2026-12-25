import { parseReply } from '@mapstudio/core';
import { sampleContext } from '@mapstudio/core/testing';
import { expect, test } from 'vitest';
import type { Turn } from './gateway.ts';
import { RECORDINGS } from './recordings.ts';
import { createSimulated } from './simulated.ts';

const turnOf = (request: string, changes: Partial<Turn> = {}): Turn => ({
  ...{ request, context: sampleContext(), history: [], step: 1, repair: null },
  ...changes,
});
const provider = createSimulated(RECORDINGS);
async function piecesFor(turn: Turn, signal = new AbortController().signal, from = provider) {
  const pieces: string[] = [];
  for await (const piece of from.ask({ turn, messages: [], schema: {}, temperature: 0.1 }, signal))
    pieces.push(piece);
  return pieces;
}
const REPAIR: Turn['repair'] = { answer: '{}', problems: [{ code: 'schema', path: '' }] };
const first = RECORDINGS.filter(({ step, repaired }) => step === 1 && !repaired);

test('gives the recorded text in three pieces', async () => {
  for (const { request, step, repaired, text } of RECORDINGS) {
    const pieces = await piecesFor(turnOf(request, { step, repair: repaired ? REPAIR : null }));
    expect(pieces).toHaveLength(3);
    expect(pieces.join('')).toBe(text);
  }
});
test('case, accents and punctuation do not count', async () => {
  const expected = await piecesFor(turnOf('ce graphique en barres triées'));
  expect(expected.join('')).toContain('"set-chart"');
  for (const request of ['ce GRAPHIQUE en barres triees', '  Ce graphique, en barres triées !'])
    expect(await piecesFor(turnOf(request))).toEqual(expected);
});
test('every recording is valid for the sample page, but one that is then repaired', () => {
  const wrong = RECORDINGS.filter(
    ({ text, request }) => 'problems' in parseReply(text, sampleContext(), request),
  );
  expect(wrong).toHaveLength(1);
  const { request, repaired } = wrong[0] as (typeof wrong)[number];
  expect(repaired).toBe(false);
  expect(RECORDINGS.some((one) => one.request === request && one.repaired)).toBe(true);
});
test.each<[string, Partial<Turn>]>([
  ['fais-moi un café', {}],
  ['ce graphique en barres triées', { step: 3 }],
  ['ce graphique en barres triées', { repair: REPAIR }],
  ['fais-moi un café', { context: sampleContext({ can: [] }) }],
])('« %s » (%o) has no recording: a question with known requests', async (request, changes) => {
  const turn = turnOf(request, changes);
  const parsed = parseReply((await piecesFor(turn)).join(''), turn.context, request);
  if (!('reply' in parsed) || parsed.reply.result.kind !== 'ask') throw new Error('not a question');
  const { choices } = parsed.reply.result;
  expect(choices).toHaveLength(5);
  for (const choice of choices) expect(first.map((one) => one.request)).toContain(choice);
});
test('a request with a number, or too long, is not a choice', async () => {
  const recordings = ['trois ateliers', 'garde les 5 premiers', 'x'.repeat(81), 'un', 'autre'].map(
    (request) => ({ request, step: 1 as const, repaired: false, text: '' }),
  );
  const text = (await piecesFor(turnOf('café'), undefined, createSimulated(recordings))).join('');
  expect(JSON.parse(text).result.choices).toEqual(['un', 'autre']);
  // One choice is not a question.
  const alone = (await piecesFor(turnOf('café'), undefined, createSimulated(recordings.slice(3, 4)))).join(
    '',
  );
  expect(parseReply(alone, sampleContext(), 'café')).toMatchObject({ reply: { result: { kind: 'answer' } } });
});
test('an aborted call gives nothing more', async () => {
  const stop = new AbortController();
  const pieces = provider.ask(
    { turn: turnOf('ce graphique en barres triées'), messages: [], schema: {}, temperature: 0.1 },
    stop.signal,
  );
  await pieces.next();
  stop.abort();
  await expect(pieces.next()).rejects.toThrow();
});
