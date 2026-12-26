import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { createFakeService, type FakeService } from '../src/persistence/testing/service.ts';
import { expect, test as guarded } from './fixtures.ts';
import { createFakeModels, type FakeModels } from './models.ts';
import { type Portal, simulatePortal } from './portal.ts';

type Asset = { type: string; body: Buffer<ArrayBuffer> };
/** What was sent, by identifier. `sent`: each time. */
export type Images = { stored: Map<string, Asset>; shared: Map<string, Asset>; sent: string[] };
const noAsset: Asset = { type: '', body: Buffer.alloc(0) };
type Front = {
  service: FakeService;
  models: FakeModels;
  images: Images;
  portal: Portal | null;
  application: string;
  origin: string;
};

/** As the service does: the same image has the same identifier. */
function serveImage(
  { stored, sent }: Pick<Images, 'stored' | 'sent'>,
  method: string,
  url: string,
  asset: Asset,
): Response {
  if (method === 'GET') {
    const found = stored.get(url.replace('/api/assets/', ''));
    if (!found) return Response.json({ error: 'not-found' }, { status: 404 });
    return new Response(found.body, { headers: { 'content-type': found.type } });
  }
  const hash = createHash('sha256').update(asset.body).digest('hex');
  const id = [hash.slice(0, 8), hash.slice(8, 12), `4${hash.slice(13, 16)}`, `8${hash.slice(17, 20)}`];
  const name = [...id, hash.slice(20, 32)].join('-');
  stored.set(name, asset);
  sent.push(asset.type);
  return Response.json({ id: name, width: 1, height: 1 }, { status: 201 });
}

async function answer(front: Front, request: IncomingMessage): Promise<Response> {
  const { service, models, images, portal, application } = front;
  const { method = 'GET', url = '/' } = request;
  if (!/^\/api\/(?:definitions|models|bin|assets|editions|files|refreshes)/.test(url)) {
    const response = await fetch(application + url, { method });
    const { publicUrls = [] } = portal?.settings() ?? {};
    const policy = response.headers.get('content-security-policy');
    if (!policy || publicUrls.length === 0) return response;
    // As the service does for the servers of its settings.
    const hosts = ["connect-src 'self'", ...publicUrls.map((address) => new URL(address).origin)].join(' ');
    const headers = new Headers(response.headers);
    headers.set('content-security-policy', policy.replace("connect-src 'self'", hosts));
    return new Response(response.body, { status: response.status, headers });
  }
  if (portal?.down.service) throw new TypeError('down');
  const headers = new Headers(request.headers as Record<string, string>);
  const token = (headers.get('x-esri-authorization') ?? '').replace(/^Bearer /, '');
  const sent = await buffer(request);
  if (!portal?.oauth.accessTokens.has(token))
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  // One of someone else is not there: only through the infographic.
  const shared = /^\/api\/definitions\/[^/]+\/assets\/(.+)$/.exec(url);
  if (shared)
    return serveImage({ stored: images.shared, sent: [] }, method, `/api/assets/${shared[1]}`, noAsset);
  if (url.startsWith('/api/assets'))
    return serveImage(images, method, url, { type: headers.get('content-type') ?? '', body: sent });
  const body = sent.toString();
  // Apart: the calls of `service` are those of an infographic.
  const ofModel = models.fetch(method, url, headers.get('x-tab'), body);
  if (ofModel) return ofModel;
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
export const test = guarded.extend<{
  front: Front;
  portal: Portal;
  service: FakeService;
  models: FakeModels;
  images: Images;
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of the fixtures here.
  front: async ({}, use) => {
    const images: Images = { stored: new Map(), shared: new Map(), sent: [] };
    const service = createFakeService();
    const models = createFakeModels(service);
    const front: Front = { service, models, images, portal: null, application: '', origin: '' };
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
  images: async ({ front }, use) => {
    await use(front.images);
  },
  models: async ({ front }, use) => {
    await use(front.models);
  },
  service: async ({ front, portal: _ }, use) => {
    await use(front.service);
  },
});
