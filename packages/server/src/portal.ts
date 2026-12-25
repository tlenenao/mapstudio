import { ApiFailure, reasonOf } from './failure.ts';

const KEPT_MS = 5 * 60_000;
const TIMEOUT_MS = 5000;

/** One question to the Portal, for the person who holds the token. */
export async function askPortal(
  { portalUrl, fetch }: { portalUrl: string; fetch: typeof globalThis.fetch },
  token: string,
  path: string,
): Promise<Response> {
  const response = await fetch(`${portalUrl}/sharing/rest/${path}?f=json`, {
    headers: { 'X-Esri-Authorization': `Bearer ${token}` },
    // A redirection would carry the token to another server.
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status >= 500 || response.status === 429) {
    await response.body?.cancel();
    throw new ApiFailure('unavailable', { reason: `PORTAL_HTTP_${response.status}` });
  }
  return response;
}

/**
 * The answers of the Portal, kept 5 minutes. `answers`: how many. `share`: how many of them for one owner.
 * `atOnce`: questions at the same time. Beyond, `unavailable`: a flood must not reach the Portal.
 * `isFresh`: asks again, even if a question is waiting, whose answer may be older.
 * Null is not kept, nor a failure, whose message stays here.
 */
export function createMemory<T>({
  now,
  answers,
  atOnce,
  share,
}: {
  now: () => Date;
  answers: number;
  atOnce: number;
  share?: { answers: number; of: (key: string) => string };
}): (key: string, ask: () => Promise<T | null>, isFresh?: boolean) => Promise<T | null> {
  const kept = new Map<string, { answer: T; at: number }>();
  const asked = new Map<string, Promise<T | null>>();
  return async (key, ask, isFresh = false) => {
    const start = now().getTime();
    const known = kept.get(key);
    // Negative when the clock went back.
    const age = known ? start - known.at : -1;
    if (!isFresh && known && age >= 0 && age < KEPT_MS) return known.answer;
    kept.delete(key);
    const current = asked.get(key);
    if (current && !isFresh) return current;
    if (asked.size >= atOnce) throw new ApiFailure('unavailable', { reason: 'PORTAL_BUSY' });
    let isLast = false;
    const question: Promise<T | null> = ask()
      .catch((error) => {
        // Without the message, which may hold anything the Portal sent.
        throw new ApiFailure('unavailable', { reason: reasonOf(error) });
      })
      .finally(() => {
        isLast = asked.get(key) === question;
        if (isLast) asked.delete(key);
      });
    asked.set(key, question);
    const answer = await question;
    if (answer && isLast) {
      kept.delete(key);
      kept.set(key, { answer, at: start });
      // The oldest first: a Map keeps the order of insertion.
      const mine = share ? [...kept.keys()].filter((one) => share.of(one) === share.of(key)) : [];
      if (share && mine.length > share.answers) kept.delete(mine[0] as string);
      if (kept.size > answers) kept.delete(kept.keys().next().value as string);
    }
    return answer;
  };
}
