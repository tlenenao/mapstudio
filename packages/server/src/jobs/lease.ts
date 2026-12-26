import { JobFailed, type Lease } from './store.ts';

/** The data client only says that there was no token, and the reason counts: the Portal ended the session. */
export function notedLease(own: Lease) {
  let ended: JobFailed | null = null;
  // Each that was given: none may leave in a file.
  const tokens = new Set<string>();
  const noted = async (ask: () => Promise<{ token: string }>) => {
    try {
      const given = await ask();
      tokens.add(given.token);
      return given;
    } catch (error) {
      if (error instanceof JobFailed) ended = error;
      throw error;
    }
  };
  const lease: Lease = {
    freshToken: () => noted(() => own.freshToken()),
    refresh: (rejected) => noted(() => own.refresh(rejected)),
  };
  /** The end of the session in place of what it caused. */
  const reasonOf = (error: unknown): unknown => ended ?? error;
  return { lease, tokens, reasonOf };
}
