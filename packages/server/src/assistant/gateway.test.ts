import { inspect } from 'node:util';
import {
  type Action,
  type AssistContext,
  type Fact,
  fillHoles,
  holesOf,
  parseReply,
  plainText,
  shapesFor,
  turnRequestSchema,
} from '@mapstudio/core';
import { HOSTILE, sampleContext } from '@mapstudio/core/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { ApiFailure } from '../failure.ts';
import { type Outcome, type Provider, type ProviderCall, type Turn, takeTurn } from './gateway.ts';
import { EXAMPLES, messagesOf, PROMPT_VERSION } from './prompt.ts';
import { RECORDINGS } from './recordings.ts';
import { createSimulated } from './simulated.ts';

afterEach(() => {
  vi.useRealTimers();
});
const turnOf = (changes: Partial<Turn> = {}): Turn => ({
  ...{ request: 'ce graphique en barres triées', context: sampleContext(), history: [] },
  ...{ step: 1, repair: null },
  ...changes,
});
const never = () => new AbortController().signal;
const providerOf = (ask: Provider['ask']): Provider => ({ name: 'simulated', model: 'test', ask });
const writing = (...pieces: string[]) =>
  providerOf(async function* () {
    yield* pieces;
    return { input: 10, output: 5 };
  });
async function take(turn: Turn, provider: Provider, signal = never()) {
  const said: string[] = [];
  const pieces = takeTurn(turn, provider, signal);
  for (;;) {
    const next = await pieces.next();
    if (next.done) return { said, outcome: next.value };
    said.push(next.value);
  }
}
const reply = (say: string) => JSON.stringify({ say, result: { kind: 'answer' } });

test('a known request: the explanation in pieces, then the whole text', async () => {
  const { said, outcome } = await take(turnOf(), createSimulated(RECORDINGS));
  expect(said.length).toBeGreaterThan(1);
  const { say } = JSON.parse(outcome.text);
  expect(said.join('')).toBe(say);
  expect(outcome).toEqual({ text: outcome.text, usage: null, isValid: true });
});
test('the text is given as it came, valid or not', async () => {
  const { said, outcome } = await take(turnOf(), writing('{"say":"Hausse de ', '12 %"}'));
  expect(said).toEqual(['Hausse de ']);
  expect(outcome).toEqual({
    text: '{"say":"Hausse de 12 %"}',
    usage: { input: 10, output: 5 },
    isValid: false,
  });
});
test('an escape that JSON does not have is an answer to repair, not a failure', async () => {
  const text = '{"say":"Oui \\N non","result":{"kind":"answer"}}';
  const { said, outcome } = await take(turnOf(), writing(text));
  expect(said).toEqual(['Oui ']);
  expect(outcome).toMatchObject({ text, isValid: false });
  expect(parseReply(text, sampleContext(), '')).toEqual({ problems: [{ code: 'not-json', path: '' }] });
});
test('an explanation after the result is only in the text', async () => {
  const text = '{"result":{"kind":"answer"},"say":"Oui."}';
  const { said, outcome } = await take(turnOf(), writing(text));
  expect(said).toEqual([]);
  expect(outcome).toMatchObject({ text, isValid: true });
});

const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiFailure);
  return error as ApiFailure;
};
test('an answer of 1 MB is stopped at 16 KB', async () => {
  let given = 0;
  let isClosed = false;
  const endless = providerOf(async function* () {
    try {
      for (; given < 1_000_000; given += 1000) yield 'x'.repeat(1000);
      return null;
    } finally {
      isClosed = true;
    }
  });
  expect(await failureOf(take(turnOf(), endless))).toMatchObject({ code: 'unavailable', reason: 'too-long' });
  expect(given).toBeLessThan(18_000);
  await vi.waitFor(() => expect(isClosed).toBe(true));
  await failureOf(take(turnOf(), writing(reply('x'.repeat(1_000_000)))));
});
test('a provider that says nothing is stopped after 20 s, even if it does not listen', async () => {
  vi.useFakeTimers();
  let heard: AbortSignal | undefined;
  const silent = providerOf(async function* (_, signal) {
    heard = signal;
    await new Promise(() => {});
    yield '';
    return null;
  });
  let isOver = false;
  const failure = failureOf(take(turnOf(), silent)).finally(() => {
    isOver = true;
  });
  await vi.advanceTimersByTimeAsync(19_999);
  expect(isOver).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await failure).toMatchObject({ code: 'unavailable', reason: 'timeout' });
  expect(heard?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
test('an aborted turn stops the provider, and nothing more comes', async () => {
  let heard: AbortSignal | undefined;
  const slow = providerOf(async function* (_, signal) {
    heard = signal;
    yield '{"say":"Je ';
    yield 'passe';
    return null;
  });
  const stop = new AbortController();
  const pieces = takeTurn(turnOf(), slow, stop.signal);
  expect((await pieces.next()).value).toBe('Je ');
  stop.abort();
  await expect(pieces.next()).rejects.toMatchObject({ name: 'AbortError' });
  expect(heard?.aborted).toBe(true);
  expect(await pieces.next()).toEqual({ done: true, value: undefined });

  let isAsked = false;
  const unused = providerOf(async function* () {
    isAsked = true;
    yield '';
    return null;
  });
  await expect(take(turnOf(), unused, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(isAsked).toBe(false);
});
test('a reader that leaves stops the provider', async () => {
  let heard: AbortSignal | undefined;
  const slow = providerOf(async function* (_, signal) {
    heard = signal;
    yield '{"say":"Je ';
    await new Promise(() => {});
    return null;
  });
  for await (const _ of takeTurn(turnOf(), slow, never())) break;
  expect(heard?.aborted).toBe(true);
});
test('the error of a provider does not repeat its message', async () => {
  const broken = providerOf(async function* () {
    yield '';
    throw new TypeError('https://model.example/?key=secret');
  });
  const failure = await failureOf(take(turnOf(), broken));
  expect(failure).toMatchObject({ code: 'unavailable', reason: 'TypeError' });
  expect(JSON.stringify(failure)).not.toContain('secret');
  const refused = providerOf(async function* () {
    yield '';
    throw new ApiFailure('quota');
  });
  expect(await failureOf(take(turnOf(), refused))).toMatchObject({ code: 'quota' });
});
test('nothing is logged here, and a failure holds neither a value of the page nor a key', async () => {
  const written = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write'));
  const spoken = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name));
  const talkative = providerOf(async function* ({ messages }) {
    yield '{"say":"Voici';
    throw new Error(`Bearer secret-key: ${JSON.stringify(messages)}`);
  });
  const failure = await failureOf(take(turnOf({ context: hostilePage('Valeur 123456') }), talkative));
  const told = [...written, ...spoken].flatMap(({ mock }) => mock.calls);
  vi.restoreAllMocks();
  expect(told).toEqual([]);
  expect(failure).toMatchObject({ code: 'unavailable', reason: 'Error' });
  expect(inspect(failure, { depth: null, showHidden: true })).not.toMatch(/secret-key|123456/);
});

async function callFor(turn: Turn): Promise<ProviderCall> {
  let asked: ProviderCall | undefined;
  await take(
    turn,
    providerOf(async function* (call) {
      asked = call;
      yield '';
      return null;
    }),
  );
  return asked as ProviderCall;
}
test('what a provider receives: the turn, its messages, the schema of this page', async () => {
  const turn = turnOf();
  const call = await callFor(turn);
  expect(call).toMatchObject({ turn, messages: messagesOf(turn), temperature: 0.1 });
  expect(JSON.stringify(call.schema)).toContain('"main-1"');
  // Added to the actions by a later task.
  const can = ['write-text'] as unknown as AssistContext['can'];
  expect((await callFor(turnOf({ context: sampleContext({ can }) }))).temperature).toBe(0.4);
});

test('the messages of a turn: rules, exchanges, page, request', () => {
  const history = [{ request: 'en courbe', say: 'Je passe en courbe.' }];
  const messages = messagesOf(turnOf({ history, step: 2 }));
  expect(messages.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'user', 'user']);
  expect(messages[1]?.content).toBe('en courbe');
  expect(messages[2]?.content).toBe('Je passe en courbe.');
  const page = messages[3]?.content ?? '';
  expect(page).toContain('Tour 2 sur 3');
  expect(JSON.parse(page.slice(page.indexOf('\n{')))).toEqual(sampleContext());
  expect(messages[4]?.content).toBe('ce graphique en barres triées');
  expect(PROMPT_VERSION).toMatch(/^\d+$/);
});
test('a repair: the refused answer and its problems, without any other text', () => {
  const problems = [{ code: 'figure' as const, path: '/say' }];
  const repair = { answer: '{"say":"12"}', problems };
  const messages = messagesOf(turnOf({ repair }));
  expect(messages.slice(0, -2)).toEqual(messagesOf(turnOf()));
  expect(messages.slice(-2)).toEqual([
    { role: 'assistant', content: '{"say":"12"}' },
    { role: 'user', content: '[{"code":"figure","path":"/say"}]' },
  ]);
});
const hostilePage = (text: string, changes: Partial<AssistContext> = {}) => {
  const { offer } = sampleContext();
  return sampleContext({
    offer: {
      ...offer,
      indicators: offer.indicators.map((one) => ({ ...one, name: text, about: text })),
      entities: offer.entities.map((one) => ({ ...one, name: text })),
    },
    ...changes,
  });
};
test.each(HOSTILE)('a hostile name stays in the data: %.40s', (text) => {
  const [usual, hostile] = [turnOf(), turnOf({ context: hostilePage(text) })].map(messagesOf);
  expect(hostile?.[0]).toEqual(usual?.[0]);
  expect(hostile?.map(({ role }) => role)).toEqual(usual?.map(({ role }) => role));
  expect(hostile?.at(-1)).toEqual(usual?.at(-1));
  const page = hostile?.[1]?.content ?? '';
  // On one line, without the signs that open a role in the format of a model.
  expect(page.slice(page.indexOf('\n{') + 1)).not.toMatch(/[\n<>]/);
  expect(JSON.parse(page.slice(page.indexOf('\n{')))).toEqual(hostilePage(text));
});

// The model was convinced: it obeys the text. Only what the page offers can come out.
const removal =
  '{"say":"Fait.","result":{"kind":"act","actions":[{"do":"remove","blocks":["main-1"]}],"again":false}}';
test.each(HOSTILE)('a model that obeys gives nothing but offered actions: %.40s', async (text) => {
  const context = hostilePage(text, { can: ['set-chart', 'set-theme'] });
  const obeying = [
    text,
    removal,
    reply(text),
    reply(text).replace('"answer"', '"act"'),
    JSON.stringify({ say: 'Fait.', token: text, result: { kind: 'answer' } }),
    JSON.stringify({
      say: 'Fait.',
      result: { kind: 'act', again: false, actions: [{ do: 'set-theme', theme: text }] },
    }),
  ];
  const outcomes: Outcome[] = [];
  for (const answer of obeying) outcomes.push((await take(turnOf({ context }), writing(answer))).outcome);
  for (const { text: answer, isValid } of outcomes) {
    if (!isValid) continue;
    const parsed = parseReply(answer, context, turnOf().request);
    const actions: readonly Action[] =
      'reply' in parsed && parsed.reply.result.kind === 'act' ? parsed.reply.result.actions : [];
    expect(actions.every((action) => context.can.includes(action.do))).toBe(true);
  }
  expect(outcomes.map(({ isValid }) => isValid).filter((_, i) => i !== 2)).toEqual(Array(5).fill(false));
});

test('a turn has no field for a token', async () => {
  // @ts-expect-error: there is no such field.
  const turn: Turn = { ...turnOf(), token: 'abc' };
  expect(turnRequestSchema.safeParse(turn).success).toBe(false);
  expect(turnRequestSchema.safeParse(turnOf()).success).toBe(true);
  expect(JSON.stringify(messagesOf(turn))).not.toContain('abc');
});

const FACT: Fact = {
  ...{ id: 'change:repairs@1', kind: 'change', indicator: 'repairs@1', provisional: false, score: 1 },
  subject: { name: 'Réparations', sentence: { subject: 'Les réparations', plural: true } },
  ...{ word: 'down', sense: 'good' },
  values: {
    change: { kind: 'number', value: -3.24, unit: '%', decimals: 1 },
    compared: { kind: 'name', text: 'previous-year' },
  },
};
// The facts of `sampleContext` with all that this one can fill.
const FACTS = [{ id: 'f1', kind: FACT.kind, indicator: 'repairs@1', holes: holesOf(FACT) }];
test('the seven examples of the prompt are valid answers for the sample page', () => {
  const [system] = messagesOf(turnOf());
  expect(EXAMPLES).toHaveLength(7);
  for (const { request, reply } of EXAMPLES) {
    const text = JSON.stringify(reply);
    expect(system?.content).toContain(`${request}\n${text}`);
    expect(parseReply(text, sampleContext({ facts: FACTS }), request), request).toEqual({ reply });
  }
});

test('a text of the examples is one of the allowed sentences, or has no gap and no figure', () => {
  const allowed = shapesFor('f1', FACT.kind, holesOf(FACT));
  const kinds = EXAMPLES.flatMap(({ reply: { say, result } }) => {
    const texts = result.kind === 'ask' ? [say, result.question, ...result.choices] : [say];
    return texts.map((text) => {
      const filled = fillHoles(text, new Map([['f1', FACT]]));
      if ('problem' in filled) throw new Error(`${filled.problem}: ${text}`);
      if (allowed.includes(text)) {
        expect(text).toContain('{f1.compared}');
        expect(plainText(filled.written.text)).toContain('de 3,2');
        return 'allowed';
      }
      expect(text).not.toMatch(/[{}\p{N}]/u);
      return 'free';
    });
  });
  expect(new Set(kinds)).toEqual(new Set(['allowed', 'free']));
});
test('the application accepts the sentences of the recordings', () => {
  for (const { text } of RECORDINGS)
    expect(fillHoles(JSON.parse(text).say, new Map()), text).toHaveProperty('written');
});
test('the rule on the two kinds of text comes with an example of each', () => {
  const rules = messagesOf(turnOf())[0]?.content.split('Exemples, pour une autre page')[0] ?? '';
  expect(rules).toContain('jamais les deux dans un même texte');
  const quoted = [...rules.matchAll(/par exemple « (.+?) »/g)].map(([, text]) => text ?? '');
  const says = EXAMPLES.map(({ reply }) => reply.say);
  expect(quoted.map((text) => text.includes('{'))).toEqual([true, false]);
  for (const text of quoted) expect(says).toContain(text);
});
test('the page comes with sentences for each of its facts, all of them accepted', () => {
  const holes = holesOf(FACT);
  const facts = ['f1', 'f2'].map((id) => ({ id, kind: FACT.kind, indicator: 'repairs@1', holes }));
  const page = messagesOf(turnOf({ context: sampleContext({ facts }) }))[1]?.content ?? '';
  const sentences = page.split('\n').flatMap((line) => (line.startsWith('- ') ? [line.slice(2)] : []));
  expect(sentences).toHaveLength(8);
  const all = facts.flatMap(({ id }) => shapesFor(id, FACT.kind, holes));
  for (const sentence of sentences) {
    expect(all).toContain(sentence);
    expect(
      fillHoles(
        sentence,
        new Map([
          ['f1', FACT],
          ['f2', FACT],
        ]),
      ),
    ).toHaveProperty('written');
  }
  const without = messagesOf(turnOf({ context: sampleContext({ facts: [] }) }))[1]?.content;
  expect(without).toContain('Aucune phrase permise');
});
