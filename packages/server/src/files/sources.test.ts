import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { createLayerReader } from './sources.ts';

const TOKEN = 'token-secret';
const TRUSTED = 'https://server.example:6443/arcgis';
const OPEN = 'https://open.example/arcgis';
const layer = (n: number, base = TRUSTED) => `${base}/rest/services/repairs/MapServer/${n}`;
const description = (n: number) => ({
  ...{ id: n, name: 'Réparations', type: 'Feature Layer', capabilities: 'Map,Query,Data' },
});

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
    /** Those that are read, or those of another answer. */
    read: async (sources: string[], username = 'amber', token = TOKEN, wanted = 'read') =>
      [...(await read({ username }, token, sources, log))].flatMap(([url, one]) =>
        one === wanted ? [url] : [],
      ),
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
  const found = await read({ username: 'amber' }, TOKEN, [source], { info: () => {} });
  expect([...found.values()]).toEqual(['refused']);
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
  ['a page to sign in', says('<html>camille</html>')],
  ['nothing', says('')],
  ['null', says('null')],
  ['another layer', says(description(1))],
  ['what is not a layer', says({ currentVersion: 11.5 })],
  ['that it cannot be queried', says({ ...description(0), capabilities: 'Map,Data' })],
  ['nothing of what it can do', says({ ...description(0), capabilities: undefined })],
  ['a word that only looks like it', says({ ...description(0), capabilities: 'QueryTop' })],
  [
    'that each person sees their own rows',
    says({ ...description(0), ownershipBasedAccessControlForFeatures: { allowOthersToQuery: false } }),
  ],
  ['far too much', says({ ...description(0), more: 'a'.repeat(3 * 1024 * 1024) })],
])('refuses a layer that answers %s, and says nothing of it in the log', async (_, answer) => {
  const { origin } = await serve(answer);
  const { read, lines } = readerOf({ 'https://server.example:6443': origin });
  expect(await read([layer(0)], 'amber', TOKEN, 'refused')).toEqual([layer(0)]);
  expect(lines).toEqual([[{ reason: expect.any(String), ms: expect.any(Number) }, 'layer not read']]);
  expect(JSON.stringify(lines)).not.toMatch(/camille|repairs|server\.example|amber|secret/);
});
test.each<[string, RequestListener]>([
  ['500', says(description(0), 500)],
  ['429', says(description(0), 429)],
  ['504 in an answer of status 200', says({ error: { code: 504, message: 'camille@atelier.example' } })],
  ['nothing, and hangs up', (_, response) => void response.destroy()],
])('a layer that answers %s is not said to be refused', async (_, answer) => {
  const { origin } = await serve(answer);
  const { read, lines } = readerOf({ 'https://server.example:6443': origin });
  expect(await read([layer(0)], 'amber', TOKEN, 'unknown')).toEqual([layer(0)]);
  expect(JSON.stringify(lines)).not.toMatch(/camille|repairs|server\.example|amber|secret/);
});
test('fifty slow layers are read together, and do not close those of the next person', async () => {
  let [now, most] = [0, 0];
  const { origin } = await serve((request, response) => {
    now += 1;
    most = Math.max(most, now);
    setTimeout(() => {
      now -= 1;
      describing(request, response);
    }, 50);
  });
  const { read } = readerOf({ 'https://server.example:6443': origin });
  const sources = Array.from({ length: 50 }, (_, i) => layer(i));
  const people = Array.from({ length: 8 }, (_, i) => `person-${i}`);
  const found = await Promise.all(people.map((one) => read(sources, one)));
  expect(found.map((one) => one.length)).toEqual(Array(8).fill(50));
  // Ten for each request, and no more.
  expect(most).toBeGreaterThan(50);
  expect(most).toBeLessThanOrEqual(80);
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
test('a layer that is too slow is not known, the others are read', async () => {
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
  expect(await read([layer(1)], 'amber', TOKEN, 'unknown')).toEqual([layer(1)]);
  expect(lines.slice(0, 1)).toEqual([[{ reason: 'TimeoutError', ms: expect.any(Number) }, 'layer not read']]);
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
