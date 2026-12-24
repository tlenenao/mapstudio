import { MapError, statusOf } from './errors.ts';

type Session = { token: string; expiresAt: number; username: string };
/** `Auth` of @mapstudio/auth, of which this package takes nothing else. */
type Auth = {
  freshToken(): Promise<Session>;
  refresh(rejected?: string): Promise<Session>;
  subscribe(listener: () => void): () => void;
  getState(): { status: 'signed-out' } | { status: 'signed-in' | 'lost'; username: string };
};
export type MapSetup = {
  auth: Auth;
  portalUrl: string;
  /** The servers that may receive a token, beside the portal. */
  trustedUrls: readonly string[];
  /** Of this application: `/sdk/` and `/glyphs/`. */
  assetsUrl: string;
  fontsUrl: string;
  /** A failure that belongs to no call: a missing font, said once each. */
  onProblem?: (error: MapError) => void;
};
type Server = { server?: string | null };
/** What the guards take of the IdentityManager of the SDK. */
export type Identity = {
  registerToken(credential: {
    server: string;
    token: string;
    expires: number;
    userId: string;
    ssl: boolean;
  }): void;
  findCredential(url: string): { token: string; userId: string } | undefined;
  destroyCredentials(): void;
  generateToken(
    server: Server,
    user: unknown,
    options?: { token?: string; serverUrl?: string },
  ): Promise<{ token: string; expires: number | string }>;
  signIn(url: string, server: Server): Promise<unknown>;
};
type Options = {
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  method?: string;
  [option: string]: unknown;
};
export type Request = (url: string, options: Options) => Promise<{ data: unknown }>;

const withSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`);
const isUnder = (address: string, bases: readonly string[]) => {
  const url = URL.parse(address);
  // An encoded slash could climb out of the path once decoded by the server.
  if (!url || /%2f|%5c/i.test(url.pathname)) return false;
  return bases
    .map((base) => new URL(base))
    .some(
      ({ origin, pathname }) =>
        url.origin === origin && withSlash(url.pathname).startsWith(withSlash(pathname)),
    );
};
// Without its address, which could hold anything.
const foreign = () => new MapError('forbidden', null, 'foreign server');
const known = ({ portalUrl, trustedUrls }: MapSetup, address: unknown) =>
  typeof address === 'string' && isUnder(address, [portalUrl, ...trustedUrls]);
const portalOf = ({ portalUrl }: MapSetup) => `${portalUrl}/sharing/rest`;
const serviceOf = (url: string) => /^[^?]+?\/rest\/services\/[^?]+?\/\w+Server(?=[/?]|$)/i.exec(url)?.[0];

/** Gives the SDK the token of now. Its requests do not need it, but a print reads there the one of each layer. */
export function register(identity: Identity, setup: MapSetup, session: Session, url = ''): void {
  const portal = identity.findCredential(portalOf(setup));
  if (portal && portal.userId !== session.username) identity.destroyCredentials();
  const services = registered.get(identity) ?? new Set();
  registered.set(identity, services);
  const service = serviceOf(url);
  if (service) services.add(service);
  const { token, expiresAt: expires, username: userId } = session;
  // A setup may have changed since: only what is known now.
  for (const server of [portalOf(setup), ...services])
    if (known(setup, server) && identity.findCredential(server)?.token !== token)
      identity.registerToken({ server, token, expires, userId, ssl: true });
}
const registered = new WeakMap<Identity, Set<string>>();

/** Replaces what the SDK does to obtain a token: it never opens a window, and asks nothing for a foreign server. */
export function guard(identity: Identity, setup: MapSetup): void {
  const check = (...addresses: unknown[]) => {
    const named = addresses.filter((address) => address != null);
    if (!named.length || !named.every((address) => known(setup, address))) throw foreign();
  };
  const generate = identity.generateToken.bind(identity);
  identity.generateToken = async (server, user, options) => {
    check(server?.server, options?.serverUrl);
    try {
      return await generate(server, user, options);
    } catch (error) {
      if (statusOf(error) !== 498) throw error;
      const { token } = await setup.auth.refresh(options?.token);
      return generate(server, user, { ...options, token });
    }
  };
  identity.signIn = async (url, server) => {
    check(url, server?.server);
    register(identity, setup, await setup.auth.freshToken(), url);
    return identity.findCredential(serviceOf(url) ?? portalOf(setup));
  };
}

/** The interceptor of every request of the SDK, those of its Workers included. */
export function signing(identity: Identity, setup: MapSetup, request: Request) {
  // The requests made here come back here.
  const signed = new WeakSet<object>();
  const missing = new Set<string>();
  return {
    /** Sends the request itself, and returns its data: only so can it try again with another token. */
    async before(params: { url: string; requestOptions: Options }): Promise<unknown> {
      const { url, requestOptions: options } = params;
      if (options.headers && signed.has(options.headers)) return;
      if (/^(data|blob):/.test(url) || isUnder(url, [setup.assetsUrl, setup.fontsUrl])) return;
      if (!known(setup, url)) throw foreign();
      const address = new URL(url);
      // Not without need: it would write the whole query again.
      if (address.searchParams.has('token')) address.searchParams.delete('token');
      const { token: _, ...query } = options.query ?? {};
      const send = (session: Session) => {
        register(identity, setup, session, url);
        const headers = { ...options.headers, 'X-Esri-Authorization': `Bearer ${session.token}` };
        signed.add(headers);
        // Also for the SDK, which sends the request itself when the answer is empty.
        params.url = address.href;
        params.requestOptions = {
          ...options,
          query,
          headers,
          // Or the SDK adds a token to the address, and its cookies.
          ...{ authMode: 'anonymous', withCredentials: false },
          // The map of a print holds the tokens of its layers.
          ...('Web_Map_as_JSON' in query ? { method: 'post' } : {}),
        };
        return request(params.url, params.requestOptions);
      };
      const session = await setup.auth.freshToken();
      try {
        const answer = await send(session).catch(async (error: unknown) => {
          if (statusOf(error) !== 498) throw error;
          return send(await setup.auth.refresh(session.token));
        });
        return answer.data;
      } catch (error) {
        // The SDK writes its errors in the log, with these options.
        params.requestOptions = options;
        throw error;
      }
    },
    /** A missing file of a font has no other sign: the labels are drawn without it. */
    error(error: { details?: { url?: string; httpStatus?: number } }): void {
      const { url = '', httpStatus } = error.details ?? {};
      if (httpStatus !== 404 || !isUnder(url, [setup.fontsUrl])) return;
      const [first = '', file = ''] = url.slice(setup.fontsUrl.length).split('/');
      const font = decodeURIComponent(first === 'woff2' ? file.replace(/\.woff2$/, '') : first);
      if (missing.has(font)) return;
      missing.add(font);
      setup.onProblem?.(new MapError('not-found', null, `font ${font}`));
    },
  };
}
