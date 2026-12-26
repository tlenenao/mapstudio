import { createHash } from 'node:crypto';
import { type Right, withinLimits } from '@mapstudio/core';
import { ApiFailure } from './failure.ts';
import { askPortal, createMemory } from './portal.ts';

/** `groups`: the identifiers of those of the person, 512 at most. */
export type User = { username: string; rights: Right[]; groups: string[] };

// Kept 5 minutes. What it means: a token revoked, or an account disabled, still opens the infographics of that person
// here for 5 minutes at most. So does a right, or an infographic or a style shared with a group, for someone who left
// the group.
// ArcGIS checks the token itself at each request for data.
const KEPT_ANSWERS = 1000;
const MAX_QUESTIONS = 50;
// What the Portal allows to one person.
const MAX_GROUPS = 512;

type Answer = { username?: unknown; groups?: unknown; error?: { code?: number } } | null;

/** Null: the Portal refused the token. */
export function createIdentity({
  adminGroupId,
  dataGroupId,
  ...portal
}: {
  portalUrl: string;
  fetch: typeof globalThis.fetch;
  now: () => Date;
  /** Null: nobody has the right. */
  adminGroupId: string | null;
  dataGroupId: string | null;
}): (token: string) => Promise<User | null> {
  // By fingerprint of the token. The token itself is kept nowhere.
  const remember = createMemory<User>({ now: portal.now, answers: KEPT_ANSWERS, atOnce: MAX_QUESTIONS });

  // Whatever is not a group with an identifier counts for nothing.
  function membershipOf(groups: unknown): Pick<User, 'rights' | 'groups'> {
    const ids = new Set<unknown>(Array.isArray(groups) ? groups.map((group) => group?.id) : []);
    const isIn = (wanted: string | null) => wanted !== null && ids.has(wanted);
    const rights: Right[] = isIn(adminGroupId)
      ? ['indicators', 'settings']
      : isIn(dataGroupId)
        ? ['indicators']
        : [];
    const isItem = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
    return { rights, groups: [...ids].filter(isItem).slice(0, MAX_GROUPS) };
  }

  async function ask(token: string): Promise<User | null> {
    const response = await askPortal(portal, token, 'community/self');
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
    return { username, ...membershipOf(body?.groups) };
  }

  return (token) => remember(createHash('sha256').update(token).digest('base64'), () => ask(token));
}
