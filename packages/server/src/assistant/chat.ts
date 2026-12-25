import { z } from 'zod';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { Message, Provider, ProviderCall, Usage } from './gateway.ts';

// An answer of 16,000 characters, the most that is accepted.
const MAX_TOKENS = 4096;
// Of a whole stream: each token comes in some 250 characters of JSON.
const MAX_STREAM = 4_000_000;
const MAX_WAITING = 5;
const MAX_RETRY_MS = 5000;
// The answer lacks its end, or is not that of the model.
const CUT_SHORT = ['length', 'model_length', 'content_filter', 'error'];
// Their documentation gives `none`. Another model may refuse the field, or this value.
const THINKERS = ['mistral-small-2603', 'mistral-small-4-0-26-03', 'mistral-medium-3-5'];

const chunkSchema = z.object({
  choices: z.array(
    z.object({
      delta: z.object({
        // A list when the model thinks: its thoughts, then its text.
        content: z
          .union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))])
          .nullish(),
      }),
      finish_reason: z.string().nullish(),
    }),
  ),
  usage: z
    .object({ prompt_tokens: z.int().min(0), completion_tokens: z.int().min(0) })
    .nullish()
    .catch(null),
});

// Only a code: the message of an error may hold the headers, so the key, and the body of an answer may repeat it.
const unavailable = (reason: string) => new ApiFailure('unavailable', { reason: `PROVIDER_${reason}` });
const failed = (error: unknown) => (error instanceof ApiFailure ? error : unavailable(reasonOf(error)));

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const leave = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', leave);
      resolve();
    }, ms);
    if (signal.aborted) leave();
    else signal.addEventListener('abort', leave, { once: true });
  });

/** `before` never fails. */
const after = (before: Promise<unknown>, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const leave = () => reject(signal.reason);
    signal.addEventListener('abort', leave, { once: true });
    void before.then(() => {
      signal.removeEventListener('abort', leave);
      resolve();
    });
  });

/** The data of each event of a stream, up to its end. A stream that stops before is a failure. */
async function* eventsOf(body: ReadableStream<Uint8Array> | null): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  let received = 0;
  // `break` and `return` also cancel the request.
  for await (const bytes of body ?? []) {
    received += bytes.length;
    if (received > MAX_STREAM) throw unavailable('TOO_LONG');
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n');
    rest = lines.pop() as string;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      yield data;
    }
  }
  throw unavailable('CUT');
}

// For a provider that does not take the schema apart.
function withSchema(messages: readonly Message[], schema: object): Message[] {
  const rule = `Réponds par un seul objet JSON, conforme à ce schéma JSON :\n${JSON.stringify(schema)}`;
  const [first, ...others] = messages;
  return first?.role === 'system'
    ? [{ role: 'system', content: `${first.content}\n\n${rule}` }, ...others]
    : [{ role: 'system', content: rule }, ...messages];
}

/**
 * Any provider that speaks as `/chat/completions` does. It has no time limit of its own: the caller must give `ask` a
 * signal that has one, or a provider that stays silent keeps the request open.
 */
export function createChat({
  name,
  url,
  key,
  model,
  fetch,
  gap,
  now,
}: {
  name: Provider['name'];
  url: string;
  /** Null: no header for it. */
  key: string | null;
  model: string;
  fetch: typeof globalThis.fetch;
  /** The least time between two requests, in milliseconds. */
  gap: number;
  now: () => Date;
}): Provider {
  // In memory: one process only (ADR-30).
  let lastStart = Number.NEGATIVE_INFINITY;
  let waiting = 0;
  // Settled once all those of the queue have left it.
  let queue: Promise<unknown> = Promise.resolve();
  // Whether the provider takes a schema. Undefined: not known yet. Kept until the service stops.
  let takesSchema: boolean | undefined;

  // One by one: each waits for the one before, then for the time that is left. Who gives up takes no time.
  async function takeTurn(signal: AbortSignal) {
    signal.throwIfAborted();
    const left = () => lastStart + gap - now().getTime();
    if (waiting > 0 || left() > 0) {
      if (waiting >= MAX_WAITING) throw new ApiFailure('busy', { reason: 'PROVIDER_QUEUE' });
      const before = queue;
      const mine = Promise.withResolvers<void>();
      queue = Promise.all([before, mine.promise]);
      waiting++;
      try {
        await after(before, signal);
        // At most one gap: the clock may have gone back.
        await sleep(Math.min(left(), gap), signal);
      } finally {
        waiting--;
        mine.resolve();
      }
    }
    lastStart = now().getTime();
  }
  async function post({ messages, schema, temperature }: ProviderCall, strict: boolean, signal: AbortSignal) {
    await takeTurn(signal);
    const response = await fetch(`${url.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key !== null && { authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify({
        model,
        messages: strict ? messages : withSchema(messages, schema),
        response_format: strict
          ? { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema } }
          : { type: 'json_object' },
        stream: true,
        temperature,
        max_tokens: MAX_TOKENS,
        ...(THINKERS.includes(model) && { reasoning_effort: 'none' }),
      }),
      // A redirection would carry the request to another server.
      redirect: 'error',
      signal,
    });
    if (!response.ok) await response.body?.cancel();
    return response;
  }
  // Null: no second attempt.
  function delayOf({ headers }: Response): number | null {
    const time = headers.get('retry-after') ?? '';
    if (/^\d+$/.test(time)) return Number(time) * 1000 <= MAX_RETRY_MS ? Number(time) * 1000 : null;
    // `Date.parse` also reads "1.5" and "-1", as days of the past.
    const ms = /[a-z]/i.test(time) ? Date.parse(time) - now().getTime() : Number.NaN;
    return ms <= MAX_RETRY_MS ? Math.max(ms, 0) : null;
  }
  async function send(call: ProviderCall, signal: AbortSignal): Promise<Response> {
    const isBusy = ({ status }: Response) => status === 429 || status === 503;
    let mayRetry = true;
    const attempt = async (strict: boolean): Promise<Response> => {
      const response = await post(call, strict, signal);
      const delay = isBusy(response) && mayRetry ? delayOf(response) : null;
      if (delay === null) return response;
      mayRetry = false;
      await sleep(delay, signal);
      return attempt(strict);
    };
    let strict = takesSchema !== false;
    let response = await attempt(strict);
    if (strict && (response.status === 400 || response.status === 422)) {
      strict = false;
      response = await attempt(strict);
    }
    // Refused once after it was accepted: this schema, not all of them.
    if (response.ok) takesSchema ??= strict;
    else if (isBusy(response)) throw new ApiFailure('busy', { reason: `PROVIDER_HTTP_${response.status}` });
    else throw unavailable(`HTTP_${response.status}`);
    return response;
  }

  return {
    name,
    model,
    async *ask(call, signal) {
      let usage: Usage = null;
      try {
        const { body } = await send(call, signal);
        for await (const data of eventsOf(body)) {
          const { choices, usage: used } = chunkSchema.parse(JSON.parse(data));
          if (used) usage = { input: used.prompt_tokens, output: used.completion_tokens };
          for (const { delta, finish_reason } of choices.slice(0, 1)) {
            if (finish_reason && CUT_SHORT.includes(finish_reason)) throw unavailable('CUT_SHORT');
            const { content } = delta;
            const text = Array.isArray(content)
              ? content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('')
              : content;
            if (text) yield text;
          }
        }
      } catch (error) {
        throw failed(error);
      }
      return usage;
    },
  };
}
