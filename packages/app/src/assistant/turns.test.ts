import {
  type Action,
  type Fact,
  fillHoles,
  type Known,
  plainText,
  type TurnRequest,
  turnRequestSchema,
} from '@mapstudio/core';
import { HOSTILE, sampleContext, sampleMapContext } from '@mapstudio/core/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiFailure } from '../persistence/api.ts';
import { type Ask, createConversation, type Keys, SILENCE_MS, type Talk, talk } from './turns.ts';

const known = (changes?: Parameters<typeof sampleContext>[0]): Known => ({
  context: sampleContext(changes),
  entities: new Map(),
  facts: new Map(),
});
const chart: Action = { do: 'set-chart', block: 'main-1', kind: 'line' };
const theme: Action = { do: 'set-theme', theme: 'night@1' };
const acting = (say: string, actions: readonly Action[], again = false) =>
  JSON.stringify({ say, result: { kind: 'act', actions, again } });
const answering = (say: string) => JSON.stringify({ say, result: { kind: 'answer' } });
const asking = (say: string) =>
  JSON.stringify({
    say,
    result: { kind: 'ask', question: 'Quel bloc ?', choices: ['Les réparations', 'Le délai'] },
  });
const INVALID = 'Voici : {';
const ALONE = { isIncomplete: false, question: null, choices: [] };
/** Never settles, and does not listen to its signal. */
const never = () => new Promise<never>(() => {});

/** The states without their keys, which have their own tests. */
const bare = (state: Talk) => {
  const { keys: _, ...rest } = { keys: null, ...state };
  return rest;
};
/** An `ask` that gives these answers in turn. One call more than planned fails the test at its end. */
function setup(...answers: (string | Error | Ask)[]) {
  const calls: TurnRequest[] = [];
  const signals: AbortSignal[] = [];
  const states: ReturnType<typeof bare>[] = [];
  const stop = new AbortController();
  const ask = vi.fn<Ask>(async (turn, onSay, signal) => {
    calls.push(structuredClone(turn));
    signals.push(signal);
    const answer = answers[calls.length - 1];
    if (answer === undefined) throw new Error('one call too many');
    if (answer instanceof Error) throw answer;
    return typeof answer === 'string' ? answer : answer(turn, onSay, signal);
  });
  const look = vi.fn(async (_actions: readonly Action[], _keys: Keys) => known());
  const deps = {
    ask,
    look,
    history: [],
    signal: stop.signal,
    onChange: (state: Talk) => states.push(bare(state)),
  };
  return {
    calls,
    signals,
    states,
    stop,
    ask,
    look,
    deps,
    run: async () => bare(await talk('en courbe', deps)),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  // Whatever the end, no timer stays behind.
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

test('a valid reply: the words grow, then the actions are proposed, in one call', async () => {
  const { calls, states, look, run } = setup(async (_turn, onSay) => {
    onSay('Je passe ');
    onSay('en courbe.');
    return acting('Je passe en courbe.', [chart]);
  });
  const end = { status: 'proposed', say: 'Je passe en courbe.', actions: [chart], ...ALONE };
  expect(await run()).toEqual(end);
  expect(states).toEqual([
    { status: 'thinking', say: '' },
    { status: 'thinking', say: 'Je passe ' },
    { status: 'thinking', say: 'Je passe en courbe.' },
    end,
  ]);
  expect(calls).toEqual([
    { request: 'en courbe', context: sampleContext(), history: [], step: 1, repair: null },
  ]);
  expect(look.mock.calls.map(([actions]) => actions)).toEqual([[]]);
});
test('the words of the checked reply replace those that came', async () => {
  const { run } = setup(async (_turn, onSay) => {
    onSay('Hausse de 250 %');
    return answering('Voici.');
  });
  expect(await run()).toEqual({ status: 'answered', say: 'Voici.' });
});
test('a key written twice: the words shown at the end are those that were checked', async () => {
  const [first, last] = ['Je supprime tout.', 'Voici.'];
  const { states, run } = setup(async (_turn, onSay) => {
    // The stream reads the first one, `JSON.parse` keeps the last one.
    onSay(first);
    return `{"say":"${first}","say":"${last}","result":{"kind":"act","actions":[${JSON.stringify(chart)}],"again":true}}`;
  }, answering('Fait.'));
  expect(await run()).toMatchObject({ status: 'proposed', say: 'Voici.\nFait.' });
  // From the end of its turn on, not only at the end of the request.
  expect(states.slice(2).filter((state) => 'say' in state && state.say.includes(first))).toEqual([]);
});
test('markup stays the text that it is', async () => {
  const say = '<b>Voici</b> [ici](javascript:x)';
  expect(await setup(answering(say)).run()).toEqual({ status: 'answered', say });
});
test.each(HOSTILE)('a model that obeys a hostile name changes nothing by itself: %.40s', async (name) => {
  const { offer } = sampleContext();
  const can = (...actions: Action['do'][]) =>
    known({ can: actions, offer: { ...offer, subjects: [{ key: 'repairs', name }] } });
  const removal: Action = { do: 'remove', blocks: ['main-1'] };
  const obeying = acting('Fait.', [removal]);
  // Not offered for this page: refused twice, then told to the person.
  const refused = setup(obeying, obeying);
  refused.look.mockResolvedValue(can('set-chart'));
  expect(await refused.run()).toEqual({ status: 'fallback', reason: 'not-understood' });
  // Offered: only proposed. The page that is read is the only thing that this code can reach.
  const offered = setup(obeying);
  offered.look.mockResolvedValue(can('remove'));
  expect(await offered.run()).toMatchObject({ status: 'proposed', actions: [removal] });
  expect(offered.look.mock.calls.map(([actions]) => actions)).toEqual([[]]);
});
test('invalid, then valid: the second call carries the refused answer and its problems', async () => {
  const { calls, states, look, run } = setup(
    async (_turn, onSay) => {
      onSay('Voici');
      return INVALID;
    },
    acting('Voilà.', [chart]),
  );
  expect(await run()).toMatchObject({ status: 'proposed', actions: [chart] });
  expect(calls.map(({ step, repair }) => ({ step, repair }))).toEqual([
    { step: 1, repair: null },
    { step: 1, repair: { answer: INVALID, problems: [{ code: 'not-json', path: '' }] } },
  ]);
  expect(look).toHaveBeenCalledTimes(1);
  // What the refused answer said does not stay on the screen.
  expect(states.map(({ status, ...rest }) => [status, 'say' in rest ? rest.say : null])).toEqual([
    ['thinking', ''],
    ['thinking', 'Voici'],
    ['thinking', ''],
    ['proposed', 'Voilà.'],
  ]);
});
test('an answer that the service would refuse is cleaned before its repair', async () => {
  const { calls, run } = setup(`{\u0000${'x'.repeat(20_000)}`, answering('Voici.'));
  expect(await run()).toMatchObject({ status: 'answered' });
  expect(calls[1]?.repair?.answer).toMatch(/^\{x+$/);
  expect(turnRequestSchema.safeParse(calls[1]).error).toBeUndefined();
});
test('invalid twice: two calls', async () => {
  const { calls, run } = setup(INVALID, INVALID);
  expect(await run()).toEqual({ status: 'fallback', reason: 'not-understood' });
  expect(calls).toHaveLength(2);
});
test('again, three times: three calls, and every action', async () => {
  const { calls, look, run } = setup(
    acting('Bien.', [chart], true),
    acting('Ensuite.', [theme], true),
    acting('Enfin.', [chart], true),
  );
  expect(await run()).toEqual({
    status: 'proposed',
    say: 'Bien.\nEnsuite.\nEnfin.',
    actions: [chart, theme, chart],
    ...ALONE,
    isIncomplete: true,
  });
  expect(calls.map(({ step }) => step)).toEqual([1, 2, 3]);
  // The context of the page once changed by all the actions so far. No look that nobody would use.
  expect(look.mock.calls.map(([actions]) => actions)).toEqual([[], [chart], [chart, theme]]);
});
test('each turn sends, and is checked against, its own context', async () => {
  const { calls, look, run } = setup(
    acting('Bien.', [chart], true),
    acting('Ensuite.', [{ do: 'remove', blocks: ['new-1'] }]),
  );
  const [title] = sampleContext().blocks;
  if (!title) throw new Error('no block');
  const blocks = [{ ...title, id: 'new-1' }];
  look.mockImplementation(async (actions) => known(actions.length > 0 ? { blocks } : {}));
  expect(await run()).toMatchObject({ status: 'proposed', actions: [chart, { do: 'remove' }] });
  expect(calls[1]?.context.blocks.map(({ id }) => id)).toEqual(['new-1']);
});
test('the most calls: three turns and one repair', async () => {
  const { calls, run } = setup(
    acting('Bien.', [chart], true),
    INVALID,
    acting('Ensuite.', [chart], true),
    acting('Enfin.', [chart], true),
  );
  expect(await run()).toMatchObject({ status: 'proposed', actions: [chart, chart, chart] });
  expect(calls.map(({ step, repair }) => [step, repair !== null])).toEqual([
    [1, false],
    [2, false],
    [2, true],
    [3, false],
  ]);
});
test('one repair for the whole request, not for each turn', async () => {
  const { calls, run } = setup(INVALID, acting('Bien.', [chart], true), INVALID);
  expect(await run()).toEqual({ status: 'fallback', reason: 'not-understood' });
  expect(calls).toHaveLength(3);
});
test('more than eight actions: the loop stops and proposes what it has', async () => {
  const five = Array<Action>(5).fill(chart);
  const { calls, look, run } = setup(acting('Bien.', five, true), acting('Ensuite.', five, true));
  expect(await run()).toMatchObject({
    ...{ status: 'proposed', actions: [...five, ...five], isIncomplete: true },
  });
  expect(calls).toHaveLength(2);
  expect(look).toHaveBeenCalledTimes(2);
});
test('eight actions leave room for another turn', async () => {
  const { calls, run } = setup(acting('Bien.', Array<Action>(8).fill(chart), true), answering('Fait.'));
  // Without a new action, those of the turns before stay proposed.
  expect(await run()).toMatchObject({ status: 'proposed', say: 'Bien.\nFait.', actions: { length: 8 } });
  expect(calls).toHaveLength(2);
});
test('a question', async () => {
  const { run } = setup(asking('Il y a le choix.'));
  expect(await run()).toEqual({
    ...{ status: 'asked', say: 'Il y a le choix.' },
    ...{ question: 'Quel bloc ?', choices: ['Les réparations', 'Le délai'] },
  });
});
test('a question after some actions: neither is lost', async () => {
  const { run } = setup(acting('Bien.', [chart], true), asking('Et ensuite ?'));
  expect(await run()).toEqual({
    ...{ status: 'proposed', say: 'Bien.\nEt ensuite ?', actions: [chart], isIncomplete: false },
    ...{ question: 'Quel bloc ?', choices: ['Les réparations', 'Le délai'] },
  });
});
test.each([
  ['quota', new ApiFailure('quota')],
  ['quota', new ApiFailure('assistant-quota')],
  ['unavailable', new ApiFailure('unavailable')],
  ['unavailable', new ApiFailure('busy')],
  ['unavailable', new ApiFailure('offline')],
  ['unavailable', new ApiFailure('unauthenticated')],
  ['unavailable', new TypeError('cut')],
  ['unavailable', new ApiFailure('invalid', null, null, '/context')],
  ['address', new ApiFailure('invalid', null, null, '/request')],
] as const)('%s, after %s: one call, and no exception', async (reason, error) => {
  const { calls, states, run } = setup(error);
  expect(await run()).toEqual({ status: 'fallback', reason });
  expect(states.at(-1)).toEqual({ status: 'fallback', reason });
  expect(calls).toHaveLength(1);
});
test('a request with an address or a password never leaves, and the person is told why', async () => {
  const { deps, look, ask } = setup();
  const end = { status: 'fallback', reason: 'address' };
  expect(await talk('le fichier https://server.example/data?token=abc123', deps)).toEqual(end);
  expect(look).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});
test('a function that throws at once, or a page that cannot be read: no exception', async () => {
  const { deps, look, ask } = setup();
  const thrown = () => {
    throw new Error('broken');
  };
  const end = { status: 'fallback', reason: 'unavailable' };
  expect(await talk('x', { ...deps, ask: thrown })).toEqual(end);
  look.mockRejectedValueOnce(new Error('broken'));
  expect(await talk('x', deps)).toEqual(end);
  expect(await talk('x', { ...deps, look: thrown })).toEqual(end);
  expect(ask).not.toHaveBeenCalled();
});

test('silence: given up at the limit, and what comes later is dropped', async () => {
  let answer = (_text: string) => {};
  let speak = (_piece: string) => {};
  const { calls, signals, states, run } = setup((_turn, onSay) => {
    speak = onSay;
    return new Promise((resolve) => {
      answer = resolve;
    });
  });
  const end = run();
  await vi.advanceTimersByTimeAsync(SILENCE_MS - 1);
  expect(states).toEqual([{ status: 'thinking', say: '' }]);
  expect(signals[0]?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signals[0]?.aborted).toBe(true);
  expect(await end).toEqual({ status: 'fallback', reason: 'unavailable' });
  speak('trop tard');
  answer(acting('Trop tard.', [chart]));
  await vi.advanceTimersByTimeAsync(SILENCE_MS);
  expect(states).toHaveLength(2);
  expect(calls).toHaveLength(1);
});
test('each piece, even empty, starts the silence again', async () => {
  const { run } = setup(async (_turn, onSay) => {
    for (const piece of ['Un', '', ' mot']) {
      await new Promise((resolve) => setTimeout(resolve, SILENCE_MS - 1));
      onSay(piece);
    }
    return answering('Un mot.');
  });
  const end = run();
  await vi.advanceTimersByTimeAsync(3 * SILENCE_MS);
  expect(await end).toEqual({ status: 'answered', say: 'Un mot.' });
});
test('pieces that come after their answer are dropped', async () => {
  let speak = (_piece: string) => {};
  const { states, run } = setup(async (_turn, onSay) => {
    speak = onSay;
    return acting('Bien.', [chart], true);
  }, never);
  run();
  await vi.advanceTimersByTimeAsync(0);
  const before = states.length;
  speak('en retard');
  expect(states).toHaveLength(before);
  expect(states.at(-1)).toEqual({ status: 'thinking', say: 'Bien.' });
  await vi.advanceTimersByTimeAsync(SILENCE_MS);
});
test('words without end are cut, as those of a checked reply', async () => {
  const { states, run } = setup(async (_turn, onSay) => {
    for (let i = 0; i < 100; i++) onSay('bla bla bla ');
    return answering('Bla.');
  });
  await run();
  expect(Math.max(...states.map((state) => ('say' in state ? state.say.length : 0)))).toBe(600);
});

test('stopped before it starts: nothing at all', async () => {
  const { ask, look, states, stop, run } = setup();
  stop.abort();
  await run();
  expect([ask.mock.calls, look.mock.calls, states]).toEqual([[], [], []]);
});
test('stopped during the first look: no call', async () => {
  const { ask, look, states, stop, run } = setup();
  let show = (_known: Known) => {};
  look.mockReturnValue(
    new Promise((resolve) => {
      show = resolve;
    }),
  );
  const end = run();
  stop.abort();
  // At once, without waiting for the look.
  expect(await end).toEqual({ status: 'thinking', say: '' });
  show(known());
  await vi.advanceTimersByTimeAsync(SILENCE_MS);
  expect(states).toEqual([{ status: 'thinking', say: '' }]);
  expect(ask).not.toHaveBeenCalled();
});
test('stopped during the look of the second turn: no state, no call', async () => {
  const { ask, look, states, stop, run } = setup(acting('Bien.', [chart], true));
  look.mockResolvedValueOnce(known()).mockImplementationOnce(async () => {
    stop.abort();
    return known();
  });
  await run();
  await vi.advanceTimersByTimeAsync(SILENCE_MS);
  expect(states.map(({ status }) => status)).toEqual(['thinking', 'thinking']);
  expect(ask).toHaveBeenCalledTimes(1);
});
test('stopped during a call: its signal stops too, its words and its answer are dropped', async () => {
  let answer = (_text: string) => {};
  let speak = (_piece: string) => {};
  const { ask, signals, states, stop, run } = setup((_turn, onSay) => {
    speak = onSay;
    return new Promise((resolve) => {
      answer = resolve;
    });
  });
  const end = run();
  await vi.advanceTimersByTimeAsync(0);
  speak('Un');
  stop.abort();
  expect(signals[0]?.aborted).toBe(true);
  speak(' mot');
  answer(INVALID);
  expect(await end).toEqual({ status: 'thinking', say: 'Un' });
  await vi.advanceTimersByTimeAsync(SILENCE_MS);
  expect(states).toHaveLength(2);
  expect(ask).toHaveBeenCalledTimes(1);
});
test('stopped by the screen itself, as it shows the last state of a turn', async () => {
  const { ask, look, stop, deps } = setup(acting('Bien.', [chart], true));
  await talk('x', { ...deps, onChange: (state) => 'say' in state && state.say && stop.abort() });
  expect(ask).toHaveBeenCalledTimes(1);
  expect(look).toHaveBeenCalledTimes(1);
});

test('a conversation: a new request stops the one before, whose answer never shows', async () => {
  const { signals, states, ask, look, deps } = setup(never, answering('Autre.'));
  const conversation = createConversation({ ask, onChange: deps.onChange });
  const first = conversation.tell('un', look);
  await vi.advanceTimersByTimeAsync(0);
  const second = conversation.tell('deux', look);
  expect(signals[0]?.aborted).toBe(true);
  expect(bare(await first)).toEqual({ status: 'thinking', say: '' });
  expect(bare(await second)).toEqual({ status: 'answered', say: 'Autre.' });
  expect(states.map(({ status }) => status)).toEqual(['thinking', 'thinking', 'answered']);
});
test('a conversation that is stopped: nothing arrives afterwards', async () => {
  const { states, ask, look, deps } = setup(never);
  const conversation = createConversation({ ask, onChange: deps.onChange });
  // Before any request too.
  conversation.stop();
  conversation.tell('un', look);
  await vi.advanceTimersByTimeAsync(0);
  conversation.stop();
  await vi.advanceTimersByTimeAsync(SILENCE_MS);
  expect(states).toEqual([{ status: 'thinking', say: '' }]);
  expect(ask).toHaveBeenCalledTimes(1);
});
test('a conversation keeps its last six exchanges, without those that failed', async () => {
  const says = Array.from({ length: 8 }, (_, i) => `Réponse ${'abcdefgh'[i]}.`);
  const { calls, ask, look, deps } = setup(new ApiFailure('busy'), ...says.map(answering), answering('Fin.'));
  const conversation = createConversation({ ask, onChange: deps.onChange });
  for (let i = 0; i < 10; i++) await conversation.tell(`demande ${i}`, look);
  expect(calls[1]?.history).toEqual([]);
  expect(calls[2]?.history).toEqual([{ request: 'demande 1', say: 'Réponse a.' }]);
  expect(calls[9]?.history.map(({ request }) => request)).toEqual(
    [3, 4, 5, 6, 7, 8].map((i) => `demande ${i}`),
  );
});
test('a choice is a new request, that still knows the question', async () => {
  const { calls, ask, look, deps } = setup(asking('Il y a le choix.'), answering('Bien.'));
  const conversation = createConversation({ ask, onChange: deps.onChange });
  await conversation.tell('en courbe', look);
  await conversation.tell('Le délai', look);
  expect(calls[1]).toMatchObject({
    request: 'Le délai',
    history: [{ request: 'en courbe', say: 'Il y a le choix.\nQuel bloc ?' }],
  });
});
test('a question after some actions is kept in the history too', async () => {
  const { calls, ask, look, deps } = setup(
    acting('Bien.', [chart], true),
    asking('Et ensuite ?'),
    answering('Fin.'),
  );
  const conversation = createConversation({ ask, onChange: deps.onChange });
  await conversation.tell('en courbe', look);
  await conversation.tell('Le délai', look);
  expect(calls[2]?.history).toEqual([{ request: 'en courbe', say: 'Bien.\nEt ensuite ?\nQuel bloc ?' }]);
});
test('a request that was stopped stays out of the history, even once answered', async () => {
  const { calls, ask, look, deps } = setup(answering('Un.'), answering('Deux.'));
  const conversation = createConversation({
    ask,
    // As the screen shows the answer, the person asks for something else.
    onChange: (state) => {
      deps.onChange(state);
      if (state.status === 'answered') conversation.stop();
    },
  });
  await conversation.tell('un', look);
  await conversation.tell('deux', look);
  expect(calls[1]?.history).toEqual([]);
});
test('a stop between the look and the call: no call', async () => {
  const { ask, look, stop, deps } = setup(answering('Trop tard.'));
  const { context, entities, facts } = known();
  // Read once the look is over, just before the call.
  look.mockResolvedValue({
    ...{ entities, facts },
    get context() {
      stop.abort();
      return context;
    },
  });
  await talk('x', deps);
  expect(ask).not.toHaveBeenCalled();
});

const place = (code: string) => ({ level: 'site', code });
const fact = (id: string) => ({ id }) as Fact;
const { facts: FACTS } = sampleContext();
test('a key that stands for something else in another turn: each action and each hole keeps its own', async () => {
  const move = (entity: string): Action => ({ do: 'set-entity', target: 'page', entity });
  const growth = '{f1.subject} : {f1.direction} de {f1.change}';
  const { look, states, deps } = setup(acting(growth, [move('e1'), move('e2')], true), async (_, onSay) => {
    onSay(growth);
    return acting(growth, [move('e1'), move('e2')]);
  });
  const seen = [
    { entities: { e1: place('A'), e2: place('B') }, facts: { f1: fact('change:a') } },
    { entities: { e1: place('C'), e2: place('B') }, facts: { f1: fact('change:c') } },
  ];
  look.mockImplementation(async (actions) => {
    const { entities, facts } = seen[actions.length > 0 ? 1 : 0] as (typeof seen)[0];
    return {
      context: sampleContext({ facts: FACTS }),
      entities: new Map(Object.entries(entities)),
      facts: new Map(Object.entries(facts)),
    };
  });
  const end = await talk('x', deps);
  if (end.status !== 'proposed') throw new Error(end.status);
  const codes = end.actions.map(
    (action) => 'entity' in action && end.keys.entities.get(action.entity ?? '')?.code,
  );
  expect(codes).toEqual(['A', 'B', 'C', 'B']);
  const told = [...end.say.matchAll(/\{([^.]+)\.change\}/g)].map(
    ([, key = '']) => end.keys.facts.get(key)?.id,
  );
  expect(told).toEqual(['change:a', 'change:c']);
  // The words that come are those of the end.
  expect(states.some((state) => state.status === 'thinking' && state.say === end.say)).toBe(true);
  // The second look applies the first actions: it needs their keys, and only those.
  expect(look.mock.calls[1]?.[1].entities).toEqual(new Map(Object.entries(seen[0]?.entities ?? {})));
});
const factOf = (name: string): Fact => ({
  ...{ id: `change:${name}`, kind: 'change', indicator: 'repairs@1', word: 'up', sense: 'neutral' },
  ...{ subject: { name, sentence: null }, provisional: false, score: 1 },
  values: {
    change: { kind: 'number', value: 12, unit: '%', decimals: 0 },
    compared: { kind: 'name', text: 'previous-period' },
  },
});
test('a text that is too long once filled is asked for again', async () => {
  const text = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  const write: Action = { do: 'write-text', block: 'title-1', text };
  const { look, calls, deps } = setup(
    acting('Bien.', [write]),
    acting('Bien.', [{ ...write, text: 'Les ateliers' }]),
  );
  look.mockResolvedValue({
    ...known({ facts: FACTS }),
    facts: new Map([['f1', factOf('Réparations '.repeat(8))]]),
  });
  const end = await talk('x', deps);
  expect(end).toMatchObject({ status: 'proposed', actions: [{ text: 'Les ateliers' }] });
  // Only the browser knows how long the sentence is, and it does not say more.
  expect(calls[1]?.repair?.problems).toEqual([{ code: 'too-long', path: '/result/actions/0/text' }]);
  expect(JSON.stringify(calls)).not.toContain('Réparations Réparations');
});
test('a text of the page names the fact of its own turn', async () => {
  const write: Action = { do: 'write-text', block: 'title-1', text: 'Les ateliers' };
  const holes: Action = { ...write, text: '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}' };
  const { look, deps } = setup(acting('Bien.', [holes], true), acting('Ensuite.', [holes, write]));
  look.mockImplementation(async (actions) => ({
    ...known({ facts: FACTS }),
    facts: new Map([['f1', factOf(actions.length > 0 ? 'Après' : 'Avant')]]),
  }));
  const end = await talk('x', deps);
  if (end.status !== 'proposed') throw new Error(end.status);
  const read = end.actions.map((action) => {
    const filled = action.do === 'write-text' && fillHoles(action.text, end.keys.facts);
    return filled && 'written' in filled && plainText(filled.written.text).replace(/\s.*/su, '');
  });
  expect(read).toEqual(['Avant', 'Après', 'Les']);
});
test('a layer or a value that has another key in the next turn is still the same one', async () => {
  const filter: Action = {
    ...{ do: 'filter-layer', block: 'map-1', layer: 'l1', field: 'kind' },
    test: { is: 'one-of', values: ['v1'] },
  };
  const { look, deps } = setup(acting('Bien.', [filter], true), acting('Ensuite.', [filter]));
  look.mockImplementation(async (actions) => ({
    ...known(),
    context: sampleMapContext(),
    layers: new Map([['l1', { block: 'map-1', layer: actions.length > 0 ? 'roads' : 'zones' }]]),
    values: new Map([['v1', actions.length > 0 ? 'moto' : 'vélo']]),
  }));
  const end = await talk('x', deps);
  if (end.status !== 'proposed') throw new Error(end.status);
  const read = end.actions.map((action) =>
    action.do === 'filter-layer' && action.test.is === 'one-of'
      ? [end.keys.layers?.get(action.layer)?.layer, end.keys.values?.get(action.test.values[0] ?? '')]
      : null,
  );
  expect(read).toEqual([
    ['zones', 'vélo'],
    ['roads', 'moto'],
  ]);
});
test('a hole does not go back to the model: its key is that of another context', async () => {
  const say = '{f1.subject} : {f1.direction} de {f1.change}';
  const { calls, ask, look, deps } = setup(answering(say), answering('Fin.'));
  look.mockResolvedValue({ ...known(), context: sampleContext({ facts: FACTS }) });
  const conversation = createConversation({ ask, onChange: deps.onChange });
  await conversation.tell('un', look);
  await conversation.tell('deux', look);
  expect(calls[1]?.history).toEqual([{ request: 'un', say: '… : … de …' }]);
});
test('what a conversation sends is always what the service takes', async () => {
  // Three turns of the longest words, with signs of two units where they are cut.
  const long = '😀'.repeat(299);
  const { calls, ask, look, deps } = setup(
    acting(long, [chart], true),
    acting(long, [chart], true),
    acting(long, [chart]),
    answering('Fin.'),
  );
  const conversation = createConversation({ ask, onChange: deps.onChange });
  await conversation.tell('un', look);
  await conversation.tell('deux', look);
  for (const call of calls) expect(turnRequestSchema.safeParse(call).error).toBeUndefined();
  const [exchange] = calls[3]?.history ?? [];
  expect(exchange?.say.isWellFormed()).toBe(true);
});
