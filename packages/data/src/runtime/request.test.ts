import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DataError } from '../planner/plan.ts';
import { createRequester } from './request.ts';
import type { TokenSource } from './token.ts';

const LAYER = 'https://portal.example/server/rest/services/A/MapServer/0';
const FOREIGN = 'https://other.example/server/rest/services/A/MapServer/0';
const TOKEN = 'secret-token-1';
const RENEWED = 'secret-token-2';

type Call = { url: string; init: RequestInit; params: Record<string, string> };
let calls: Call[];
/** Replaces fetch. The answer may depend on the rank of the request. */
function serve(answer: (call: Call, index: number) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call = {
      url: String(url),
      init,
      params: Object.fromEntries(new URLSearchParams(String(init.body))),
    };
    calls.push(call);
    return answer(call, calls.length - 1);
  });
}
const failure = (code: unknown, status = 200) =>
  Response.json({ error: { code, message: `refused ${TOKEN}`, details: [TOKEN] } }, { status });
/** Never answers, and only gives up when its signal says so. */
const silent = ({ init }: Call) =>
  new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')));
  });
const setup = (changes: Partial<TokenSource> = {}) => {
  const tokens = {
    freshToken: vi.fn(changes.freshToken ?? (async () => ({ token: TOKEN }))),
    refresh: vi.fn(changes.refresh ?? (async () => ({ token: RENEWED }))),
  };
  return { tokens, send: createRequester(tokens, ['https://portal.example/server']) };
};
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => {
      // Neither the token nor what the server said may leave with the error.
      const { cause, stack } = error;
      expect(JSON.stringify([error, error.message, cause, stack, { ...error }])).not.toMatch(
        /secret|refused /,
      );
      return error.code;
    },
  );
const never = new AbortController().signal;
const settle = () => new Promise((resolve) => setImmediate(resolve));
const logs = ['log', 'info', 'warn', 'error', 'debug'] as const;

beforeEach(() => {
  calls = [];
  for (const name of logs) vi.spyOn(console, name).mockImplementation(() => {});
});
afterEach(() => {
  // The library warns about deprecated options and about tokens given to it.
  for (const name of logs) expect(console[name]).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('one POST, the token in its body only, no cookie and no redirection', async () => {
  serve(() => Response.json({ count: 3 }));
  expect(await setup().send(`${LAYER}/query`, { where: '1=1' }, never)).toEqual({ count: 3 });
  expect(calls).toHaveLength(1);
  const [{ url, init, params }] = calls as [Call];
  expect(url).toBe(`${LAYER}/query`);
  expect(params).toEqual({ f: 'json', where: '1=1', token: TOKEN });
  // Followed, a redirection would send the body, hence the token, to a server that nobody chose.
  expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
  expect(JSON.stringify(init.headers)).not.toContain('secret');
});
test.each([
  [499, 200],
  [498, 200],
  [401, 200],
  [401, 401],
])(
  'a server that is not trusted gets no token, and cannot make it be renewed (%i, status %i)',
  async (code, status) => {
    serve((_, index) => (index === 0 ? Response.json({ count: 3 }) : failure(code, status)));
    const { send, tokens } = setup();
    await send(`${FOREIGN}/query`, {}, never);
    expect(await codeOf(send(`${FOREIGN}/query`, {}, never))).toBe('sign-in-needed');
    expect(calls.map(({ params }) => params)).toEqual([{ f: 'json' }, { f: 'json' }]);
    expect([tokens.freshToken, tokens.refresh].map(({ mock }) => mock.calls.length)).toEqual([0, 0]);
  },
);
test.each([
  'https://portal.example/server/sharing/rest/portals/self',
  'https://portal.example/server/rest/services/A/MapServer',
  'https://portal.example/server/rest/generateToken',
  `${LAYER}?token=x`,
])('only a layer is ever asked: %s', async (url) => {
  serve(() => Response.json({}));
  expect(await codeOf(setup().send(url, {}, never))).toBe('unexpected');
  expect(calls).toEqual([]);
});
test.each([
  [498, 200],
  [499, 200],
  ['498', 200],
  [498, 401],
])('a refused token (%s, status %i) is renewed, and the request sent once more', async (code, status) => {
  serve((_, index) => (index === 0 ? failure(code, status) : Response.json({ count: 1 })));
  const { send, tokens } = setup();
  expect(await send(LAYER, {}, never)).toEqual({ count: 1 });
  expect(tokens.refresh.mock.calls).toEqual([[TOKEN]]);
  expect(calls.map(({ params }) => params.token)).toEqual([TOKEN, RENEWED]);
});
test('a token refused twice ends there', async () => {
  serve(() => failure(498));
  expect(await codeOf(setup().send(LAYER, {}, never))).toBe('token');
  expect(calls).toHaveLength(2);
});
test('without a token nothing is sent', async () => {
  serve(() => Response.json({}));
  const freshToken = async () => {
    throw new Error(TOKEN);
  };
  expect(await codeOf(setup({ freshToken }).send(LAYER, {}, never))).toBe('token');
  expect(calls).toEqual([]);
});
test.each<[string, () => Response | Promise<Response>, string]>([
  ['error 403', () => failure(403), 'denied'],
  ['status 403', () => new Response('no', { status: 403 }), 'denied'],
  ['status 401', () => new Response('no', { status: 401 }), 'denied'],
  ['error 400', () => failure(400), 'query'],
  ['error 500', () => failure(500), 'query'],
  ['error without a code', () => Response.json({ error: null }), 'query'],
  ['status 404', () => new Response('', { status: 404 }), 'query'],
  ['status 503', () => new Response('<html>', { status: 503 }), 'unreachable'],
  ['status 503 in JSON', () => failure(503, 503), 'unreachable'],
  ['status 429', () => new Response('', { status: 429 }), 'unreachable'],
  ['no network', () => Promise.reject(new TypeError(`Failed to fetch ${TOKEN}`)), 'unreachable'],
  ['a page instead of JSON', () => new Response('<html>secret-token-1</html>'), 'unexpected'],
  ['nothing', () => new Response(''), 'unexpected'],
  ['null', () => new Response('null'), 'unexpected'],
  ['a list', () => new Response('[]'), 'unexpected'],
  ['a text', () => new Response('"secret-token-1"'), 'unexpected'],
  [
    'an answer cut short',
    () =>
      new Response(
        new ReadableStream({
          start: (controller) => {
            controller.enqueue(new TextEncoder().encode('{"count"'));
            controller.error(new TypeError('terminated'));
          },
        }),
      ),
    'unreachable',
  ],
])('%s', async (_, answer, code) => {
  serve(answer);
  expect(await codeOf(setup().send(LAYER, {}, never))).toBe(code);
  expect(calls).toHaveLength(1);
});

test('an answer that is too large is not read to its end', async () => {
  const MIB = 2 ** 20;
  let sent = 0;
  const cancelled = vi.fn();
  /** `size` MiB of spaces, then an object. */
  const answerOf = (size: number) =>
    new Response(
      new ReadableStream({
        pull: (controller) => {
          if (sent < size) controller.enqueue(new Uint8Array(MIB).fill(32));
          else {
            controller.enqueue(new TextEncoder().encode('{}'));
            controller.close();
          }
          sent++;
        },
        cancel: cancelled,
      }),
    );
  serve(() => answerOf(63));
  expect(await setup().send(LAYER, {}, never)).toEqual({});
  expect(cancelled).not.toHaveBeenCalled();
  sent = 0;
  serve(() => answerOf(200));
  expect(await codeOf(setup().send(LAYER, {}, never))).toBe('unexpected');
  expect(cancelled).toHaveBeenCalledTimes(1);
  expect(sent).toBeLessThan(70);
});
test('letters cut between two parts of an answer', async () => {
  const bytes = new TextEncoder().encode('{"name":"Bézier €"}');
  serve(
    () =>
      new Response(
        new ReadableStream({
          start: (controller) => {
            for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
            controller.close();
          },
        }),
      ),
  );
  expect(await setup().send(LAYER, {}, never)).toEqual({ name: 'Bézier €' });
});

test('thirty seconds for a request, its body included', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { send } = setup();
  serve(silent);
  const first = codeOf(send(LAYER, {}, never));
  await settle();
  vi.advanceTimersByTime(29_999);
  await settle();
  expect(calls[0]?.init.signal?.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(await first).toBe('timeout');
  // The headers arrive, the rest never does.
  serve(() => new Response(new ReadableStream()));
  const second = codeOf(send(LAYER, {}, never));
  await settle();
  vi.advanceTimersByTime(30_000);
  expect(await second).toBe('timeout');
  serve(() => Response.json({}));
  await send(LAYER, {}, never);
  expect(vi.getTimerCount()).toBe(0);
});
test('four requests at most at once for a layer, the others in order', async () => {
  const answers: ((response: Response) => void)[] = [];
  serve(() => new Promise((resolve) => answers.push(resolve)));
  const { send } = setup();
  const all = Array.from({ length: 6 }, (_, index) => send(`${LAYER}/query`, { rank: `${index}` }, never));
  const other = send(FOREIGN, {}, never);
  await settle();
  expect(calls.map(({ params }) => params.rank)).toEqual([undefined, '0', '1', '2', '3']);
  answers[2]?.(failure(400));
  expect(await codeOf(all[1] as Promise<unknown>)).toBe('query');
  await settle();
  expect(calls.at(-1)?.params.rank).toBe('4');
  while (answers.length < 7) {
    for (const answer of answers) answer(Response.json({}));
    await settle();
  }
  for (const answer of answers) answer(Response.json({}));
  await Promise.all([...all.filter((_, index) => index !== 1), other]);
  expect(calls).toHaveLength(7);
});

test('never more than four at once, over many requests', async () => {
  let running = 0;
  const most: number[] = [];
  serve(async () => {
    most.push(++running);
    await settle();
    running--;
    return Response.json({});
  });
  const { send } = setup();
  const wave = () => Array.from({ length: 10 }, () => send(LAYER, {}, never));
  const first = wave();
  await settle();
  await settle();
  // Some places have already gone from one request to the next.
  await Promise.all([...first, ...wave()]);
  expect([most.length, Math.max(...most), running]).toEqual([20, 4, 0]);
});

test('already cancelled: no token is even asked for', async () => {
  serve(() => Response.json({}));
  const { send, tokens } = setup();
  expect(await codeOf(send(LAYER, {}, AbortSignal.abort()))).toBe('aborted');
  expect([calls.length, tokens.freshToken.mock.calls.length]).toEqual([0, 0]);
});
test('cancelled while waiting for a token: rejected at once, and a late token is not used', async () => {
  let give = (_: { token: string }) => {};
  const freshToken = () => new Promise<{ token: string }>((resolve) => (give = resolve));
  serve(() => Response.json({}));
  const controller = new AbortController();
  const { send } = setup({ freshToken });
  const sent = codeOf(send(LAYER, {}, controller.signal));
  await settle();
  controller.abort();
  expect(await sent).toBe('aborted');
  // The sign-out case: the token arrives after all.
  give({ token: TOKEN });
  await settle();
  expect(calls).toEqual([]);
});
test('a token that arrives in the same turn as the cancellation is not used', async () => {
  const controller = new AbortController();
  const freshToken = async () => {
    queueMicrotask(() => controller.abort());
    return { token: TOKEN };
  };
  for (let turns = 0; turns < 8; turns++) {
    const late = new AbortController();
    const after = async () => {
      const wait = async (left: number): Promise<void> => (left ? wait(left - 1) : late.abort());
      void wait(turns);
      return { token: TOKEN };
    };
    let abortedAtSend = false;
    serve(() => {
      abortedAtSend ||= late.signal.aborted;
      return Response.json({});
    });
    expect(await codeOf(setup({ freshToken: after }).send(LAYER, {}, late.signal))).toBe('aborted');
    expect(abortedAtSend).toBe(false);
  }
  serve(() => Response.json({}));
  expect(await codeOf(setup({ freshToken }).send(LAYER, {}, controller.signal))).toBe('aborted');
});
test('cancelled in flight: the request is stopped', async () => {
  serve(silent);
  const controller = new AbortController();
  const sent = codeOf(setup().send(LAYER, {}, controller.signal));
  await settle();
  controller.abort();
  expect(await sent).toBe('aborted');
  expect(calls[0]?.init.signal?.aborted).toBe(true);
});
test('cancelled in flight, even if fetch ignores it or answers late', async () => {
  let answer = (_: Response) => {};
  serve(() => new Promise((resolve) => (answer = resolve)));
  const controller = new AbortController();
  const { send, tokens } = setup();
  const sent = codeOf(send(LAYER, {}, controller.signal));
  await settle();
  controller.abort();
  expect(await sent).toBe('aborted');
  // A late refusal must not start a renewal.
  answer(failure(498));
  await settle();
  expect([calls.length, tokens.refresh.mock.calls.length]).toEqual([1, 0]);
});
test('cancelled during the renewal: nothing is sent again', async () => {
  let give = (_: { token: string }) => {};
  const refresh = vi.fn(() => new Promise<{ token: string }>((resolve) => (give = resolve)));
  serve(() => failure(498));
  const controller = new AbortController();
  const sent = codeOf(setup({ refresh }).send(LAYER, {}, controller.signal));
  await settle();
  expect(refresh).toHaveBeenCalledTimes(1);
  controller.abort();
  expect(await sent).toBe('aborted');
  give({ token: RENEWED });
  await settle();
  expect(calls).toHaveLength(1);
});
test('cancelled in the queue: never sent, and the place goes to the next one', async () => {
  const answers: ((response: Response) => void)[] = [];
  serve(() => new Promise((resolve) => answers.push(resolve)));
  const { send } = setup();
  const running = Array.from({ length: 4 }, () => send(LAYER, {}, never));
  const controller = new AbortController();
  const waiting = codeOf(send(LAYER, { rank: 'cancelled' }, controller.signal));
  const next = send(LAYER, { rank: 'next' }, never);
  await settle();
  controller.abort();
  expect(await waiting).toBe('aborted');
  // The first place that is free is for the one that still waits.
  answers[0]?.(Response.json({}));
  await settle();
  expect(calls.at(-1)?.params.rank).toBe('next');
  for (const answer of answers) answer(Response.json({}));
  await Promise.all([...running, next]);
  expect(calls.map(({ params }) => params.rank)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    'next',
  ]);
});
