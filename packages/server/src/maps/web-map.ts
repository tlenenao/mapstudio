import { createHash } from 'node:crypto';
import { setImmediate as pause } from 'node:timers/promises';
import { createScale, type Reading, webMapOf as readWebMap, seeWebMap, type WebMap } from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { User } from '../identity.ts';
import { askPortal, createMemory } from '../portal.ts';

// Of 100 000 letters at most: 50 MB for the service.
const KEPT_MAPS = 200;
const KEPT_BY_PERSON = 40;
/** Answers in memory, for the service: the two exports and the writes already take most of its 300 MB. */
const ANSWERS_AT_ONCE = 3;
const MAX_WAIT_MS = 10_000;

export const markOf = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 11);
export const webMapOf = (data: unknown): WebMap | null => readWebMap(data, markOf);

/** Reads the answers one at a time, and lets the service do something else between two of them. */
function createReading() {
  let line: Promise<unknown> = Promise.resolve();
  return async <T>(response: Response, read: (data: unknown) => Reading<T>): Promise<T> => {
    const parts: Uint8Array[] = [];
    const weigh = createScale();
    // Leaving the loop cancels the rest.
    for await (const part of response.body ?? []) {
      weigh(part);
      parts.push(part);
    }
    const turn = line.then(async () => {
      await pause();
      const text = Buffer.concat(parts).toString('utf8');
      parts.length = 0;
      // The Portal gives nothing for an item without data.
      const data: unknown = text === '' ? null : JSON.parse(text);
      await pause();
      // ArcGIS gives its errors with status 200. For a missing item too, or a forbidden one.
      if ((data as { error?: unknown } | null)?.error)
        throw new ApiFailure('unavailable', { reason: 'PORTAL_ERROR' });
      const reading = read(data);
      let step = reading.next();
      while (!step.done) {
        await pause();
        step = reading.next();
      }
      return step.value;
    });
    line = turn.catch(() => {});
    return turn;
  };
}

/** One turn at a time for each owner, so that many maps of a person delay nobody else, and `atOnce` in all. */
function createTurns(atOnce: number) {
  const reading = new Set<unknown>();
  const waiting: { owner: unknown; start: () => void }[] = [];
  const next = () => {
    const at = waiting.findIndex(({ owner }) => !reading.has(owner));
    if (at < 0 || reading.size >= atOnce) return;
    for (const { owner, start } of waiting.splice(at, 1)) {
      reading.add(owner);
      start();
    }
  };
  return async <T>(owner: unknown, ask: () => Promise<T>): Promise<T> => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const one = { owner, start: resolve };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(one), 1);
      reject(new ApiFailure('unavailable', { reason: 'PORTAL_BUSY' }));
    }, MAX_WAIT_MS);
    waiting.push(one);
    next();
    await promise.finally(() => clearTimeout(timer));
    try {
      return await ask();
    } finally {
      reading.delete(owner);
      next();
    }
  };
}

export type MapReader = ReturnType<typeof createMapReader>;

/**
 * The maps of the Portal, as this person sees them. Null: not seen, and the log says why. `too-large`: only the
 * person can change it.
 */
export function createMapReader(portal: {
  portalUrl: string;
  fetch: typeof globalThis.fetch;
  now: () => Date;
}) {
  // A map that cannot be read is kept too: reading it again would cost as much, for nothing.
  const remember = createMemory<{ map: WebMap } | { refused: string }>({
    ...{ now: portal.now, answers: KEPT_MAPS, atOnce: Number.POSITIVE_INFINITY },
    share: { answers: KEPT_BY_PERSON, of: (key) => key.slice(key.indexOf('/')) },
  });
  const inTurn = createTurns(Number.POSITIVE_INFINITY);
  // Not while the Portal is thinking: three people whose maps are slow would keep the others from theirs.
  const receiving = createTurns(ANSWERS_AT_ONCE);
  const readNext = createReading();
  const reading: typeof readNext = (response, read) => receiving(response, () => readNext(response, read));

  async function ask(token: string, item: string): Promise<{ map: WebMap } | { refused: string }> {
    try {
      const map = await seeWebMap(
        {
          // With the token that shows the map: what the person cannot see is not known.
          ask: async (path, read) => reading(await askPortal(portal, token, path), read),
          now: () => performance.now(),
          mark: markOf,
          isNotShown: (error) => ['PORTAL_ERROR', 'SyntaxError'].includes(reasonOf(error)),
        },
        item,
      );
      return { map };
    } catch (error) {
      const refused = reasonOf(error);
      if (refused === 'MAP_TOO_LARGE' || refused === 'NOT_A_WEB_MAP') return { refused };
      throw error;
    }
  }
  return async (
    { username }: Pick<User, 'username'>,
    token: string,
    item: string,
    log: Pick<FastifyBaseLogger, 'warn'>,
    isFresh = false,
  ): Promise<WebMap | 'too-large' | null> => {
    try {
      // By person: another one may not see this map.
      const key = `${item}/${username}`;
      const found = await remember(key, () => inTurn(username, () => ask(token, item)), isFresh);
      if (found && 'map' in found) return found.map;
      log.warn({ reason: found?.refused }, 'web map not seen');
      if (found?.refused === 'MAP_TOO_LARGE') return 'too-large';
    } catch (error) {
      log.warn({ reason: reasonOf(error) }, 'web map not seen');
    }
    return null;
  };
}
