/** OAuth server of an imaginary Portal, in memory. Its behaviours are hypotheses: no real Portal was observed. */
export const PORTAL = 'https://portal.example/portal';
/** The only registered application. */
export const CLIENT = 'mapstudio';
const OAUTH = `${PORTAL}/sharing/rest/oauth2`;

export type OAuthOptions = {
  // none: no refresh token in a renewal. soft: a new one, the old one still works. strict: the old one is refused.
  rotation: 'none' | 'soft' | 'strict';
  // denied: the person refuses, on the page of the Portal.
  failure: 'none' | 'http-500' | 'json-500' | 'refused' | 'network' | 'denied';
  expiresIn: number;
  /** Who is signed in at the Portal. */
  username: string;
  /** The longest refresh token that the organisation allows, in minutes. */
  maxMinutes: number;
};
export type OAuthCall = {
  path: string;
  params: Record<string, string>;
  method: string;
  query: string;
  credentials: string;
  redirect: string;
  keepalive: boolean;
};

export function createOAuthServer(initial: Partial<OAuthOptions> = {}) {
  const options: OAuthOptions = {
    rotation: 'none',
    failure: 'none',
    expiresIn: 1800,
    username: 'demo',
    maxMinutes: 129_600,
    ...initial,
  };
  const calls: OAuthCall[] = [];
  const codes = new Map<string, { challenge: string; redirectUri: string; minutes: number }>();
  const refreshTokens = new Set<string>();
  const accessTokens = new Set<string>();
  let count = 0;

  const error = (status: number, code: number) =>
    Response.json({ error: { code, error: 'invalid_request', message: 'refused', details: [] } }, { status });
  const issue = (minutes: number | null) => {
    count += 1;
    const token = `access-${count}`;
    accessTokens.add(token);
    const body: Record<string, unknown> = {
      access_token: token,
      expires_in: options.expiresIn,
      username: options.username,
      ssl: true,
    };
    if (minutes !== null) {
      body.refresh_token_expires_in = minutes * 60;
      body.refresh_token = `refresh-${count}`;
      refreshTokens.add(`refresh-${count}`);
    }
    return Response.json(body);
  };

  return {
    options,
    calls,
    accessTokens,
    /** Those that still work. */
    refreshTokens,
    /** What the sign-in page does when the person answers: the address to return to. */
    authorize(address: string): string {
      const { origin, pathname, searchParams: query } = new URL(address);
      if (origin + pathname !== `${OAUTH}/authorize`) throw new Error('authorize address expected');
      if (query.get('response_type') !== 'code') throw new Error('response type "code" expected');
      if (query.get('client_id') !== CLIENT) throw new Error('registered client expected');
      const redirectUri = query.get('redirect_uri') ?? '';
      if (query.get('code_challenge_method') !== 'S256') throw new Error('S256 expected');
      const back = new URL(redirectUri);
      const state = query.get('state') ?? '';
      if (options.failure === 'denied') {
        back.search = new URLSearchParams({ error: 'access_denied', state }).toString();
        return back.href;
      }
      count += 1;
      codes.set(`code-${count}`, {
        challenge: query.get('code_challenge') ?? '',
        redirectUri,
        // Two weeks, unless asked otherwise.
        minutes: Math.min(Number(query.get('expiration') ?? 20_160), options.maxMinutes),
      });
      back.search = new URLSearchParams({ code: `code-${count}`, state }).toString();
      return back.href;
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const { pathname, search } = new URL(request.url);
      const path = pathname.split('/').at(-1) ?? '';
      const params = Object.fromEntries(new URLSearchParams(await request.text()));
      const { method, credentials, redirect, keepalive } = request;
      calls.push({ path, params, method, query: search, credentials, redirect, keepalive });
      if (method !== 'POST' || ![`${OAUTH}/token`, `${OAUTH}/revokeToken`].includes(request.url)) {
        return new Response('Not found', { status: 404 });
      }
      if (options.failure === 'network') throw new TypeError('Failed to fetch');
      if (options.failure === 'http-500') return new Response('Bad gateway', { status: 502 });
      if (options.failure === 'json-500') return error(200, 500);
      if (options.failure === 'refused') return error(400, 400);
      if (params.f !== 'json' || params.client_id !== CLIENT) return error(400, 400);
      if (path === 'revokeToken') {
        refreshTokens.delete(params.auth_token ?? '');
        return Response.json({ success: true });
      }
      if (params.grant_type === 'refresh_token') {
        const token = params.refresh_token ?? '';
        if (!refreshTokens.has(token)) return error(400, 400);
        if (options.rotation === 'strict') refreshTokens.delete(token);
        return issue(options.rotation !== 'none' ? 130 : null);
      }
      if (params.grant_type !== 'authorization_code') return error(400, 400);
      const code = codes.get(params.code ?? '');
      codes.delete(params.code ?? '');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(params.code_verifier));
      const challenge = new Uint8Array(digest).toBase64({ alphabet: 'base64url', omitPadding: true });
      if (!code || code.challenge !== challenge || code.redirectUri !== params.redirect_uri) {
        return error(400, 400);
      }
      return issue(code.minutes);
    }) as typeof fetch,
  };
}
