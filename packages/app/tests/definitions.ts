import type { BrowserContext } from '@playwright/test';
import { createFakeService, type FakeService } from '../src/persistence/testing/service.ts';
import type { Portal } from './portal.ts';

/**
 * The definitions of the service, in memory, for every page of the context. `portal`: only its tokens are taken,
 * and `portal.down.service` silences these routes too.
 */
export async function serveDefinitions(context: BrowserContext, portal: Portal): Promise<FakeService> {
  const service = createFakeService();
  await context.route('**/api/definitions**', async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    const headers = request.headers();
    const token = (headers['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    if (portal.down.service) return route.abort().catch(() => {});
    if (!portal.oauth.accessTokens.has(token))
      return route.fulfill({ status: 401, json: { error: 'unauthenticated' } }).catch(() => {});
    const body = request.postData();
    try {
      const response = await service.fetch(pathname + search, {
        method: request.method(),
        headers,
        ...(body === null ? {} : { body }),
      });
      // The page may be gone.
      await route
        .fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        })
        .catch(() => {});
    } catch {
      // Unreachable, or an answer lost.
      await route.abort().catch(() => {});
    }
  });
  return service;
}
