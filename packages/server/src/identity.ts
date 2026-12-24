import { createHash } from 'node:crypto';
import { type Right, withinLimits } from '@mapstudio/core';
import { ApiFailure, reasonOf } from './failure.ts';

export type User = { username: string; rights: Right[] };

// What it means: a token revoked, or an account disabled, still opens the infographics of that person here for
// 5 minutes at most. So does a right, for someone who left its group. ArcGIS checks the token itself at each request for data.
const KEPT_MS = 5 * 60_000;
const KEPT_ANSWERS = 1000;
const TIMEOUT_MS = 5000;
// Unknown tokens asked at the same time. Beyond, 503: a flood must not reach the Portal.
const MAX_QUESTIONS = 50;

type Answer = { username?: unknown; groups?: unknown; error?: { code?: number } } | null;

/** Null: the Portal refused the token. */
export function createIdentity({
  portalUrl,
  fetch,
  now,
  adminGroupId,
  dataGroupId,
}: {
  portalUrl: string;
  fetch: typeof globalThis.fetch;
  now: () => Date;
  /** Null: nobody has the right. */
  adminGroupId: string | null;
  dataGroupId: string | null;
}): (token: string) => Promise<User | null> {
  // By fingerprint of the token. The token itself is kept nowhere.
  const kept = new Map<string, { user: User; at: number }>();
  const asked = new Map<string, Promise<User | null>>();

  // Of the groups, only the rights are kept. Whatever is not a group with an identifier counts for nothing.
  function rightsOf(groups: unknown): Right[] {
    const isIn = (wanted: string | null) =>
      wanted !== null && Array.isArray(groups) && groups.some((group) => group?.id === wanted);
    if (isIn(adminGroupId)) return ['indicators', 'settings'];
    return isIn(dataGroupId) ? ['indicators'] : [];
  }

  async function ask(token: string): Promise<User | null> {
    const response = await fetch(`${portalUrl}/sharing/rest/community/self?f=json`, {
      headers: { 'X-Esri-Authorization': `Bearer ${token}` },
      // A redirection would carry the token to another server.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status >= 500 || response.status === 429) {
      await response.body?.cancel();
      throw new ApiFailure('unavailable', { reason: `PORTAL_HTTP_${response.status}` });
    }
    const body = (await response.json()) as Answer;
    // ArcGIS gives its errors with status 200.
    if (body?.error) {
      const { code } = body.error;
      if (code === 498 || code === 499 || code === 401 || code === 403) return null;
      throw new ApiFailure('unavailable', { reason: 'PORTAL_ERROR' });
    }
    const username = body?.username;
    if (typeof username !== 'string' || username === '' || username.length > 256 || !withinLimits(username))
      throw new ApiFailure('unavailable', { reason: 'PORTAL_ANSWER' });
    // As it is, neither folded nor normalised: some identity stores tell two accounts apart by the case alone,
    // and merging them would give one the work of the other.
    return { username, rights: rightsOf(body?.groups) };
  }

  return async (token) => {
    const key = createHash('sha256').update(token).digest('base64');
    const start = now().getTime();
    const known = kept.get(key);
    // Negative when the clock went back.
    const age = known ? start - known.at : -1;
    if (known && age >= 0 && age < KEPT_MS) return known.user;
    kept.delete(key);
    const current = asked.get(key);
    if (current) return current;
    if (asked.size >= MAX_QUESTIONS) throw new ApiFailure('unavailable', { reason: 'PORTAL_BUSY' });
    const question = ask(token)
      .catch((error) => {
        // Without the message, which may hold anything the Portal sent.
        throw new ApiFailure('unavailable', { reason: reasonOf(error) });
      })
      .finally(() => asked.delete(key));
    asked.set(key, question);
    const user = await question;
    if (user) {
      kept.set(key, { user, at: start });
      // The oldest first: a Map keeps the order of insertion.
      if (kept.size > KEPT_ANSWERS) kept.delete(kept.keys().next().value as string);
    }
    return user;
  };
}
