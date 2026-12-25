import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { createFakeService, type FakeService } from '../src/persistence/testing/service.ts';
import { expect, test as guarded } from './fixtures.ts';
import { type Portal, simulatePortal } from './portal.ts';

type Front = { service: FakeService; portal: Portal | null; application: string; origin: string };

async function answer({ service, portal, application }: Front, request: IncomingMessage): Promise<Response> {
  const { method = 'GET', url = '/' } = request;
  if (!/^\/api\/(definitions|bin)/.test(url)) return fetch(application + url, { method });
  if (portal?.down.service) throw new TypeError('down');
  const headers = new Headers(request.headers as Record<string, string>);
  const token = (headers.get('x-esri-authorization') ?? '').replace(/^Bearer /, '');
  const body = await text(request);
  if (!portal?.oauth.accessTokens.has(token))
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  return service.fetch(url, { method, headers, ...(body ? { body } : {}) });
}
async function send(response: Response, to: ServerResponse): Promise<void> {
  const headers = Object.fromEntries(response.headers);
  // Already decoded.
  for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) delete headers[name];
  // The browser sends again, unasked, what fails on a connection already used: a creation would count twice.
  to.writeHead(response.status, { ...headers, connection: 'close' });
  to.end(Buffer.from(await response.arrayBuffer()));
}

/**
 * The application with the definitions of the service, in memory, behind a server of its own. Not
 * `context.route`: Playwright loses the requests of a page that closes, the last change and the lock given back.
 * Only the tokens of `portal` are taken, and `portal.down.service` silences the definitions too.
 */
export const test = guarded.extend<{ front: Front; portal: Portal; service: FakeService }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of the fixtures here.
  front: async ({}, use) => {
    const front: Front = { service: createFakeService(), portal: null, application: '', origin: '' };
    const server = createServer((request, to) => {
      // Unreachable, or an answer lost.
      answer(front, request).then(
        (response) => send(response, to),
        () => to.destroy(),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    front.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await use(front);
    server.closeAllConnections();
    server.close();
  },
  baseURL: async ({ baseURL, front }, use) => {
    front.application = baseURL ?? '';
    await use(front.origin);
  },
  portal: async ({ context, problems, front }, use) => {
    // After the guard: its routes come first.
    expect(problems).toEqual([]);
    front.portal = await simulatePortal(context);
    await use(front.portal);
  },
  service: async ({ front, portal: _ }, use) => {
    await use(front.service);
  },
});
