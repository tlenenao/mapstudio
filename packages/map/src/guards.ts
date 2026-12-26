import { MapError, NOT_ASKED, statusOf } from './errors.ts';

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
  /** Those that maps may read too, always without a token or a cookie. */
  publicUrls: readonly string[];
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
const needsSignIn = () => new MapError('sign-in-needed');
const isPublic = ({ publicUrls }: MapSetup, address: unknown) =>
  typeof address === 'string' && isUnder(address, publicUrls);
const isTrusted = (setup: MapSetup, address: unknown) =>
  typeof address === 'string' &&
  isUnder(address, [setup.portalUrl, ...setup.trustedUrls]) &&
  !isPublic(setup, address);
const SIGNED = 'X-Esri-Authorization';
const unsigned = (headers: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !/^(x-esri-)?authorization$/i.test(name)));
/** Whether a request with these headers may go to this address. */
const mayReceive = (setup: MapSetup, address: unknown, headers?: HeadersInit) =>
  isTrusted(setup, address) || (isPublic(setup, address) && !new Headers(headers).has(SIGNED));
// What needs no token: what the page holds, and the files of the application.
const isOwn = ({ assetsUrl, fontsUrl }: MapSetup, url: string) =>
  /^(data|blob):/.test(url) || isUnder(url, [assetsUrl, fontsUrl]);
// The SDK writes the token in some addresses, even in one that it gives to another service: that of a KML file. Out of
// there before anything else, for a request that is refused goes whole into its errors, and its log.
const isToken = (name: string) => name.toLowerCase() === 'token';
const withoutToken = (address: string): string => {
  const url = URL.parse(address);
  if (!url) return address;
  const names = [...url.searchParams.keys()].filter(isToken);
  const inHash = /(^#|[?&])token=/i.test(url.hash);
  // Not without need: it would write the whole query again.
  if (names.length === 0 && !inHash) return address;
  for (const name of names) url.searchParams.delete(name);
  if (inHash) url.hash = '';
  return url.href;
};
const cleaned = ({ query, ...options }: Options): Options => {
  if (!query) return options;
  const clean = (value: unknown) =>
    typeof value === 'string' && /^https?:/i.test(value) ? withoutToken(value) : value;
  return {
    ...options,
    query: Object.fromEntries(
      Object.entries(query).flatMap(([name, value]) => (isToken(name) ? [] : [[name, clean(value)]])),
    ),
  };
};
/**
 * The map of a print, where the SDK wrote the tokens of the layers, for the server must read them too. Each becomes the
 * one of now, and only for an address that may receive it: any other leaves without one. `token` null: without any.
 */
export function withTokens(map: string, setup: MapSetup, token: string | null): string {
  // The token of the parts of a layer is beside no address: it is for that of the layer.
  const clean = (value: unknown, addresses: unknown[] = []): unknown => {
    if (typeof value === 'string') return /^https?:/i.test(value) ? withoutToken(value) : value;
    if (Array.isArray(value)) return value.map((one) => clean(one, addresses));
    if (typeof value !== 'object' || value === null) return value;
    const { styleUrl, url } = value as Record<string, unknown>;
    const named = [styleUrl, url].filter((one) => one != null);
    // All of them: the token of the style would leave for the other one too.
    const own = named.length > 0 ? named : addresses;
    const isKnown = own.length > 0 && own.every((one) => isTrusted(setup, one));
    return Object.fromEntries(
      Object.entries(value).flatMap(([name, part]) => {
        if (!isToken(name)) return [[name, clean(part, own)]];
        return token !== null && isKnown ? [[name, token]] : [];
      }),
    );
  };
  return JSON.stringify(clean(JSON.parse(map)));
}
const portalOf = ({ portalUrl }: MapSetup) => `${portalUrl}/sharing/rest`;
const serviceOf = (url: string) => /^[^?]+?\/rest\/services\/[^?]+?\/\w+Server(?=[/?]|$)/i.exec(url)?.[0];

// Not any XML: that of a WMTS, a KML or a drawing is what was asked.
const PAGE =
  /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html|head|body|title|meta|script)\b/i;
// What the SDK would read as no row or no image, and never say: a page of sign-in, that of a proxy, an error. An empty
// tile is one. Its own reading fails for the rest.
async function isAsked(url: string, { query, responseType }: Options, data: unknown): Promise<boolean> {
  if (!serviceOf(url)) return true;
  if ((responseType ?? 'json') === 'json') return data != null;
  if (!(data instanceof ArrayBuffer || data instanceof Blob || typeof data === 'string')) return true;
  const start = await new Blob([data]).slice(0, 1000).text();
  // Signs of a font too.
  if (start === '') return /\/(tile|resources)\//i.test(url);
  if (PAGE.test(start) || /^\s*\{\s*"error"/.test(start)) return false;
  const format = String(query?.f ?? URL.parse(url)?.searchParams.get('f') ?? '');
  return !/json$/i.test(format) || /^\s*[[{]/.test(start);
}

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
    if (isTrusted(setup, server) && identity.findCredential(server)?.token !== token)
      identity.registerToken({ server, token, expires, userId, ssl: true });
}
const registered = new WeakMap<Identity, Set<string>>();

/**
 * Around the `fetch` of each request. The SDK still changes an address after its interceptors: a server may name another
 * host for its answers (`preferredHost`), and there are the proxies and the move to https. So it is judged again here,
 * with `finalOf`, which gives the address that the SDK really asks.
 *
 * A redirection would take the token, which is in a header, to an address that nobody chose. `manual` and not `error`:
 * the latter looks like a network failure, and a server that has only moved must be told apart.
 */
export const lastCheck = (setup: MapSetup, finalOf: (url: string) => string) => ({
  beforeFetch(url: string, options: RequestInit): void {
    // Both: a host named since the SDK chose the address does not count yet.
    for (const address of [url, finalOf(url)])
      if (!isOwn(setup, address) && !mayReceive(setup, address, options.headers)) throw foreign();
    options.redirect = 'manual';
    if (isPublic(setup, finalOf(url))) options.credentials = 'omit';
  },
  afterFetch({ type }: Pick<Response, 'type'>): void {
    if (type === 'opaqueredirect') throw new MapError('redirected');
  },
});

/** Sends, and once more with a new token if this one is refused. */
async function renewing<T>(
  identity: Identity,
  { auth, portalUrl, trustedUrls }: MapSetup,
  { url, token }: { url: string; token: string | undefined },
  send: (renewed?: Session) => Promise<T>,
): Promise<T> {
  const refusing = refusals.get(identity) ?? new Set();
  refusals.set(identity, refusing);
  const server = serviceOf(url) ?? trustedUrls.find((base) => isUnder(url, [base])) ?? portalUrl;
  // The address too: one layer may refuse alone, and what its neighbours accept says nothing of it.
  const names = [server, url.replace(/\?.*/, '')];
  try {
    const answer = await send();
    for (const name of names) refusing.delete(name);
    return answer;
  } catch (error) {
    if (statusOf(error) !== 498 || names.some((name) => refusing.has(name))) throw error;
  }
  const renewed = await auth.refresh(token);
  return send(renewed).catch((error: unknown) => {
    if (statusOf(error) === 498) for (const name of names) refusing.add(name);
    throw error;
  });
}
// The services, and the addresses, that refused even a new token: none is renewed for them, until they accept one. The session still
// renews its token when it ends, and they are asked with that one.
const refusals = new WeakMap<Identity, Set<string>>();

/** Replaces what the SDK does to obtain a token: it never opens a window, and asks nothing for a foreign or a public server. */
export function guard(identity: Identity, setup: MapSetup): void {
  const check = (...addresses: unknown[]) => {
    const named = addresses.filter((address) => address != null);
    if (named.some((address) => isPublic(setup, address))) throw needsSignIn();
    if (!named.length || !named.every((address) => isTrusted(setup, address))) throw foreign();
  };
  // A print writes in its map the token found here for each layer.
  const find = identity.findCredential.bind(identity);
  identity.findCredential = (url) => (isPublic(setup, url) ? undefined : find(url));
  const generate = identity.generateToken.bind(identity);
  identity.generateToken = async (server, user, options) => {
    check(server?.server, options?.serverUrl);
    // The portal makes it.
    return renewing(identity, setup, { url: setup.portalUrl, token: options?.token }, (renewed) =>
      generate(server, user, renewed ? { ...options, token: renewed.token } : options),
    );
  };
  identity.signIn = async (url, server) => {
    check(url, server?.server);
    register(identity, setup, await setup.auth.freshToken(), url);
    return identity.findCredential(serviceOf(url) ?? portalOf(setup));
  };
}

// The browser sends a few requests at once: one of a heavy map may wait for its turn, while others are answered.
const SILENT = 5000;
/**
 * Why a map is not there yet. `silent`: a server does not answer. `slow`: answers were still coming, whether the server is
 * slow or the map asks for much. `idle`: all is there since a while, and the drawing itself takes the time.
 */
export type Traffic = 'silent' | 'slow' | 'idle';
export function watchTraffic(now: () => number) {
  let waiting = 0;
  let last = now();
  return {
    async during<T>(send: () => Promise<T>): Promise<T> {
      waiting++;
      last = now();
      try {
        return await send();
      } finally {
        waiting--;
        last = now();
      }
    },
    state: (): Traffic => (now() - last <= SILENT ? 'slow' : waiting > 0 ? 'silent' : 'idle'),
  };
}

/** `error` null: it was answered. `signal`: that of who asked, which tells whose request it was. */
export type Told = (url: string, query: Options['query'], error: unknown, signal: unknown) => void;

/** The interceptor of every request of the SDK, those of its Workers included. `told`: how each one ended. */
export function signing(identity: Identity, setup: MapSetup, request: Request, told?: Told) {
  // The requests made here come back here.
  const signed = new WeakSet<object>();
  const missing = new Set<string>();
  return {
    /** Sends the request itself, and returns its data: only so can it try again with another token. */
    async before(params: { url: string; requestOptions: Options }): Promise<unknown> {
      const { headers } = params.requestOptions;
      if (headers && signed.has(headers)) return;
      if (isOwn(setup, params.url)) return;
      const url = withoutToken(params.url);
      const options = cleaned(params.requestOptions);
      const map = options.query?.Web_Map_as_JSON;
      const isPrint = typeof map === 'string';
      // What is kept of the request, in an error and in the log of the SDK, holds no token.
      if (isPrint) options.query = { ...options.query, Web_Map_as_JSON: withTokens(map, setup, null) };
      Object.assign(params, { url, requestOptions: options });
      const { query = {} } = options;
      /** `session` null: for a public server. */
      const send = (session: Session | null) => {
        if (session) register(identity, setup, session, url);
        // Without any header the SDK gives an image to the browser, which would follow a redirection. `Accept` asks for no
        // preflight request, which many public servers refuse.
        const headers: Record<string, string> = session
          ? { ...options.headers, [SIGNED]: `Bearer ${session.token}` }
          : { Accept: '*/*', ...unsigned(options.headers) };
        signed.add(headers);
        // Also for the SDK, which sends the request itself when the answer is empty.
        params.requestOptions = {
          ...options,
          query: isPrint
            ? { ...query, Web_Map_as_JSON: withTokens(map, setup, session?.token ?? null) }
            : query,
          headers,
          // Or the SDK adds a token to the address, and its cookies.
          ...{ authMode: 'anonymous', withCredentials: false },
          // The map of a print holds the tokens of its layers.
          ...(isPrint ? { method: 'post' } : {}),
        };
        return request(url, params.requestOptions);
      };
      const sendSigned = async () => {
        const session = await setup.auth.freshToken();
        return renewing(identity, setup, { url, token: session.token }, (renewed = session) => send(renewed));
      };
      const sendPublic = () => {
        // The map of a print holds the tokens of its layers.
        if ('Web_Map_as_JSON' in query) throw foreign();
        return send(null).catch((error: unknown) => {
          throw [401, 498, 499].includes(statusOf(error) ?? 0) ? needsSignIn() : error;
        });
      };
      try {
        const isOpen = isPublic(setup, url);
        if (!isOpen && !isTrusted(setup, url)) throw foreign();
        const { data } = await (isOpen ? sendPublic() : sendSigned());
        if (!(await isAsked(url, options, data))) throw new MapError('unreachable', null, NOT_ASKED);
        // A Worker sends this one by itself, to the address that is in it: `lastCheck` does not see it.
        if (options.responseType === 'native-request-init') {
          const { url: final, headers } = data as RequestInit & { url?: unknown };
          if (!mayReceive(setup, final, headers)) throw foreign();
          Object.assign(data as object, {
            redirect: 'error',
            ...(isPublic(setup, final) && { credentials: 'omit' }),
          });
        }
        told?.(url, query, null, options.signal);
        return data;
      } catch (error) {
        // The SDK writes its errors in the log, with these options.
        params.requestOptions = options;
        told?.(url, query, error, options.signal);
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
      setup.onProblem?.(new MapError('not-found', null, `font ${font}`, font));
    },
  };
}
