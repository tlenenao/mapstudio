import { DataError } from '../planner/plan.ts';

/** What `auth` gives. */
export type TokenSource = {
  freshToken(): Promise<{ token: string }>;
  refresh(rejected?: string): Promise<{ token: string }>;
};
export type TokenGate = {
  /** Empty for a server that is not trusted. */
  getToken(url: string): Promise<string>;
  refresh(rejected: string): Promise<string>;
};

const withSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`);

/** Whether an address is under one of `trustedUrls`: same origin, and same path or below. */
export function createTrust(trustedUrls: readonly string[]): (address: string) => boolean {
  const trusted = trustedUrls.map((address) => new URL(address));
  return (address) => {
    const url = URL.parse(address);
    // An encoded slash could climb out of the path once decoded by the server.
    if (!url || /%2f|%5c/i.test(url.pathname)) return false;
    return trusted.some(
      ({ origin, pathname }) =>
        url.origin === origin && withSlash(url.pathname).startsWith(withSlash(pathname)),
    );
  };
}

/** Gives the token for the addresses under `trustedUrls` only. */
export function createTokenGate(source: TokenSource, trustedUrls: readonly string[]): TokenGate {
  const isTrusted = createTrust(trustedUrls);
  // The error of the source is dropped: it could quote a token.
  const read = async (answer: Promise<{ token: string }>) => {
    const token = await answer.then(
      (fresh) => fresh.token,
      () => '',
    );
    if (!token) throw new DataError('token');
    return token;
  };
  // Only while it lasts: no token is kept here.
  const renewing = new Map<string, Promise<string>>();
  return {
    getToken: async (url) => (isTrusted(url) ? read(source.freshToken()) : ''),
    refresh(rejected) {
      const running = renewing.get(rejected);
      if (running) return running;
      const renewed = read(source.refresh(rejected)).finally(() => renewing.delete(rejected));
      renewing.set(rejected, renewed);
      return renewed;
    },
  };
}
