/**
 * Records ArcGIS REST responses once, then replays them without any network. For tests only: this
 * module uses Node and is not exported by the package.
 *
 * The key leaves out the host and the token, so a replay detects neither a wrong host nor a missing
 * token: tests must assert those separately. Other differences that the key does not see: a
 * parameter named like a token, `code` included; JSON numbers beyond the precision of a double; and
 * invalid percent escapes in a form, which all become the same character.
 *
 * A nested token is ignored in the key when it is a JSON property or a `token=` parameter of an
 * address, not when that address is itself percent-encoded; replay then finds no recording.
 *
 * Not searched for tokens and hosts: base64 text, and compressed streams inside a binary response,
 * such as those of a PDF. An unknown host is only found in an address that starts with http(s)://,
 * ws(s):// or `//`: not in ftp://, file:// nor a Windows share.
 *
 * `//` is ambiguous without a scheme. Legitimate text that is refused all the same: a comment stuck to a
 * dotted word or to a path (`//see.this`, `//width/height`), an XPath (`//node/child`), and base64 text
 * that starts with `//`, letters and `/`. Addresses that still pass: a single name without path nor port
 * (`//machine`), and the odd spellings that browsers repair (`///host/x`, `https:/host/x`).
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type Param = { name: string; value: string };
type Parts = { method: string; url: string; params: Param[]; body: string };
type Recording = {
  request: Parts;
  status: number;
  contentType: string | null;
  body: string | { base64: string };
};

/** A request in a file read by scripts/record.mjs. The path starts at the root of the host. */
export type RequestSpec = {
  name: string;
  path: string;
  method?: 'GET' | 'POST';
  params?: Record<string, string>;
};

const MASK = '***';
const NAMES = 'token|access_?token|refresh_?token|esri_token|api_?key|x-api-key|client_secret|password';
const SECRET_NAME = new RegExp(`^(?:${NAMES})$`, 'i');
// In a response, `code` is ordinary data, such as the number of an ArcGIS error.
const isCode = ({ name }: Pick<Param, 'name'>) => /^code$/i.test(name);
export const isSecretParam = (param: Pick<Param, 'name'>) => SECRET_NAME.test(param.name) || isCode(param);
const SECRET_HEADERS = ['authorization', 'x-esri-authorization', 'x-api-key'];
const SECRET_PARAM = new RegExp(`\\b((?:${NAMES})=)[^&#\\s"'<>\\\\]+`, 'gi');
const ADDRESS_HOSTS: [rule: string, pattern: RegExp][] = [
  ['http or ws', /(?:https?|wss?):\/\/(?:[^/\s"'<>\\?#@]*@)?([^/\s"'<>\\?#:@]+)/gi],
  // Without a scheme, `//` also starts comments and appears inside paths and base64 text. It only counts
  // at the start of a word (`\n` can come before it in JSON), and before what looks like a host: a dotted
  // name, an IP address, or a name followed by a path or a port.
  [
    '// without a scheme',
    /(?:(?<![\p{L}\p{N}_:/.+%-])|(?<=\\[nrt]))\/\/(?:[^/\s"'<>\\?#@]*@)?((?:[\p{L}\p{N}_-]+\.)+\p{L}[\p{L}\p{N}-]+|\d+(?:\.\d+){3}|\[[\da-f:.]+\]|\p{L}[\p{L}\p{N}_-]*(?=\/|:\d))/giu,
  ],
];
// Real tokens are longer. Shorter values would mask ordinary words of the response.
const SECRET_VALUES = [
  new RegExp(`\\b(?:${NAMES})=([^&#\\s"'<>\\\\]{8,})`, 'gi'),
  new RegExp(`"(?:${NAMES})"\\s*:\\s*"([^"]{8,})"`, 'gi'),
];

/** Sorts the keys of a JSON object or array, and removes tokens. Other text only loses tokens. */
function canonical(text: string): string {
  let result = text;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object') result = JSON.stringify(value, sortKeys);
  } catch {} // not JSON
  return result.replace(SECRET_PARAM, `$1${MASK}`);
}
function sortKeys(name: string, value: unknown): unknown {
  if (SECRET_NAME.test(name)) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

async function read(request: Request) {
  const url = new URL(request.url);
  const type = request.headers.get('content-type') ?? '';
  const text = decode(Buffer.from(await request.clone().arrayBuffer()));
  if (text === undefined) throw new Error('Cannot record or replay a request body that is not UTF-8');
  const isForm = /^(?:application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type);
  const fields = [...url.searchParams, ...(isForm ? await request.clone().formData() : [])].map(
    ([name, value]): Param => {
      if (typeof value !== 'string') throw new Error('Cannot record or replay an uploaded file');
      return { name, value };
    },
  );
  const parts: Parts = {
    method: request.method,
    url: url.origin + url.pathname,
    params: fields
      .filter((field) => !isSecretParam(field))
      .map(({ name, value }) => ({ name, value: canonical(value) })),
    body: isForm ? '' : canonical(text),
  };
  return { parts, fields, text };
}

function keyOf({ method, url, params, body }: Parts): string {
  const sorted = params.map(({ name, value }) => JSON.stringify([name, value])).sort();
  const content = JSON.stringify([method, new URL(url).pathname, sorted, body]);
  return createHash('sha256').update(content).digest('hex');
}

const toRequest = (input: RequestInfo | URL, init?: RequestInit) =>
  new Request(input instanceof Request ? input.clone() : input, init);

/** SHA-256 of the method, path, parameters and body, without host nor token. */
export async function requestKey(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  return keyOf((await read(toRequest(input, init))).parts);
}

const character = (hexadecimal: string) => String.fromCharCode(Number.parseInt(hexadecimal, 16));

/** The text, then the same text with its percent, JSON and numeric HTML escapes decoded, repeatedly. */
function views(text: string): string[] {
  const all = [text];
  for (let last = text; all.length < 6; all.push(last)) {
    const next = last
      .replace(/%([0-7][0-9a-f])/gi, (_, hex) => character(hex))
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => character(hex))
      .replace(/&#x0*([0-9a-f]{1,4});?/gi, (_, hex) => character(hex))
      .replace(/&#0*(\d{1,5});?/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/\\(["\\/])/g, '$1');
    if (next === last) break;
    last = next;
  }
  return all;
}
const secretsIn = (text: string) =>
  views(text).flatMap((view) =>
    SECRET_VALUES.flatMap((pattern) => [...view.matchAll(pattern)].map((match) => match[1] ?? '')),
  );

function writtenForms(secret: string): string[] {
  const json = JSON.stringify(secret).slice(1, -1);
  const once = encodeURIComponent(secret);
  const lower = once.replace(/%../g, (code) => code.toLowerCase());
  return [secret, json, json.replaceAll('/', '\\/'), once, lower, encodeURIComponent(once)];
}

const hostname = (host: string) => host.replace(/:\d+$/, '');

/**
 * Masks tokens and replaces hosts. `check` refuses what is left of them, however it is escaped, and
 * any address on another host that is not allowed.
 */
function scrubber(secrets: Set<string>, declared: Map<string, string>, allowed: string[]) {
  // A declared host is also replaced without its port, or with another one.
  const hosts = new Map([...declared].map(([real, name]) => [hostname(real), hostname(name)]));
  for (const [real, name] of declared) hosts.set(real, name);
  const known = new Set([...hosts.values(), ...allowed].map((name) => hostname(name).toLowerCase()));
  const longestFirst = (a: string, b: string) => b.length - a.length;
  const forms = [...new Set([...secrets].flatMap(writtenForms))].sort(longestFirst);
  const names = [...hosts.keys()].sort(longestFirst);
  const anyHost = new RegExp(names.map((name) => RegExp.escape(name)).join('|'), 'gi');
  return {
    scrub(text: string): string {
      const masked = forms.reduce((result, form) => result.replaceAll(form, MASK), text);
      return masked.replace(anyHost, (name) => hosts.get(name.toLowerCase()) ?? name);
    },
    check(text: string): void {
      // Without null characters, ASCII text in UTF-16 reads like any other.
      const decoded = views(text.replaceAll('\0', ''));
      const leaks = (view: string) =>
        [...secrets].some((secret) => view.includes(secret)) ||
        names.some((name) => view.toLowerCase().includes(name));
      if (decoded.some(leaks)) {
        throw new Error('Response not recorded: a token or a real host remains in it');
      }
      for (const [rule, pattern] of ADDRESS_HOSTS) {
        const unknown = (view: string) =>
          [...view.toLowerCase().matchAll(pattern)].some(
            ([, host = '']) => !known.has(host.replace(/[^\w-]+$/, '')),
          );
        if (decoded.some(unknown)) {
          throw new Error(`Response not recorded: an address on an undeclared host remains in it (${rule})`);
        }
      }
    },
  };
}

function decode(bytes: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined; // binary
  }
}

/**
 * A fetch that writes each response in `dir`. `hosts` maps every real host, with its port if any, to
 * the name to write instead. `allowed` lists the public hosts that may stay in a response. Errors
 * never quote a host or a token, because CI logs are public.
 */
export function recordFetch(
  dir: string,
  hosts: Record<string, string>,
  upstream: typeof fetch = fetch,
  allowed: string[] = [],
): typeof fetch {
  const keys = new Set<string>();
  const declared = new Map(Object.entries(hosts).map(([real, name]) => [real.toLowerCase(), name]));
  const assertDeclared = (url: string) => {
    if (!declared.has(new URL(url).host)) throw new Error('Not recorded: undeclared host');
  };
  return async (input, init) => {
    const request = toRequest(input, init);
    assertDeclared(request.url);
    if (request.headers.has('cookie')) throw new Error('Not recorded: the request has a cookie');
    const { parts, fields, text } = await read(request);
    if (fields.some((field) => isCode(field) && field.value.length < 8)) {
      // Masking it everywhere would also change ordinary numbers and words of the response.
      throw new Error('Not recorded: a code has fewer than 8 characters');
    }

    const response = await upstream(request);
    if (response.url) assertDeclared(response.url);
    const bytes = Buffer.from(await response.clone().arrayBuffer());
    const content = decode(bytes);

    const headers = SECRET_HEADERS.map((name) => request.headers.get(name) ?? '');
    const secrets = new Set([
      ...fields.filter(isSecretParam).map(({ value }) => value),
      ...headers.map((value) => value.replace(/^\w+\s+/, '')),
      ...[request.url, text, content ?? bytes.toString('latin1')].flatMap(secretsIn),
    ]);
    for (const harmless of ['', MASK]) secrets.delete(harmless);
    const { scrub, check } = scrubber(secrets, declared, allowed);

    const type = response.headers.get('content-type');
    const recording: Recording = {
      request: {
        method: parts.method,
        url: scrub(parts.url),
        params: parts.params.map(({ name, value }) => ({ name: scrub(name), value: scrub(value) })),
        body: scrub(parts.body),
      },
      status: response.status,
      contentType: type && scrub(type),
      body: content === undefined ? { base64: bytes.toString('base64') } : scrub(content),
    };
    const { url, params, body } = recording.request;
    const written = [
      url,
      ...params.flatMap(({ name, value }) => [name, value]),
      body,
      recording.contentType ?? '',
    ];
    written.push(typeof recording.body === 'string' ? recording.body : bytes.toString('latin1'));
    written.forEach(check);

    const key = keyOf(recording.request);
    if (keys.has(key)) throw new Error('Not recorded: an earlier request of this run has the same key');
    keys.add(key);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${key}.json`), `${JSON.stringify(recording, null, 2)}\n`);
    return response;
  };
}

export class MissingRecordingError extends Error {
  override name = 'MissingRecordingError';
}

/** A fetch that only reads the recordings of `dir`. */
export function replayFetch(dir: string): typeof fetch {
  return async (input, init) => {
    const { parts } = await read(toRequest(input, init));
    const key = keyOf(parts);
    const text = await readFile(join(dir, `${key}.json`), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      const request = `${parts.method} ${parts.url} ${JSON.stringify(parts.params)}`;
      throw new MissingRecordingError(`No recording ${key} for ${request}`);
    });
    const { status, contentType, body } = JSON.parse(text) as Recording;
    const bytes = typeof body === 'string' ? body : Buffer.from(body.base64, 'base64');
    return new Response(bytes.length > 0 ? bytes : null, {
      status,
      headers: contentType === null ? {} : { 'content-type': contentType },
    });
  };
}

/** Reads a list of requests. The error never quotes the text, unlike the one of JSON.parse. */
export function parseRequests(text: string): RequestSpec[] {
  const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const isSpec = (spec: RequestSpec) =>
    isObject(spec) &&
    typeof spec.name === 'string' &&
    typeof spec.path === 'string' &&
    ['GET', 'POST', undefined].includes(spec.method) &&
    (spec.params === undefined ||
      (isObject(spec.params) && Object.values(spec.params).every((value) => typeof value === 'string')));
  try {
    const list = JSON.parse(text);
    if (Array.isArray(list) && list.every(isSpec)) return list;
  } catch {} // same error as below
  throw new Error('The requests must be a JSON list of {name, path, method: GET or POST, params: texts}');
}

function httpUrl(address: string, base?: string): URL {
  const url = URL.parse(address, base);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('The address must be http: or https:, without credentials');
  }
  return url;
}

export function buildRequest({ path, method = 'GET', params = {} }: RequestSpec, base: string): Request {
  const url = httpUrl(path, base);
  const headers = { 'user-agent': 'mapstudio-recorder' };
  const body = new URLSearchParams(params);
  if (method === 'POST') return new Request(url, { method, headers, body });
  if (url.search) throw new Error('A query in the path of a GET would be lost: move it to params');
  url.search = body.toString();
  return new Request(url, { headers });
}

/**
 * Records the requests one by one. The host of `base` becomes `portal.example`. `hosts` declares
 * others; the path of a request can be a full address on one of them.
 */
export async function recordAll(
  specs: RequestSpec[],
  base: string,
  dir: string,
  options: { hosts?: Record<string, string>; allowed?: string[]; upstream?: typeof fetch } = {},
): Promise<void> {
  const hosts = { ...options.hosts, [httpUrl(base).host]: 'portal.example' };
  const record = recordFetch(dir, hosts, options.upstream, options.allowed);
  for (const spec of specs) {
    try {
      await record(buildRequest(spec, base));
    } catch (error) {
      throw new Error(`${spec.name}: ${(error as Error).message}`); // no cause: it can name the host
    }
  }
}
