import { ArcGISRequestError, rawRequest } from '@esri/arcgis-rest-request';
import { DataError } from '../planner/plan.ts';
import { createTokenGate, type TokenGate, type TokenSource } from './token.ts';

export type Json = Record<string, unknown>;
/** The bytes that answers may still take, together. Negative once they took more. */
export type Room = { left: number };
/** Sends a request to a layer, or to its `/query`, and gives the JSON object of the answer. */
export type Send = (
  url: string,
  params: Readonly<Record<string, string>>,
  signal: AbortSignal,
  room?: Room,
) => Promise<Json>;

const TIMEOUT_MS = 30_000;
const PER_LAYER = 4;
const PICTURES = 4;
// 100,000 rows in one page, at 670 bytes each: a number and three texts of 150 characters, with their names.
const MAX_BYTES = 64 * 2 ** 20;
const MAX_PICTURE_BYTES = 5 * 2 ** 20;
// The library acts on its own at other addresses, such as `portals/self`, and a layer never needs them.
const LAYER = /^([^?#]+\/(?:Map|Feature)Server\/\d+)(?:\/query)?$/i;

export const objectOf = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? { ...value } : {};
export const isCut = (page: Json): boolean =>
  page.exceededTransferLimit === true || objectOf(page.properties).exceededTransferLimit === true;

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
  if (code === 401) return new DataError('sign-in-needed');
  return new DataError(code === 403 ? 'denied' : 'query');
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
/** The body has no limit of its own: a very large answer would exhaust the memory of the page. */
async function* partsOf({ body }: Response, room: Room) {
  const reader = body?.getReader();
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done) return;
    room.left -= value.length;
    if (room.left < 0) {
      reader?.cancel().catch(() => {});
      throw new DataError('unexpected');
    }
    yield value;
  }
}
async function textOf(response: Response, room: Room): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const part of partsOf(response, room)) text += decoder.decode(part, { stream: true });
  return text + decoder.decode();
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

export const readJson = async (response: Response, room: Room = { left: MAX_BYTES }) =>
  readAnswer(await textOf(response, room));
/** Only an image of points: a drawing may hold a script. */
async function readPicture(response: Response): Promise<Blob> {
  const room = { left: MAX_PICTURE_BYTES };
  const [type] =
    /^image\/(?:png|jpe?g|gif|webp|bmp)\b/i.exec(response.headers.get('content-type') ?? '') ?? [];
  if (!type) {
    // An error, maybe that of the token.
    readAnswer(await textOf(response, room));
    throw new DataError('unexpected');
  }
  const parts = [];
  for await (const part of partsOf(response, room)) parts.push(part);
  return new Blob(parts, { type });
}

/** The bytes of a file. Null: it has more than `most`. Its content is for the caller to check. */
export async function readFile(response: Response, most: number): Promise<Uint8Array | null> {
  const room = { left: most };
  const parts = [];
  try {
    for await (const part of partsOf(response, room)) parts.push(part);
  } catch (error) {
    if (room.left < 0) return null;
    throw error;
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/**
 * `rawRequest` and not `request`: the latter reports an answer that is not an object as a network failure. The
 * token goes in the parameters: given as an authentication, it would be sent wherever the library decides. In a GET,
 * the library moves it to a header: it never is in an address.
 */
export async function exchange<T>(
  method: 'GET' | 'POST',
  url: string,
  params: Json,
  signal: AbortSignal,
  read: (response: Response) => Promise<T>,
  longest = TIMEOUT_MS,
): Promise<T> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), longest);
  const either = AbortSignal.any([signal, timeout.signal]);
  try {
    return await abortable(either, async () => {
      try {
        const response = await rawRequest(url, {
          params: { ...params, f: 'json' },
          requestFlags: { useXEsriAuthorizationHeader: method === 'GET' },
          // A redirection would send the token to a server that nobody chose.
          fetchOptions: { method, signal: either, redirect: 'error', credentials: 'omit' },
        });
        return await read(response);
      } catch (error) {
        throw readFailure(error);
      }
    });
  } catch (error) {
    if (signal.aborted) throw new DataError('aborted');
    throw timeout.signal.aborted ? new DataError('timeout') : error;
  } finally {
    clearTimeout(timer);
  }
}

/** Sends with the token, and once more with a new one if it is refused. */
export async function withToken<T>(
  gate: TokenGate,
  url: string,
  params: Json,
  signal: AbortSignal,
  send: (params: Json) => Promise<T>,
): Promise<T> {
  const sendWith = (token: string) =>
    send(token ? { ...params, token } : params).catch((error: DataError) => {
      // A server that is not trusted wants a token: it gets none, and none is renewed for it.
      if (!token && error.code === 'token') throw new DataError('sign-in-needed');
      throw token && error.code === 'sign-in-needed' ? new DataError('denied') : error;
    });
  const token = await abortable(signal, () => gate.getToken(url));
  try {
    return await sendWith(token);
  } catch (error) {
    if ((error as DataError).code !== 'token') throw error;
  }
  return sendWith(await abortable(signal, () => gate.refresh(token)));
}

export function createRequester(tokens: TokenSource, trustedUrls: readonly string[]): Send {
  const gate = createTokenGate(tokens, trustedUrls);
  const queues = new Map<string, ReturnType<typeof createQueue>>();

  return async (url, params, signal, room) => {
    const layer = LAYER.exec(url)?.[1];
    if (layer === undefined) throw new DataError('unexpected');
    if (signal.aborted) throw new DataError('aborted');
    const queue = queues.get(layer) ?? createQueue(PER_LAYER);
    queues.set(layer, queue);
    return queue(signal, () =>
      withToken(gate, url, params, signal, (all) =>
        exchange('POST', url, all, signal, (response) => readJson(response, room)),
      ),
    );
  };
}

export type PortalRequester = {
  /** `path`: under `/sharing/rest`, made by this package only. */
  json(path: string, params: Readonly<Record<string, string>>, signal: AbortSignal): Promise<Json>;
  /** At most `PICTURES` at once, so that a list of them does not hold a search. */
  picture(path: string, signal: AbortSignal): Promise<Blob>;
};
/** The portal documents its readings as GET only. */
export function createPortalRequester(
  tokens: TokenSource,
  trustedUrls: readonly string[],
  portalUrl: string,
): PortalRequester {
  const gate = createTokenGate(tokens, trustedUrls);
  const queue = createQueue(PICTURES);
  const root = `${portalUrl.replace(/\/+$/, '')}/sharing/rest`;
  const get = <T>(
    path: string,
    params: Json,
    signal: AbortSignal,
    read: (response: Response) => Promise<T>,
  ) => withToken(gate, root + path, params, signal, (all) => exchange('GET', root + path, all, signal, read));
  return {
    json: (path, params, signal) => get(path, params, signal, (response) => readJson(response)),
    picture: async (path, signal) => {
      if (signal.aborted) throw new DataError('aborted');
      return queue(signal, () => get(path, {}, signal, readPicture));
    },
  };
}
