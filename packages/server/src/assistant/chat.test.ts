import { inspect } from 'node:util';
import { replyJsonSchema } from '@mapstudio/core';
import { sampleContext } from '@mapstudio/core/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { ApiFailure } from '../failure.ts';
import { createChat } from './chat.ts';
import type { Provider, ProviderCall } from './gateway.ts';
import { type ChatAnswer, chatServer, DONE, event, piece } from './testing/chat-server.ts';

const KEY = 'key-of-the-tests';
const context = sampleContext();
const call: ProviderCall = {
  turn: { request: 'en courbe', context, history: [], step: 1, repair: null },
  messages: [
    { role: 'system', content: 'Tu aides.' },
    { role: 'user', content: 'en courbe' },
  ],
  schema: replyJsonSchema(context),
  temperature: 0.2,
};
const FINE: ChatAnswer = { pieces: [piece('{"say"'), piece(':"Voilà"}', 'stop'), DONE] };
const chatOf = (url: string, changes: Partial<Parameters<typeof createChat>[0]> = {}) =>
  createChat({
    ...{ name: 'production', url, key: KEY, model: 'model-1', gap: 0 },
    ...{ fetch: globalThis.fetch, now: () => new Date() },
    ...changes,
  });
async function read(provider: Provider, signal = new AbortController().signal) {
  const pieces: string[] = [];
  const answer = provider.ask(call, signal);
  for (;;) {
    const { done, value } = await answer.next();
    if (done) return { text: pieces.join(''), pieces, usage: value };
    pieces.push(value);
  }
}
const failure = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(ApiFailure);
  // Nothing that a log could write holds the key.
  expect(inspect(error, { depth: 10, showHidden: true })).not.toContain(KEY);
  return error as ApiFailure;
};
afterEach(() => {
  vi.useRealTimers();
});

test('the pieces of the text, as they come', async () => {
  await using server = await chatServer(FINE);
  const pieces = ['{"say"', ':"Voilà"}'];
  expect(await read(chatOf(server.url))).toEqual({ text: '{"say":"Voilà"}', pieces, usage: null });
});
test('a line and a character cut anywhere', async () => {
  const bytes = Buffer.from(piece('Délai : 3 €, « voilà » 🚲') + DONE);
  const cuts = Array.from(bytes, (_, i) => bytes.subarray(i, i + 1));
  await using server = await chatServer({ pieces: cuts });
  expect((await read(chatOf(server.url))).text).toBe('Délai : 3 €, « voilà » 🚲');
});
test('comments, other fields, ends of lines of Windows and no space after the colon', async () => {
  const pieces = [
    ...[': ping\n\n', 'event: message\nid: 4\n', piece('a').replaceAll('\n', '\r\n')],
    ...[piece('b').replace('data: ', 'data:'), DONE],
  ];
  await using server = await chatServer({ pieces });
  expect((await read(chatOf(server.url))).text).toBe('ab');
});
test('the usage, in the last piece or after it, without any choice', async () => {
  const usage = { prompt_tokens: 19, completion_tokens: 7, total_tokens: 26 };
  await using server = await chatServer({ pieces: [piece('a'), event({ choices: [], usage }), DONE] });
  expect(await read(chatOf(server.url))).toMatchObject({ text: 'a', usage: { input: 19, output: 7 } });
});
test('a usage that is not one is no usage', async () => {
  const usage = { prompt_tokens: 'many' };
  await using server = await chatServer({ pieces: [event({ choices: [], usage }), piece('a'), DONE] });
  expect(await read(chatOf(server.url))).toMatchObject({ text: 'a', usage: null });
});
test('what a model thinks is not its answer', async () => {
  const thought = { type: 'thinking', thinking: [{ type: 'text', text: 'Hum' }] };
  const pieces = [piece([thought]), piece([thought, { type: 'text', text: 'a' }]), piece('b'), DONE];
  await using server = await chatServer({ pieces });
  expect((await read(chatOf(server.url))).text).toBe('ab');
});

test.each<[string, ChatAnswer]>([
  ['without its end', { pieces: [piece('{"say":"Voilà"}', 'stop')] }],
  ['with a connection that falls', { pieces: [piece('a')], breaks: true }],
  ['that is empty', {}],
  ['with a line that is not JSON', { pieces: ['data: {oops\n\n', DONE] }],
  ['with an error inside', { pieces: [piece('a'), event({ error: { message: KEY } }), DONE] }],
  ['that says it failed', { pieces: [piece('a', 'error'), DONE] }],
  ['that stops for want of room', { pieces: [piece('{"say":"Voilà"}', 'length'), DONE] }],
  ['that is filtered', { pieces: [piece('{"say":"Voilà"}', 'content_filter'), DONE] }],
  ['with a line without end', { pieces: Array.from({ length: 6 }, () => 'x'.repeat(1_000_000)) }],
])('a stream %s is a failure, never a text', async (_, answer) => {
  await using server = await chatServer(answer);
  expect((await failure(read(chatOf(server.url)))).code).toBe('unavailable');
});
test('nothing is read after the end', async () => {
  await using server = await chatServer({ pieces: [piece('a'), DONE, piece('b')] });
  expect((await read(chatOf(server.url))).text).toBe('a');
});

test('all that is sent: the body and the headers', async () => {
  await using server = await chatServer(FINE);
  await read(chatOf(server.url));
  const [{ method, path, headers, body } = expect.fail()] = server.requests;
  expect([method, path]).toEqual(['POST', '/v1/chat/completions']);
  expect(JSON.parse(body)).toEqual({
    ...{ model: 'model-1', messages: call.messages, stream: true, temperature: 0.2, max_tokens: 4096 },
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'reply', strict: true, schema: call.schema },
    },
  });
  expect(headers.authorization).toBe(`Bearer ${KEY}`);
  expect(headers['content-type']).toBe('application/json');
});
test('only two headers are ours, or one without a key', async () => {
  const seen: RequestInit[] = [];
  const fetch: typeof globalThis.fetch = async (_, init = {}) => {
    seen.push(init);
    return new Response(piece('a') + DONE);
  };
  await read(chatOf('http://localhost/v1', { fetch }));
  await read(chatOf('http://localhost/v1', { fetch, key: null }));
  expect(seen.map(({ headers }) => Object.keys(headers ?? {}).sort())).toEqual([
    ['authorization', 'content-type'],
    ['content-type'],
  ]);
  expect(seen.map(({ redirect }) => redirect)).toEqual(['error', 'error']);
});
test('a model that can think is told not to, the others are told nothing', async () => {
  await using server = await chatServer(FINE);
  await read(chatOf(server.url, { model: 'mistral-small-2603' }));
  await read(chatOf(server.url, { model: 'mistral-small-0000' }));
  const sent = server.requests.map(({ body }) => JSON.parse(body));
  expect(sent[0].reasoning_effort).toBe('none');
  expect(sent[1]).not.toHaveProperty('reasoning_effort');
});

test.each([400, 422])('%d to the schema: once more without it, and never with it again', async (status) => {
  await using server = await chatServer({ status, pieces: ['no such keyword'] }, FINE);
  const provider = chatOf(server.url);
  expect((await read(provider)).text).toBe('{"say":"Voilà"}');
  expect(server.requests).toHaveLength(2);
  await read(provider);
  expect(server.requests).toHaveLength(3);
  const [first, ...others] = server.requests.map(({ body }) => JSON.parse(body));
  expect(first.response_format.type).toBe('json_schema');
  for (const { response_format, messages } of others) {
    expect(response_format).toEqual({ type: 'json_object' });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toMatch(/^Tu aides\./);
    expect(messages[0].content).toContain(JSON.stringify(call.schema));
    expect(messages[1]).toEqual(call.messages[1]);
  }
});
test('a request that is refused in both ways says nothing against the schema', async () => {
  await using server = await chatServer({ status: 400 }, { status: 400 }, FINE);
  const provider = chatOf(server.url);
  expect(await failure(read(provider))).toMatchObject({ code: 'unavailable', reason: 'PROVIDER_HTTP_400' });
  expect(server.requests).toHaveLength(2);
  await read(provider);
  expect(JSON.parse(server.requests[2]?.body ?? '').response_format.type).toBe('json_schema');
});
test('one refusal, after the schema was accepted, does not leave it for good', async () => {
  await using server = await chatServer(FINE, { status: 400 }, FINE, FINE);
  const provider = chatOf(server.url);
  for (let i = 0; i < 3; i++) await read(provider);
  const kinds = server.requests.map(({ body }) => JSON.parse(body).response_format.type);
  expect(kinds).toEqual(['json_schema', 'json_schema', 'json_object', 'json_schema']);
});

test.each([429, 503])('%d: once more, after the time that is asked', async (status) => {
  await using server = await chatServer({ status, headers: { 'retry-after': '0' } }, FINE);
  expect((await read(chatOf(server.url))).text).toBe('{"say":"Voilà"}');
  expect(server.requests).toHaveLength(2);
});
test.each<[string, Record<string, string>, number]>([
  ['twice', { 'retry-after': '0' }, 2],
  ['too long', { 'retry-after': '6' }, 1],
  ['without a time', {}, 1],
  ['with a time that is not one', { 'retry-after': 'soon' }, 1],
  ['with a part of a second', { 'retry-after': '1.5' }, 1],
  ['with a time below zero', { 'retry-after': '-1' }, 1],
])('429 %s: busy', async (_, headers, times) => {
  await using server = await chatServer({ status: 429, headers, pieces: [KEY] });
  expect(await failure(read(chatOf(server.url)))).toMatchObject({
    code: 'busy',
    reason: 'PROVIDER_HTTP_429',
  });
  expect(server.requests).toHaveLength(times);
});
test('the time to wait is respected, in seconds or as a date', async () => {
  vi.useFakeTimers({ now: new Date('2025-06-01T10:00:00Z') });
  for (const after of ['5', 'Sun, 01 Jun 2025 10:00:05 GMT']) {
    vi.setSystemTime(new Date('2025-06-01T10:00:00Z'));
    const at: number[] = [];
    const fetch: typeof globalThis.fetch = async () => {
      at.push(Date.now());
      if (at.length === 1) return new Response('', { status: 429, headers: { 'retry-after': after } });
      return new Response(piece('a') + DONE);
    };
    const work = read(chatOf('http://localhost/v1', { fetch }));
    await vi.advanceTimersByTimeAsync(4999);
    expect(at).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await work).text).toBe('a');
  }
});

test.each([401, 402, 403, 404, 500])(
  '%d: unavailable, at once, without the words of the answer',
  async (status) => {
    await using server = await chatServer({ status, pieces: [`Bad key: ${KEY}`] });
    expect(await failure(read(chatOf(server.url)))).toMatchObject({
      ...{ code: 'unavailable', reason: `PROVIDER_HTTP_${status}` },
    });
    expect(server.requests).toHaveLength(1);
  },
);
test('a redirection is refused, and the key does not leave', async () => {
  await using other = await chatServer(FINE);
  const headers = { location: `${other.url}/chat/completions` };
  await using server = await chatServer({ status: 307, headers });
  expect((await failure(read(chatOf(server.url)))).code).toBe('unavailable');
  expect(other.requests).toEqual([]);
});
test('a provider that does not answer, and an error that repeats the headers', async () => {
  const fetch: typeof globalThis.fetch = async (_, init) => {
    throw new TypeError(`Bad header ${JSON.stringify(init?.headers)}`, { cause: init });
  };
  expect((await failure(read(chatOf('http://localhost/v1', { fetch })))).code).toBe('unavailable');
});
test('the key is not in the provider', () => {
  expect(inspect(chatOf('http://localhost/v1'), { depth: 10, showHidden: true })).not.toContain(KEY);
});
test('the person leaves: the provider is left too', async () => {
  await using server = await chatServer({
    pieces: [piece('a'), ...Array.from({ length: 200 }, () => ': ping\n\n')],
  });
  const controller = new AbortController();
  const answer = chatOf(server.url).ask(call, controller.signal);
  expect(await answer.next()).toEqual({ done: false, value: 'a' });
  controller.abort();
  await failure(answer.next());
});

// The clock of the tests: `fetch` writes when it was called.
function clocked() {
  vi.useFakeTimers({ now: 0 });
  const at: number[] = [];
  const fetch: typeof globalThis.fetch = async () => {
    at.push(Date.now());
    return new Response(piece('a') + DONE);
  };
  return { at, provider: chatOf('http://localhost/v1', { fetch, gap: 1100 }) };
}
test('two requests leave 1.1 s apart, and the seventh at once is refused', async () => {
  const { at, provider } = clocked();
  const six = Array.from({ length: 6 }, () => read(provider));
  const seventh = await failure(read(provider));
  expect(seventh).toMatchObject({ code: 'busy', reason: 'PROVIDER_QUEUE' });
  expect(at).toEqual([0]);
  await vi.advanceTimersByTimeAsync(5500);
  await Promise.all(six);
  expect(at).toEqual([0, 1100, 2200, 3300, 4400, 5500]);
  // The queue is empty again.
  await vi.advanceTimersByTimeAsync(5000);
  await read(provider);
  expect(at.at(-1)).toBe(10_500);
});
test('the second attempt waits for its turn too', async () => {
  vi.useFakeTimers({ now: 0 });
  const at: number[] = [];
  const fetch: typeof globalThis.fetch = async () => {
    at.push(Date.now());
    return at.length === 1 ? new Response('', { status: 400 }) : new Response(piece('a') + DONE);
  };
  const work = read(chatOf('http://localhost/v1', { fetch, gap: 1100 }));
  await vi.advanceTimersByTimeAsync(1100);
  await work;
  expect(at).toEqual([0, 1100]);
});
test('who leaves the queue gives the place back, and is never sent', async () => {
  const { at, provider } = clocked();
  const first = read(provider);
  const controller = new AbortController();
  const waiting = Array.from({ length: 5 }, () => failure(read(provider, controller.signal)));
  await vi.advanceTimersByTimeAsync(10);
  controller.abort();
  await Promise.all([first, ...waiting]);
  const next = read(provider);
  await vi.advanceTimersByTimeAsync(6600);
  await next;
  expect(at).toHaveLength(2);
});
test('fifteen who leave take no time from those who come after', async () => {
  const { at, provider } = clocked();
  const first = read(provider);
  for (let round = 0; round < 3; round++) {
    const controller = new AbortController();
    const five = Array.from({ length: 5 }, () => failure(read(provider, controller.signal)));
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    await Promise.all(five);
  }
  await first;
  const others = Array.from({ length: 5 }, () => read(provider));
  await vi.advanceTimersByTimeAsync(5000);
  const last = read(provider);
  await vi.advanceTimersByTimeAsync(5000);
  await Promise.all([...others, last]);
  expect(at).toEqual([0, 1100, 2200, 3300, 4400, 5500, 6600]);
});
test('who leaves the middle of the queue does not let two go together', async () => {
  const { at, provider } = clocked();
  const controller = new AbortController();
  const [first, second] = [read(provider), read(provider)];
  const third = failure(read(provider, controller.signal));
  const fourth = read(provider);
  await vi.advanceTimersByTimeAsync(10);
  controller.abort();
  await vi.advanceTimersByTimeAsync(3000);
  await Promise.all([first, second, third, fourth]);
  expect(at).toEqual([0, 1100, 2200]);
});
test('a clock that goes back does not stop the queue', async () => {
  const { at, provider } = clocked();
  vi.setSystemTime(3_600_000);
  await read(provider);
  vi.setSystemTime(0);
  const next = read(provider);
  await vi.advanceTimersByTimeAsync(6600);
  await next;
  expect(at).toHaveLength(2);
});
