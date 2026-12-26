import { isLayerAddress } from '@mapstudio/core';
import { createTrust } from '@mapstudio/data';
import type { FastifyBaseLogger } from 'fastify';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { User } from '../identity.ts';
import { createMemory } from '../portal.ts';

const TIMEOUT_MS = 5000;
// For all the layers of one request: the others are refused.
const MAX_WAIT_MS = 15_000;
const AT_ONCE = 4;
const MAX_BYTES = 2 * 1024 * 1024;
// Kept 5 minutes, as the identity: a layer closed to a person still opens these files to them until then.
const KEPT_ANSWERS = 5000;
const KEPT_EACH = 500;
const MAX_QUESTIONS = 50;

/** Those of these layers that the person reads, by their own token. */
export type LayerReader = (
  user: Pick<User, 'username'>,
  token: string,
  sources: readonly string[],
  log: Pick<FastifyBaseLogger, 'info'>,
) => Promise<Set<string>>;

const refused = (reason: string) => new ApiFailure('no-source-access', { reason });

async function readText(response: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop cancels the rest.
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > MAX_BYTES) throw refused('LAYER_TOO_LARGE');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * Asks each layer for its description, and keeps nothing of it but a yes. In doubt, a no. It cannot tell a layer that
 * hides some of its rows from this person: see deploy/README.md.
 */
export function createLayerReader({
  portalUrl,
  trustedUrls,
  publicUrls,
  fetch,
  now,
}: {
  portalUrl: string;
  trustedUrls: readonly string[];
  publicUrls: readonly string[];
  fetch: typeof globalThis.fetch;
  now: () => Date;
}): LayerReader {
  const isTrusted = createTrust([portalUrl, ...trustedUrls]);
  const isPublic = createTrust(publicUrls);
  const remember = createMemory<true>({
    ...{ now, answers: KEPT_ANSWERS, atOnce: MAX_QUESTIONS },
    share: { answers: KEPT_EACH, of: (key) => JSON.parse(key)[0] },
  });

  async function ask(token: string, address: string): Promise<true> {
    const response = await fetch(`${address}?f=json`, {
      // A public server never gets the token.
      headers: isTrusted(address) ? { 'X-Esri-Authorization': `Bearer ${token}` } : {},
      // A redirection would carry the token to another server.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw refused(`LAYER_HTTP_${response.status}`);
    }
    const body = JSON.parse(await readText(response)) as Record<string, unknown> | null;
    // ArcGIS gives its errors with status 200.
    if (body?.error) throw refused('LAYER_ERROR');
    if (typeof body?.type !== 'string' || body.id !== Number(address.split('/').at(-1)))
      throw refused('LAYER_ANSWER');
    return true;
  }

  return async ({ username }, token, sources, log) => {
    const readable = new Set<string>();
    const waiting = [...new Set(sources)].filter(
      (address) => isLayerAddress(address) && (isTrusted(address) || isPublic(address)),
    );
    const start = performance.now();
    const work = async () => {
      while (performance.now() - start < MAX_WAIT_MS) {
        const address = waiting.shift();
        if (address === undefined) return;
        const asked = performance.now();
        try {
          await remember(JSON.stringify([username, address]), () => ask(token, address));
          readable.add(address);
        } catch (error) {
          // Neither the address nor the message, which may hold anything.
          const ms = Math.round(performance.now() - asked);
          log.info({ reason: reasonOf(error), ms }, 'layer not read');
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    return readable;
  };
}
