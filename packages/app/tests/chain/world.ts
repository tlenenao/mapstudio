import { createSecretKey, randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { createOAuthServer, PORTAL } from '@mapstudio/auth/testing';
import {
  drawn,
  type LayerRow,
  LOCATED,
  layerAnswer,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  ZONE_ROWS,
  ZONES,
} from '@mapstudio/data/testing';
import type { BrowserContext } from '@playwright/test';
import { buildServer } from '../../../server/src/app.ts';
import { createCatalogue } from '../../../server/src/catalogue/store.ts';
import { openDatabase } from '../../../server/src/database.ts';
import { createGrants } from '../../../server/src/jobs/grants.ts';
import { migrate } from '../../../server/src/migrate.ts';
import { config } from '../../../server/src/testing/service.ts';
import { mapServices } from '../arcgis.ts';

const port = 21002 + 10 * Number(process.env.LANE ?? 0);
export const APP_PORT = port;
export const RENDER_PORT = port + 1;
export const ADMIN_GROUP = 'a'.repeat(32);
const APP = `http://127.0.0.1:${APP_PORT}`;
const RENDER = `http://127.0.0.1:${RENDER_PORT}`;
const HOST = new URL(PORTAL).origin;
const network = globalThis.fetch;
/** The repairs of each zone, by the name of its entity. */
export const REPAIRS = [
  ['Z01', 8],
  ['Z02', 13],
  ['Z03', 40],
  ['Z04', 2],
  ['Z05', 9],
  ['Z06', 20],
] as const;
const TABLES: Record<string, readonly LayerRow[]> = {
  [LOCATED.source.layerUrl]: repairsIn(REPAIRS.map(([code, count]) => [code, count])),
  [ZONES.source.layerUrl]: drawn(ZONE_ROWS.filter(({ name }) => name)),
  [SECTORS.source.layerUrl]: SECTOR_ROWS,
};

type Person = { username: string; groups: string[] };
/** The real service on a database of its own, beside the real renderer. Everything at the Portal is answered here. */
export async function createWorld({ hasShapes = true } = {}) {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) throw new Error('TEST_DATABASE_URL is required: the chain needs its database');
  const name = `mapstudio_chain_${randomUUID().replaceAll('-', '')}`;
  const asAdmin = async (query: string) => {
    const { pool, database } = openDatabase(admin);
    await pool.query(query);
    await database.destroy();
  };
  await asAdmin(`create database ${name}`);
  const address = new URL(admin);
  address.pathname = name;
  await migrate(address.href, 'up');
  const { pool, database } = openDatabase(address.href);
  pool.on('error', () => {});

  const oauth = createOAuthServer({ rotation: 'strict' });
  const services = mapServices(oauth.accessTokens);
  // By token, those who need no browser.
  const people = new Map<string, Person>([
    ['seed-demo', { username: 'demo', groups: [] }],
    ['seed-basil', { username: 'basil', groups: [] }],
    ['seed-cedar', { username: 'cedar', groups: [ADMIN_GROUP] }],
  ]);
  const lines: string[] = [];
  const rendered: string[] = [];

  async function answer(url: string, method: string, body: string, bearer: string): Promise<Response> {
    const { origin, pathname, search } = new URL(url);
    const address = origin + pathname;
    if (pathname.includes('/sharing/rest/oauth2/'))
      return oauth.fetch(url, { method, ...(method === 'POST' && { body: new URLSearchParams(body) }) });
    const { token: written, ...params } = Object.fromEntries([
      ...new URLSearchParams(search),
      ...new URLSearchParams(body),
    ]);
    const token = written || bearer.replace(/^Bearer /, '');
    const rows = TABLES[address.replace(/\/query$/, '')];
    if (!rows && !pathname.endsWith('/community/self')) {
      const found = services.answer({ method, url: decodeURI(address), params, token });
      return found ?? Response.json({ error: { code: 400, message: 'Not simulated.', details: [] } });
    }
    const person = people.get(token) ?? (oauth.accessTokens.has(token) && { username: 'demo', groups: [] });
    if (!person) return Response.json({ error: { code: 498, message: 'Invalid token.', details: [] } });
    if (pathname.endsWith('/community/self'))
      return Response.json({ username: person.username, groups: person.groups.map((id) => ({ id })) });
    return Response.json(layerAnswer(rows ?? [], params, pathname.endsWith('/query')));
  }
  // The data client of the service has no other one than that of the process.
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(RENDER)) rendered.push(new URL(url).pathname);
    if (!url.startsWith(HOST)) return network(input, init);
    init?.signal?.throwIfAborted();
    const bearer = new Headers(init?.headers).get('x-esri-authorization') ?? '';
    return answer(url, init?.method ?? 'GET', String(init?.body ?? ''), bearer);
  };

  const key = createSecretKey(randomBytes(32));
  const now = () => new Date();
  const settings = {
    ...{ ...config, databaseUrl: address.href, renderUrl: RENDER, port: APP_PORT, portalUrl: PORTAL },
    ...{
      trustedUrls: [`${HOST}/server`],
      publicUrls: [],
      timeZone: 'Europe/Berlin',
      adminGroupId: ADMIN_GROUP,
    },
    ...{ jobsKey: key, publicUrl: APP, appDir: resolve('packages/app/dist') },
    deployment: { ...config.deployment, zonings: [{ ...ZONES, hasShapes }, SECTORS] },
  };
  await createCatalogue({ database, now }).seed(() => [LOCATED]);
  const grants = createGrants({ ...settings, database, fetch: globalThis.fetch, now, key, publicUrl: APP });
  const up = async () => {};
  const build = () =>
    buildServer(
      {
        ...{ ping: up, render: up, database, config: settings, fetch: globalThis.fetch, now },
        ...{ newId: randomUUID, grants },
      },
      { level: 'trace', stream: { write: (line: string) => lines.push(line) } },
    );
  let app = build();
  const start = async () => {
    app = build();
    await app.listen({ host: '127.0.0.1', port: APP_PORT });
  };
  await start();
  return {
    ...{ oauth, answer, lines, rendered, start, maps: services.maps },
    stop: () => app.close(),
    query: async (text: string) => (await pool.query(text)).rows,
    /** As the application of this person asks it. */
    ask: (who: 'demo' | 'basil' | 'cedar', method: string, path: string, body?: unknown) =>
      network(APP + path, {
        method,
        headers: {
          ...{ 'x-esri-authorization': `Bearer seed-${who}`, 'x-tab': randomUUID() },
          ...(body !== undefined && {
            'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json',
          }),
        },
        ...(body !== undefined && {
          body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
        }),
      }),
    /** A page of the browser, followed as it is: no simulated answer. */
    get: (path: string, headers: Record<string, string>) =>
      network(new URL(path, APP), { headers, redirect: 'manual' }),
    async end() {
      await app.close();
      globalThis.fetch = network;
      await database.destroy();
      await asAdmin(`drop database ${name} with (force)`);
    },
  };
}
export type World = Awaited<ReturnType<typeof createWorld>>;

/** The Portal, as the browser sees it. */
export async function connect(context: BrowserContext, { answer, oauth }: World): Promise<void> {
  await context.route(`${HOST}/**`, async (route) => {
    const request = route.request();
    const url = request.url();
    if (new URL(url).pathname.endsWith('/authorize'))
      return route.fulfill({ status: 302, headers: { location: oauth.authorize(url) } });
    const bearer = request.headers()['x-esri-authorization'] ?? '';
    const response = await answer(url, request.method(), request.postData() ?? '', bearer);
    // The map SDK sends its cookies: any origin is then not enough.
    const headers = {
      ...Object.fromEntries(response.headers),
      'access-control-allow-origin': request.headers().origin ?? '*',
      'access-control-allow-credentials': 'true',
    };
    await route.fulfill({
      ...{ status: response.status, headers },
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  // The routes do not see where a redirection of the service leads: that of the Portal is taken here.
  await context.route('**/api/jobs/*/authorize', async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const { location } = response.headers();
    if (!location) return route.fulfill({ response });
    return route.fulfill({ status: 302, headers: { location: oauth.authorize(location) } });
  });
}
