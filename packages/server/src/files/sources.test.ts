import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { createLayerReader } from './sources.ts';

const TOKEN = 'token-secret';
const TRUSTED = 'https://server.example:6443/arcgis';
const OPEN = 'https://open.example/arcgis';
const layer = (n: number, base = TRUSTED) => `${base}/rest/services/repairs/MapServer/${n}`;
const description = (n: number) => ({ id: n, name: 'Réparations', type: 'Feature Layer' });

const servers: Server[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) server.close();
});

type Heard = { url: string; token: string | undefined };
/** A real server, so that the redirections are those of `fetch` itself. */
async function serve(answer: RequestListener) {
  const heard: Heard[] = [];
  const server = createServer((request, response) => {
    heard.push({
      url: request.url ?? '',
      token: request.headers['x-esri-authorization'] as string | undefined,
    });
    // Wherever it may hide.
    expect(request.url).not.toContain(TOKEN);
    answer(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { heard, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
const describing: RequestListener = ({ url = '' }, response) => {
  const [, n] = /\/(\d+)\?f=json$/.exec(url) ?? [];
  response.end(JSON.stringify(description(Number(n))));
};
/** `origins`: where each address of a layer is served here. */
function readerOf(origins: Record<string, string>) {
  const clock = { now: 0 };
  const lines: unknown[][] = [];
  const read = createLayerReader({
    portalUrl: 'https://portal.example/portal',
    trustedUrls: [TRUSTED],
    publicUrls: [OPEN],
    now: () => new Date(clock.now),
    fetch: (async (url: string, init: RequestInit) => {
      const { origin, pathname, search } = new URL(url);
      const served = origins[origin];
      if (!served) throw new Error(`unexpected origin ${origin}`);
      return fetch(`${served}${pathname}${search}`, init);
    }) as typeof fetch,
  });
  const log = { info: (...line: unknown[]) => void lines.push(line) };
  return {
    clock,
    lines,
    read: async (sources: string[], username = 'amber', token = TOKEN) => [
      ...(await read({ username }, token, sources, log)),
    ],
  };
}

test('the layers that the person reads, each asked once with their token in a header', async () => {
  const { heard, origin } = await serve(describing);
  const { read, lines } = readerOf({ 'https://server.example:6443': origin });
  const sources = [layer(0), layer(1), layer(2)];
  expect(await read([...sources, layer(0)])).toEqual(sources);
  expect(heard.map(({ token }) => token)).toEqual(Array(3).fill(`Bearer ${TOKEN}`));
  expect(lines).toEqual([]);
});
test('a public layer is asked without the token', async () => {
  const { heard, origin } = await serve(describing);
  const { read } = readerOf({ 'https://open.example': origin });
  expect(await read([layer(0, OPEN)])).toHaveLength(1);
  expect(heard).toEqual([{ url: '/arcgis/rest/services/repairs/MapServer/0?f=json', token: undefined }]);
});
test.each([
  'https://elsewhere.example/arcgis/rest/services/repairs/MapServer/0',
  'https://server.example:6443.evil.example/arcgis/rest/services/repairs/MapServer/0',
  'https://server.example:6443/arcgis-2/rest/services/repairs/MapServer/0',
  'http://server.example:6443/arcgis/rest/services/repairs/MapServer/0',
  `${TRUSTED}/../other/MapServer/0`,
  `${TRUSTED}/rest/services/repairs/MapServer`,
  '',
])('refuses %s without asking', async (source) => {
  const ask = vi.fn();
  const read = createLayerReader({
    ...{ portalUrl: 'https://portal.example/portal', trustedUrls: [TRUSTED], publicUrls: [OPEN] },
    ...{ now: () => new Date(0), fetch: ask },
  });
  expect((await read({ username: 'amber' }, TOKEN, [source], { info: () => {} })).size).toBe(0);
  expect(ask).not.toHaveBeenCalled();
});

const says = (body: unknown, status = 200): RequestListener => {
  return (_, response) => {
    response.statusCode = status;
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
};
test.each<[string, RequestListener]>([
  ['403 in an answer of status 200', says({ error: { code: 403, message: 'camille@atelier.example' } })],
  ['499 in an answer of status 200', says({ error: { code: 499, message: 'Token Required' } })],
  ['an error beside a description', says({ ...description(0), error: { code: 400 } })],
  ['401', says(description(0), 401)],
  ['500', says(description(0), 500)],
  ['a page to sign in', says('<html>camille</html>')],
  ['nothing', says('')],
  ['null', says('null')],
  ['another layer', says(description(1))],
  ['what is not a layer', says({ currentVersion: 11.5 })],
  ['far too much', says({ ...description(0), more: 'a'.repeat(3 * 1024 * 1024) })],
])('refuses a layer that answers %s, and says nothing of it in the log', async (_, answer) => {
  const { origin } = await serve(answer);
  const { read, lines } = readerOf({ 'https://server.example:6443': origin });
  expect(await read([layer(0)])).toEqual([]);
  expect(lines).toEqual([[{ reason: expect.any(String), ms: expect.any(Number) }, 'layer not read']]);
  expect(JSON.stringify(lines)).not.toMatch(/camille|repairs|server\.example|amber|secret/);
});
test('a redirection is not followed: the token reaches no other server', async () => {
  const other = await serve(describing);
  const { heard, origin } = await serve((_, response) => {
    response.writeHead(302, { location: `${other.origin}/arcgis/rest/services/repairs/MapServer/0?f=json` });
    response.end();
  });
  const { read, lines } = readerOf({ 'https://server.example:6443': origin, 'https://open.example': origin });
  expect(await read([layer(0), layer(0, OPEN)])).toEqual([]);
  expect(heard).toHaveLength(2);
  expect(other.heard).toEqual([]);
  expect(JSON.stringify(lines)).not.toContain('secret');
});
test('a layer that is too slow is refused, the others are not', async () => {
  // The five seconds, at once.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new DOMException('', 'TimeoutError')), 300);
    return stop.signal;
  });
  const { origin } = await serve((request, response) => {
    if (!request.url?.includes('/1?')) describing(request, response);
  });
  const { read, lines } = readerOf({ 'https://server.example:6443': origin });
  expect(await read([layer(0), layer(1)])).toEqual([layer(0)]);
  expect(lines).toEqual([[{ reason: 'TimeoutError', ms: expect.any(Number) }, 'layer not read']]);
});
test('a yes lasts 5 minutes, for this person alone; a no is asked again', async () => {
  let isOpen = false;
  const { heard, origin } = await serve((request, response) =>
    (isOpen ? describing : says({ error: { code: 403 } }))(request, response),
  );
  const { read, clock } = readerOf({ 'https://server.example:6443': origin });
  expect(await read([layer(0)])).toEqual([]);
  isOpen = true;
  expect(await read([layer(0)])).toHaveLength(1);
  isOpen = false;
  clock.now += 299_000;
  expect(await read([layer(0)])).toHaveLength(1);
  expect(heard).toHaveLength(2);
  expect(await read([layer(0)], 'camille', 'token-other')).toEqual([]);
  clock.now += 2000;
  expect(await read([layer(0)])).toEqual([]);
});
