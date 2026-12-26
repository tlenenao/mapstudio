import { sampleContext } from '@mapstudio/core/testing';
import { expect, test, vi } from 'vitest';
import { ApiFailure, type SignedRequest } from '../persistence/api.ts';
import { BUSY_MS, createAsk } from './client.ts';

const turn = { request: 'en courbe', context: sampleContext(), history: [], step: 1, repair: null };
const live = () => new AbortController().signal;
const lines = (...events: object[]) => events.map((event) => `${JSON.stringify(event)}\n`).join('');
const bytes = (text: string) => new TextEncoder().encode(text);

/** The answer of the service, in these pieces. `isOpen`: the connection then stays open, without a word. */
function streaming(pieces: readonly Uint8Array[], { isOpen = false } = {}) {
  const cancel = vi.fn();
  const rest = [...pieces];
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const piece = rest.shift();
      if (piece) controller.enqueue(piece);
      else if (!isOpen) controller.close();
    },
    cancel,
  });
  const request = vi.fn<SignedRequest>(async () => new Response(body));
  return { ask: createAsk(request), request, cancel };
}
async function heard(ask: ReturnType<typeof createAsk>, signal = live()) {
  const says: string[] = [];
  const text = await ask(turn, (piece) => says.push(piece), signal);
  return { says, text };
}

test('one signed call, with the turn and the signal', async () => {
  const { ask, request } = streaming([bytes(lines({ text: 'fin' }))]);
  const signal = live();
  expect(await heard(ask, signal)).toEqual({ says: [], text: 'fin' });
  expect(request.mock.calls).toEqual([['POST', '/api/assistant/turns', { body: turn, signal }]]);
});

const SAYS = ['Évolution ', 'du délai\n', '😀 — « été »'];
const TEXT = '{"say":"Évolution du délai\\n😀 — « été »"}';
const whole = bytes(lines(...SAYS.map((say) => ({ say })), { text: TEXT }));
test('cut in two at any byte, within a line or a character', async () => {
  for (let at = 0; at <= whole.length; at++) {
    const { ask } = streaming([whole.slice(0, at), whole.slice(at)]);
    expect(await heard(ask), `at ${at}`).toEqual({ says: SAYS, text: TEXT });
  }
});
test('byte by byte', async () => {
  const { ask } = streaming(Array.from(whole, (byte) => Uint8Array.of(byte)));
  expect(await heard(ask)).toEqual({ says: SAYS, text: TEXT });
});
test('a connection that ends too early, at any byte: never an answer', async () => {
  // Without its last line feed, the last line is whole all the same.
  for (let at = 0; at < whole.length - 1; at++) {
    const { ask } = streaming([whole.slice(0, at)]);
    await expect(heard(ask), `at ${at}`).rejects.toThrow();
  }
  const { ask } = streaming([whole.slice(0, -1)]);
  expect((await heard(ask)).text).toBe(TEXT);
});
test('each piece is told as it comes, before the end', async () => {
  const { ask } = streaming([bytes(lines({ say: 'Un' }))], { isOpen: true });
  const onSay = vi.fn();
  ask(turn, onSay, live()).catch(() => {});
  await vi.waitFor(() => expect(onSay).toHaveBeenCalledExactlyOnceWith('Un'));
});
test('blank lines and other line ends', async () => {
  const { ask } = streaming([bytes('\n{"say":"Un"}\r\n\r\n{"text":"fin"}\r\n')]);
  expect(await heard(ask)).toEqual({ says: ['Un'], text: 'fin' });
});
test('the text ends it: what follows is not read, and the connection is let go', async () => {
  const { ask, cancel } = streaming([bytes(lines({ text: 'fin' }, { say: 'encore' }))], { isOpen: true });
  expect(await heard(ask)).toEqual({ says: [], text: 'fin' });
  expect(cancel).toHaveBeenCalledTimes(1);
});
test('an error of the service, before or after some words', async () => {
  for (const before of [[], [{ say: 'Un' }]]) {
    const { ask, cancel } = streaming([bytes(lines(...before, { error: 'quota' }))], { isOpen: true });
    await expect(heard(ask)).rejects.toMatchObject({ code: 'quota' });
    expect(cancel).toHaveBeenCalledTimes(1);
  }
  const refused = createAsk(async () => {
    throw new ApiFailure('quota');
  });
  await expect(heard(refused)).rejects.toMatchObject({ code: 'quota' });
});
test.each([
  ['a page of a proxy', bytes('<!doctype html>\n')],
  ['another shape', bytes(lines({ say: 'Un', token: 'x' }))],
  ['a text that is too long', bytes(lines({ text: 'a'.repeat(16_001) }))],
  ['bytes that are not text', Uint8Array.of(...bytes('{"say":"'), 0xff, ...bytes('"}\n'))],
])('%s: a failure, not an answer', async (_name, piece) => {
  await expect(heard(streaming([piece, bytes(lines({ text: 'fin' }))]).ask)).rejects.toThrow();
});
test('an answer without a body', async () => {
  await expect(heard(createAsk(async () => new Response(null)))).rejects.toThrow();
});
test('a line without end does not fill the memory', async () => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1;
      if (sent > 200) controller.error(new Error('read too far'));
      else controller.enqueue(new Uint8Array(65_536).fill(97));
    },
  });
  await expect(heard(createAsk(async () => new Response(body)))).rejects.toMatchObject({
    code: 'unavailable',
  });
  expect(sent).toBeLessThan(30);
});
test('once stopped, what still comes is not told', async () => {
  const stop = new AbortController();
  const { ask, cancel } = streaming([bytes(lines({ say: 'Un' })), bytes(lines({ say: 'deux' }))], {
    isOpen: true,
  });
  const says: string[] = [];
  const end = ask(
    turn,
    (piece) => {
      says.push(piece);
      stop.abort();
    },
    stop.signal,
  );
  await expect(end).rejects.toThrow();
  expect(says).toEqual(['Un']);
  expect(cancel).toHaveBeenCalledTimes(1);
});
test('busy, as just after a call that was stopped: asked once more, a moment later', async () => {
  vi.useFakeTimers();
  const answers = [
    () => Promise.reject(new ApiFailure('busy')),
    async () => new Response(bytes(lines({ text: 'fin' }))),
  ];
  const request = vi.fn<SignedRequest>(() => (answers.shift() ?? answers[0])?.() as Promise<Response>);
  const end = heard(createAsk(request));
  await vi.advanceTimersByTimeAsync(BUSY_MS);
  expect((await end).text).toBe('fin');
  expect(request).toHaveBeenCalledTimes(2);

  const always = vi.fn<SignedRequest>(() => Promise.reject(new ApiFailure('busy')));
  const refused = expect(heard(createAsk(always))).rejects.toMatchObject({ code: 'busy' });
  await vi.advanceTimersByTimeAsync(BUSY_MS);
  await refused;
  expect(always).toHaveBeenCalledTimes(2);

  // Stopped meanwhile: nothing is sent any more.
  const stop = new AbortController();
  const stopped = expect(heard(createAsk(always), stop.signal)).rejects.toThrow();
  stop.abort();
  await vi.advanceTimersByTimeAsync(BUSY_MS);
  await stopped;
  expect(always).toHaveBeenCalledTimes(3);
  vi.useRealTimers();
});
