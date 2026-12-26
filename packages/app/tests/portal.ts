import { createOAuthServer, PORTAL } from '@mapstudio/auth/testing';
import {
  type AppConfig,
  type AppSettings,
  type CatalogueEntry,
  type Indicator,
  protectedLayers,
  readersOf,
  thresholdsOf,
} from '@mapstudio/core';
import {
  type LayerRow,
  layerAnswer,
  RECORDINGS,
  REPAIRS,
  replayFetch,
  SETTINGS,
} from '@mapstudio/data/testing';
import { type BrowserContext, expect, type Page, type Route } from '@playwright/test';

const SERVER = 'https://portal.example/server';
const replay = replayFetch(RECORDINGS);
const json = (body: unknown, status = 200) => Response.json(body, { status });

export type Portal = {
  oauth: ReturnType<typeof createOAuthServer>;
  // The queries that a layer received, without the descriptions of the layer.
  queries: Record<string, string>[];
  // Of every page, with what they logged.
  addresses: string[];
  logs: string[];
  indicators: Indicator[];
  /** Those that the catalogue of the service keeps, beside the ones that the settings offer. */
  versions: Pick<CatalogueEntry<Indicator>, 'content' | 'retired'>[];
  /** By address, the layers answered from these rows instead of the recordings. Null: this one does not answer. */
  tables: Record<string, readonly LayerRow[] | null>;
  /** What else the settings say. */
  settings: () => Partial<AppSettings>;
  /** Waited for before each answer, of the Portal, its servers and the service. */
  before: (url: URL, params: Record<string, string>) => Promise<unknown> | undefined;
  /** What stops working. */
  down: { service: boolean; layers: boolean };
};

/**
 * Answers for the Portal, its server and the settings of the service. Any other address goes on to the guard of
 * fixtures.ts, which fails the test: no undeclared server can receive a token unseen.
 */
export async function simulatePortal(context: BrowserContext): Promise<Portal> {
  const portal: Portal = {
    // The strictest one: two tabs that share a session lose it.
    oauth: createOAuthServer({ rotation: 'strict' }),
    queries: [],
    addresses: [],
    logs: [],
    indicators: [REPAIRS],
    versions: [],
    tables: {},
    settings: () => ({}),
    before: () => undefined,
    down: { service: false, layers: false },
  };
  const { oauth, down } = portal;
  context.on('request', (request) => portal.addresses.push(request.url()));
  context.on('console', (message) => portal.logs.push(message.text()));

  const answering =
    (answer: (url: URL, params: Record<string, string>, route: Route) => Response | Promise<Response>) =>
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      const params = Object.fromEntries(new URLSearchParams(request.postData() ?? ''));
      await portal.before(url, params);
      const response = await answer(url, params, route);
      const headers = { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' };
      // The page may have aborted the request, or left.
      await route
        .fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
        .catch(() => {});
    };

  await context.route(
    '**/api/config',
    answering(() =>
      down.service
        ? json({ error: 'unavailable' }, 503)
        : json({ portalUrl: PORTAL, clientId: 'mapstudio' } satisfies AppConfig),
    ),
  );
  await context.route(
    '**/api/settings',
    answering((_url, _params, route) => {
      if (down.service) return json({ error: 'unavailable' }, 503);
      const [, token = ''] =
        /^Bearer (.+)$/.exec(route.request().headers()['x-esri-authorization'] ?? '') ?? [];
      if (!oauth.accessTokens.has(token)) return json({ error: 'unauthenticated' }, 401);
      const settings = { indicators: portal.indicators, ...portal.settings() };
      const versions = [...settings.indicators, ...portal.versions.map(({ content }) => content)];
      return json({
        ...{ ...SETTINGS, trustedUrls: [SERVER], publicUrls: [] },
        // As the service: every version counts.
        ...{ thresholds: thresholdsOf(versions), protectedLayers: protectedLayers(readersOf(versions)) },
        ...settings,
      } satisfies AppSettings);
    }),
  );
  // Sent by every signed-in page that goes away. measures.spec.ts looks at them.
  await context.route(
    '**/api/measures',
    answering(() => new Response(null, { status: 204 })),
  );
  await context.route(
    // No skin but those of the settings: the tests that need one answer before.
    '**/api/catalogue/{indicator,skin}/*/*',
    answering((url, _params, route) => {
      if (down.service) return json({ error: 'unavailable' }, 503);
      const token = (route.request().headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
      if (!oauth.accessTokens.has(token)) return json({ error: 'unauthenticated' }, 401);
      const [id, version] = url.pathname.split('/').slice(-2);
      const entry = portal.versions.find(
        ({ content }) => content?.id === id && `${content?.version}` === version,
      );
      if (!entry?.content) return json({ error: 'not-found' }, 404);
      return json({
        ...{ kind: 'indicator', id: entry.content.id, version: entry.content.version },
        ...{ createdAt: '2026-01-01T00:00:00.000Z', ...entry },
      } satisfies CatalogueEntry<Indicator>);
    }),
  );
  await context.route(
    `${PORTAL}/sharing/rest/oauth2/**`,
    answering(async (url, _params, route) => {
      // The person accepts at once.
      if (url.pathname.endsWith('/authorize'))
        return new Response(null, { status: 302, headers: { location: oauth.authorize(url.href) } });
      const request = route.request();
      return oauth.fetch(url.href, {
        method: request.method(),
        ...(request.method() === 'POST' ? { body: new URLSearchParams(request.postData() ?? '') } : {}),
      });
    }),
  );
  await context.route(
    `${SERVER}/**`,
    answering((url, params) => {
      if (url.pathname.endsWith('/query')) portal.queries.push(params);
      if (down.layers) return json({}, 503);
      // The recordings do not look at the token.
      if (!oauth.accessTokens.has(params.token ?? '')) return json({ error: { code: 498 } });
      const layer = `${url.origin}${url.pathname}`.replace(/\/query$/, '');
      const rows = portal.tables[layer];
      if (rows === null) return json({}, 503);
      if (rows)
        return json(layerAnswer(rows, params, url.pathname.endsWith('/query'), { maxRecordCount: 2000 }));
      return replay(url.href, { method: 'POST', body: new URLSearchParams(params) });
    }),
  );
  return portal;
}

/** From the screen of the sign-in, which the page must show. */
export async function signIn(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Se connecter' }).click();
}

/** No token in an address, a log, or a storage that outlives the tab. */
export async function expectNoLeak(page: Page, { addresses, logs }: Portal): Promise<void> {
  const secret = /access-\d|refresh-\d/;
  expect([...addresses, ...logs].filter((text) => secret.test(text))).toEqual([]);
  const kept = await page.evaluate(async () => ({
    local: { ...localStorage },
    // The drafts of the save, and nothing else.
    databases: (await indexedDB.databases()).map(({ name }) => name).filter((name) => name !== 'mapstudio'),
    drafts: JSON.stringify(
      await new Promise<unknown[]>((resolve, reject) => {
        const opening = indexedDB.open('mapstudio');
        // Not created here, or the application would find it without its store.
        opening.onupgradeneeded = () => opening.transaction?.abort();
        opening.onerror = () => resolve([]);
        opening.onsuccess = () => {
          const reading = opening.result.transaction('drafts').objectStore('drafts').getAll();
          reading.onerror = () => reject(reading.error);
          reading.onsuccess = () => {
            opening.result.close();
            resolve(reading.result);
          };
        };
      }),
    ),
    session: JSON.stringify({ ...sessionStorage }),
    history: JSON.stringify(history.state),
  }));
  expect(kept).toMatchObject({ local: {}, databases: [], history: 'null' });
  expect(kept.session).not.toMatch(/access-\d/);
  expect(kept.drafts).not.toMatch(secret);
}

/** What the application kept on this device, of the changes that were not sent. */
export const draftsOf = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const opening = indexedDB.open('mapstudio');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const reading = opening.result.transaction('drafts').objectStore('drafts').getAll();
          reading.onsuccess = () => {
            opening.result.close();
            resolve(reading.result);
          };
        };
      }),
  );
