import { isLayerAddress } from '@mapstudio/core';
import { createTrust } from '@mapstudio/data';
import type { FastifyBaseLogger } from 'fastify';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { User } from '../identity.ts';
import { createMemory } from '../portal.ts';

const TIMEOUT_MS = 5000;
// For all the layers of one request: nothing is known of the others.
const MAX_WAIT_MS = 15_000;
const AT_ONCE = 10;
const MAX_BYTES = 2 * 1024 * 1024;
// Kept 5 minutes, as the identity: a layer closed to a person still opens these files to them until then.
const KEPT_ANSWERS = 5000;
const KEPT_EACH = 500;
// Of everyone together.
const MAX_QUESTIONS = 200;

/** `unknown`: the layer did not say. It is not read either, but the person may ask again. */
export type Reading = 'read' | 'refused' | 'unknown';
/** Whether the person reads each of these layers, by their own token. */
export type LayerReader = (
  user: Pick<User, 'username'>,
  token: string,
  sources: readonly string[],
  log: Pick<FastifyBaseLogger, 'info'>,
) => Promise<Map<string, Reading>>;

const REFUSED = 'LAYER_REFUSED_';
const refused = (reason: string) => new ApiFailure('no-source-access', { reason: `${REFUSED}${reason}` });
const silent = (code: unknown) => new ApiFailure('unavailable', { reason: `LAYER_${code}` });
const isPassing = (code: unknown) => typeof code === 'number' && (code >= 500 || code === 429);

async function readText(response: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop cancels the rest.
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > MAX_BYTES) throw refused('TOO_LARGE');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * Asks each layer for its description, and keeps nothing of it but a yes. In doubt, it is not read. Few layers say
 * that they hide some of their rows from this person: see deploy/README.md.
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
      throw isPassing(response.status) ? silent(response.status) : refused(`HTTP_${response.status}`);
    }
    const text = await readText(response);
    let body: Record<string, unknown> | null;
    try {
      body = JSON.parse(text);
    } catch {
      // A page to sign in.
      throw refused('ANSWER');
    }
    // ArcGIS gives its errors with status 200.
    const { code } = (body?.error ?? {}) as { code?: unknown };
    if (body?.error) throw isPassing(code) ? silent(code) : refused('ERROR');
    if (typeof body?.type !== 'string' || body.id !== Number(address.split('/').at(-1)))
      throw refused('ANSWER');
    const { capabilities, ownershipBasedAccessControlForFeatures: rows } = body;
    if (typeof capabilities !== 'string' || !capabilities.split(/\s*,\s*/).includes('Query'))
      throw refused('NO_QUERY');
    // Each person has their own rows: these figures are not theirs.
    if ((rows as { allowOthersToQuery?: unknown } | null | undefined)?.allowOthersToQuery === false)
      throw refused('OWN_ROWS');
    return true;
  }

  return async ({ username }, token, sources, log) => {
    const found = new Map<string, Reading>();
    const waiting: string[] = [];
    for (const address of new Set(sources)) {
      const isKnown = isLayerAddress(address) && (isTrusted(address) || isPublic(address));
      found.set(address, isKnown ? 'unknown' : 'refused');
      if (isKnown) waiting.push(address);
    }
    const start = performance.now();
    const work = async () => {
      while (performance.now() - start < MAX_WAIT_MS) {
        const address = waiting.shift();
        if (address === undefined) return;
        const asked = performance.now();
        try {
          await remember(JSON.stringify([username, address]), () => ask(token, address));
          found.set(address, 'read');
        } catch (error) {
          // Neither the address nor the message, which may hold anything.
          const ms = Math.round(performance.now() - asked);
          const reason = reasonOf(error);
          if (reason.startsWith(REFUSED)) found.set(address, 'refused');
          log.info({ reason, ms }, 'layer not read');
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    return found;
  };
}
