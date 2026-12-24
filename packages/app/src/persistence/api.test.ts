import { type Definition, newDefinition } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { ApiFailure, createApiClient, mayBeCreated } from './api.ts';
import { createFakeService } from './testing/service.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const TAB = '00000000-0000-4000-8000-0000000000aa';
const fresh = (token: string) => ({ token, username: 'demo', expiresAt: 0 });

function setup() {
  const service = createFakeService();
  service.seed(ID, newDefinition('page-1'));
  const auth = {
    freshToken: vi.fn(async () => fresh('first')),
    refresh: vi.fn(async (_rejected?: string) => fresh('second')),
  };
  const api = createApiClient({ auth, fetch: service.fetch, tab: TAB });
  return { service, auth, api };
}
const answering = (response: () => Response) => {
  const { auth } = setup();
  return createApiClient({ auth, fetch: async () => response(), tab: TAB });
};
const request = (changeId = crypto.randomUUID()) => ({
  changeId,
  baseRevision: 1,
  label: 'titre',
  patches: [{ op: 'replace' as const, path: '/title/text', value: 'Autre' }],
  layout: null,
});

test('every route', async () => {
  const { service, api } = setup();
  expect(await api.list()).toMatchObject([{ id: ID, title: 'Sans titre', format: 'a4-portrait' }]);
  expect((await api.read(ID)).revision).toBe(1);
  expect((await api.lock(ID)).holder).toBe('you');
  expect(await api.change(ID, request())).toEqual({ revision: 2 });
  await api.unlock(ID);
  const copy = await api.create(newDefinition('page-1'), null);
  expect(copy.revision).toBe(1);
  await api.remove(copy.id);
  await expect(api.read(copy.id)).rejects.toMatchObject({ code: 'not-found' });
  expect(service.names()).toEqual([
    ...['GET /', 'GET', 'PUT lock', 'PATCH', 'DELETE lock', 'POST /', 'DELETE', 'GET'],
  ]);
  for (const { init, tab } of service.calls) {
    expect(new Headers(init.headers).get('x-esri-authorization')).toBe('Bearer first');
    expect(tab).toBe(TAB);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  }
});
test('the next page of the list', async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      items: [
        { id: ID, title: 'a', format: 'a4-portrait', revision: 1, updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
    }),
  );
  const api = createApiClient({ auth: setup().auth, fetch, tab: TAB });
  expect(await api.list('2026-01-02T00:00:00.000Z')).toHaveLength(1);
  expect(fetch).toHaveBeenCalledWith(
    '/api/definitions?before=2026-01-02T00%3A00%3A00.000Z',
    expect.anything(),
  );
});
// Fastify answers 400 to an empty body that says it is JSON.
test('a lock without a body does not say it is JSON; a takeover does', async () => {
  const { service, api } = setup();
  await api.lock(ID);
  await api.lock(ID, true);
  await api.unlock(ID);
  expect(service.calls.map(({ init }) => new Headers(init.headers).get('content-type'))).toEqual([
    null,
    'application/json',
    null,
  ]);
  expect(service.calls[1]?.body).toEqual({ takeOver: true });
});
test('the last calls of a page outlive it', async () => {
  const { service, api } = setup();
  await api.lock(ID);
  await api.change(ID, request());
  await api.change(ID, request(), { keepalive: true }).catch(() => {});
  await api.unlock(ID);
  expect(service.calls.map(({ init }) => init.keepalive)).toEqual([false, false, true, true]);
});
test('a refused token is renewed once', async () => {
  const { service, auth, api } = setup();
  service.fate = ({ init }) =>
    new Headers(init.headers).get('x-esri-authorization') === 'Bearer first' ? 401 : 'served';
  expect((await api.read(ID)).revision).toBe(1);
  expect(auth.refresh).toHaveBeenCalledExactlyOnceWith('first');
  service.fate = () => 401;
  await expect(api.read(ID)).rejects.toMatchObject({ code: 'unauthenticated' });
  expect(service.calls).toHaveLength(4);
});
test('no token', async () => {
  const { service, auth, api } = setup();
  auth.freshToken.mockRejectedValue(Object.assign(new Error(), { code: 'session-lost' }));
  await expect(api.read(ID)).rejects.toMatchObject({ code: 'unauthenticated' });
  auth.freshToken.mockRejectedValue(Object.assign(new Error(), { code: 'unavailable' }));
  await expect(api.read(ID)).rejects.toMatchObject({ code: 'offline' });
  expect(service.calls).toEqual([]);
});
test('failures', async () => {
  const { service, api } = setup();
  await expect(api.change(ID, request())).rejects.toMatchObject({ code: 'locked', revision: null });
  await api.lock(ID);
  await expect(api.change(ID, { ...request(), baseRevision: 7 })).rejects.toMatchObject({
    code: 'conflict',
    revision: 1,
  });
  service.fate = () => 'unreachable';
  const failure = await api.read(ID).catch((error) => error);
  expect(failure).toBeInstanceOf(ApiFailure);
  expect(failure.code).toBe('offline');
});
// A proxy, or a page of an access point: whether the service did the work is unknown, so nothing is final.
test.each([
  [new Response('<html>', { status: 502 }), 'unavailable'],
  [new Response('<html>', { status: 403 }), 'unavailable'],
  [new Response('<html>', { status: 404 }), 'unavailable'],
  [new Response('<html>', { status: 200 }), 'unavailable'],
  [Response.json({ revision: 0 }), 'unavailable'],
  [new Response('<html>', { status: 413 }), 'too-large'],
])('an answer that is not from the service: %#', async (response, code) => {
  await expect(answering(() => response).change(ID, request())).rejects.toMatchObject({ code });
});
test.each([
  [99, 'too-recent'],
  [0, 'unavailable'],
])('a definition of version %i', async (schemaVersion, code) => {
  const definition = { ...newDefinition('page-1'), schemaVersion } as unknown as Definition;
  const record = { id: ID, revision: 1, updatedAt: '2026-01-01T00:00:00.000Z', definition, layout: null };
  await expect(answering(() => Response.json(record)).read(ID)).rejects.toMatchObject({ code });
});
// A renewal takes seconds, and the page is going away.
test('the last calls of a page use the token held, as long as it is valid', async () => {
  const { service, auth, api } = setup();
  auth.freshToken.mockResolvedValueOnce({ ...fresh('held'), expiresAt: Date.now() + 60_000 });
  await api.lock(ID);
  auth.freshToken.mockReturnValue(new Promise(() => {}));
  await api.unlock(ID);
  expect(new Headers(service.calls.at(-1)?.init.headers).get('x-esri-authorization')).toBe('Bearer held');
});
test('the last calls of a page do not use a token that has ended, or was refused', async () => {
  const { service, auth, api } = setup();
  await api.lock(ID);
  await api.unlock(ID);
  expect(auth.freshToken).toHaveBeenCalledTimes(2);
  auth.freshToken.mockResolvedValueOnce({ ...fresh('held'), expiresAt: Date.now() + 60_000 });
  service.fate = () => 401;
  await api.read(ID).catch(() => {});
  await api.unlock(ID).catch(() => {});
  expect(auth.freshToken).toHaveBeenCalledTimes(4);
});
test('after a failed creation, what may exist all the same', () => {
  const unsure = (['offline', 'unavailable', 'too-recent'] as const).map((code) => new ApiFailure(code));
  expect(unsure.map(mayBeCreated)).toEqual([true, true, true]);
  const refused = (['invalid', 'too-large', 'quota', 'unauthenticated'] as const).map(
    (code) => new ApiFailure(code),
  );
  expect(refused.map(mayBeCreated)).toEqual([false, false, false, false]);
});
