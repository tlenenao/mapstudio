import { ArcGISRequestError, rawRequest } from '@esri/arcgis-rest-request';
import { DataError } from '../planner/plan.ts';
import { createTokenGate, type TokenSource } from './token.ts';

export type Json = Record<string, unknown>;
/** Sends a request to a layer, or to its `/query`, and gives the JSON object of the answer. */
export type Send = (
  url: string,
  params: Readonly<Record<string, string>>,
  signal: AbortSignal,
) => Promise<Json>;

const TIMEOUT_MS = 30_000;
const PER_LAYER = 4;
// 100,000 rows in one page, at 670 bytes each: a number and three texts of 150 characters, with their names.
const MAX_BYTES = 64 * 2 ** 20;
// The library acts on its own at other addresses, such as `portals/self`, and a layer never needs them.
const LAYER = /^([^?#]+\/(?:Map|Feature)Server\/\d+)(?:\/query)?$/i;

export const objectOf = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? { ...value } : {};

/** Rejects as soon as the signal aborts, whatever `work` does then. Already aborted: `work` never starts. */
export function abortable<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new DataError('aborted'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    const end = () => signal.removeEventListener('abort', stop);
    work().then(resolve, reject).finally(end);
  });
}

/** At most `size` works at once, the others in order. */
function createQueue(size: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> => {
    if (running < size) running++;
    else {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal.removeEventListener('abort', leave);
          resolve();
        };
        const leave = () => {
          waiting.splice(waiting.indexOf(start), 1);
          reject(new DataError('aborted'));
        };
        signal.addEventListener('abort', leave, { once: true });
        waiting.push(start);
      });
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      // The next one takes this place.
      if (next) next();
      else running--;
    }
  };
}

const failureOf = (code: number) => {
  if (code === 498 || code === 499) return new DataError('token');
  return new DataError(code === 401 || code === 403 ? 'denied' : 'query');
};
/** From what the library throws. It quotes the server and holds the parameters: nothing of it is kept. */
function readFailure(error: unknown): DataError {
  if (error instanceof DataError) return error;
  if (!(error instanceof ArcGISRequestError)) return new DataError('unreachable');
  const status = Number(/^HTTP (\d+)/.exec(String(error.code))?.[1]);
  if (status >= 500 || status === 429) return new DataError('unreachable');
  const { code } = objectOf(objectOf(error.response).error);
  return failureOf(Number(code) || status);
}
/** Like `text()`, which has no limit: a very large answer would exhaust the memory of the page. */
async function textOf({ body }: Response): Promise<string> {
  const reader = body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_BYTES) {
      reader?.cancel().catch(() => {});
      throw new DataError('unexpected');
    }
    text += decoder.decode(value, { stream: true });
  }
}
function readAnswer(text: string): Json {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {} // same error as below
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new DataError('unexpected');
  // ArcGIS gives its errors with a status of 200.
  if ('error' in json) throw failureOf(Number(objectOf(json.error).code));
  return json as Json;
}

/**
 * `rawRequest` and not `request`: the latter reports an answer that is not an object as a network failure. The
 * token goes in the parameters: given as an authentication, it would be sent wherever the library decides.
 */
async function post(url: string, params: Json, signal: AbortSignal): Promise<Json> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
  const either = AbortSignal.any([signal, timeout.signal]);
  try {
    const text = await abortable(either, async () => {
      try {
        const response = await rawRequest(url, {
          params: { ...params, f: 'json' },
          // A redirection would send the token to a server that nobody chose.
          fetchOptions: { method: 'POST', signal: either, redirect: 'error', credentials: 'omit' },
        });
        return await textOf(response);
      } catch (error) {
        throw readFailure(error);
      }
    });
    return readAnswer(text);
  } catch (error) {
    if (signal.aborted) throw new DataError('aborted');
    throw timeout.signal.aborted ? new DataError('timeout') : error;
  } finally {
    clearTimeout(timer);
  }
}

export function createRequester(tokens: TokenSource, trustedUrls: readonly string[]): Send {
  const gate = createTokenGate(tokens, trustedUrls);
  const queues = new Map<string, ReturnType<typeof createQueue>>();

  return async (url, params, signal) => {
    const layer = LAYER.exec(url)?.[1];
    if (layer === undefined) throw new DataError('unexpected');
    if (signal.aborted) throw new DataError('aborted');
    const queue = queues.get(layer) ?? createQueue(PER_LAYER);
    queues.set(layer, queue);
    return queue(signal, async () => {
      const send = (token: string) => post(url, token ? { ...params, token } : params, signal);
      const token = await abortable(signal, () => gate.getToken(url));
      try {
        return await send(token);
      } catch (error) {
        if ((error as DataError).code !== 'token') throw error;
        // A server that is not trusted wants a token: it gets none, and none is renewed for it.
        if (!token) throw new DataError('denied');
      }
      return send(await abortable(signal, () => gate.refresh(token)));
    });
  };
}
