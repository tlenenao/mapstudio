import {
  DEFAULT_THEME,
  type Definition,
  type ExportRequest,
  newDefinition,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import { afterEach, expect, test, vi } from 'vitest';
import { ApiFailure, createApiClient, createRequest, mayBeCreated } from './api.ts';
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
  schemaVersion: SCHEMA_VERSION,
  label: 'titre',
  assistant: false,
  patches: [{ op: 'replace' as const, path: '/title/text', value: 'Autre' }],
  layout: null,
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('the signal of a call covers the token too: a Portal that says nothing does not hold it', async () => {
  const never = () => new Promise<never>(() => {});
  const send = vi.fn(async () => new Response(null, { status: 401 }));
  const signal = () => AbortSignal.timeout(20);
  const silent = createRequest({ auth: { freshToken: never, refresh: never }, fetch: send, tab: TAB });
  await expect(silent('GET', '/api/jobs', { signal: signal() })).rejects.toMatchObject({ code: 'offline' });
  expect(send).not.toHaveBeenCalled();
  const refused = createRequest({
    auth: { freshToken: async () => fresh('first'), refresh: never },
    ...{ fetch: send, tab: TAB },
  });
  await expect(refused('GET', '/api/jobs', { signal: signal() })).rejects.toMatchObject({ code: 'offline' });
  expect(send).toHaveBeenCalledTimes(1);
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
        {
          ...{
            id: ID,
            title: 'a',
            format: 'a4-portrait',
            revision: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          ...{ access: 'own', owner: 'demo', shared: false },
        },
      ],
    }),
  );
  const api = createApiClient({ auth: setup().auth, fetch, tab: TAB });
  expect(await api.list({ before: '2026-01-02T00:00:00.000Z' })).toHaveLength(1);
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
test('a map that is refused is named by its block', async () => {
  const refused = Response.json({ error: 'map-refused', block: 'map-1' }, { status: 422 });
  await expect(answering(() => refused).read(ID)).rejects.toMatchObject({
    ...{ code: 'map-refused', block: 'map-1', revision: null },
  });
});
test('a style that is refused says where, and why', async () => {
  const body = { block: 'map-1', path: '/layers/0/url', kind: 'protected', layer: 'repairs' };
  const refused = () => Response.json({ error: 'style-refused', ...body }, { status: 422 });
  await expect(answering(refused).read(ID)).rejects.toMatchObject({ code: 'style-refused', ...body });
});
// A proxy, or a page of an access point: whether the service did the work is unknown, so nothing is final.
test('a change of a page left open on the first application: conflict, and nothing is written', async () => {
  const { service, api } = setup();
  await api.lock(ID);
  const { schemaVersion: _, ...old } = request();
  const stale = { ...old, schemaVersion: 1 };
  await expect(api.change(ID, stale)).rejects.toMatchObject({ code: 'conflict', revision: 1 });
  expect(service.find(ID)).toMatchObject({ revision: 1, definition: newDefinition('page-1') });
  // Known already: its answer, not a conflict.
  service.find(ID).changes.set(stale.changeId, 1);
  expect(await api.change(ID, stale)).toEqual({ revision: 1 });
});
test('the signed request serves the other routes of the service, with the same renewal', async () => {
  const { auth } = setup();
  const seen: [string, RequestInit][] = [];
  const send = createRequest({
    auth,
    fetch: async (input, init = {}) => {
      seen.push([String(input), init]);
      return new Response('{}', { status: seen.length === 1 ? 401 : 200 });
    },
    tab: TAB,
  });
  expect((await send('PUT', '/api/assets/a', { body: { a: 1 } })).status).toBe(200);
  expect(seen.map(([path]) => path)).toEqual(['/api/assets/a', '/api/assets/a']);
  const tokens = seen.map(([, { headers }]) => new Headers(headers).get('x-esri-authorization'));
  expect(tokens).toEqual(['Bearer first', 'Bearer second']);
  expect(seen[1]?.[1]).toMatchObject({ method: 'PUT', body: '{"a":1}', redirect: 'error' });
});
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
  const record = {
    ...{ id: ID, revision: 1, updatedAt: '2026-01-01T00:00:00.000Z', definition, layout: null },
    ...{ access: 'own', owner: 'demo', editor: null, editingSince: null },
  };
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

const toExport: ExportRequest = {
  output: 'pdf',
  document: {
    ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
    pages: [{ title: 'Page 1', format: 'square', blocks: [] }],
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 3, sources: [], dataDate: null },
  },
};
const fileOf = (type = 'application/pdf', body: BodyInit = '%PDF-') =>
  new Response(body, { headers: { 'content-type': type } });
const never = () => new AbortController().signal;
function exporting(...responses: (() => Response | Promise<Response>)[]) {
  const { auth } = setup();
  const fetch = vi.fn(async (_url: string, init: RequestInit): Promise<Response> => {
    init.signal?.throwIfAborted();
    return (responses.shift() ?? fileOf)();
  });
  return { auth, fetch, api: createApiClient({ auth, fetch: fetch as typeof globalThis.fetch, tab: TAB }) };
}

test.each([
  ['pdf', 'application/pdf'],
  ['pdf-accessible', 'application/pdf'],
  ['pdf-printer', 'application/pdf'],
  ['png', 'image/png'],
  ['svg', 'image/svg+xml; charset=utf-8'],
] as const)('an export sends the document, and gives the file: %s', async (output, type) => {
  const { fetch, api } = exporting(() => fileOf(type, 'abc'));
  const { file, warnings } = await api.exportFile(ID, { ...toExport, output }, never());
  expect(warnings).toEqual([]);
  expect(await file.text()).toBe('abc');
  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(url).toBe(`/api/definitions/${ID}/exports`);
  expect(init?.method).toBe('POST');
  const headers = new Headers(init?.headers);
  expect(headers.get('content-type')).toBe('application/json');
  expect(headers.get('x-esri-authorization')).toBe('Bearer first');
  // A text, never a stream: the browser announces its size, which the service requires.
  expect(init?.body).toBe(JSON.stringify({ ...toExport, output }));
});
test('an export tells what changed in the file', async () => {
  const { api } = exporting(() => {
    const response = fileOf();
    response.headers.set('x-export-warnings', 'gradient-rasterized,transparency-shift');
    return response;
  });
  const { warnings } = await api.exportFile(ID, { ...toExport, output: 'pdf-printer' }, never());
  expect(warnings).toEqual(['gradient-rasterized', 'transparency-shift']);
});
test('an export waits longer than the service, the other calls do not', async () => {
  const limit = vi.spyOn(AbortSignal, 'timeout');
  await exporting().api.exportFile(ID, toExport, never());
  // The 75 s of the service, then the 60 s that it leaves to take the file.
  expect(limit.mock.calls[0]?.[0]).toBeGreaterThan(135_000);
  limit.mockClear();
  await setup().api.read(ID);
  expect(limit).toHaveBeenCalledExactlyOnceWith(60_000);
});
test('an export stops at its limit', async () => {
  const { fetch, api } = exporting();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort());
  await expect(api.exportFile(ID, toExport, never())).rejects.toMatchObject({ code: 'offline' });
  expect(fetch.mock.calls.map(([, init]) => init.signal?.aborted)).toEqual([true]);
});
test('an export refused for its token is sent once more', async () => {
  const { auth, fetch, api } = exporting(() => new Response(null, { status: 401 }));
  await api.exportFile(ID, toExport, never());
  expect(auth.refresh).toHaveBeenCalledExactlyOnceWith('first');
  expect(fetch).toHaveBeenCalledTimes(2);
});
test('an export cancelled stops its request, even before the token is there', async () => {
  const { fetch, api } = exporting(() => fileOf());
  const stop = new AbortController();
  const file = api.exportFile(ID, toExport, stop.signal);
  stop.abort();
  await expect(file).rejects.toBeInstanceOf(ApiFailure);
  expect(fetch.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(true);
});
test.each([
  ['invalid', 400],
  ['not-found', 404],
  ['too-large', 413],
  ['quota', 429],
  ['export-quota', 429],
  ['unsupported', 501],
  ['unavailable', 503],
  ['busy', 503],
  ['export-timeout', 504],
] as const)('an export refused says why: %s', async (error, status) => {
  const { api } = exporting(() => Response.json({ error }, { status }));
  await expect(api.exportFile(ID, toExport, never())).rejects.toMatchObject({ code: error });
});
// Saved as a PDF, the page of a proxy would only open as a broken file.
test.each([
  ['the page of a proxy', () => fileOf('text/html', '<html>')],
  ['another kind of file', () => fileOf('image/png')],
  ['an empty file', () => fileOf('application/pdf', '')],
])('an export never gives %s', async (_, response) => {
  await expect(exporting(response).api.exportFile(ID, toExport, never())).rejects.toMatchObject({
    code: 'unavailable',
  });
});
test('an export cut on its way gives nothing', async () => {
  const cut = () => {
    let sent = false;
    const body = new ReadableStream({
      pull(stream) {
        if (sent) stream.error(new TypeError('network error'));
        else stream.enqueue(new Uint8Array([37]));
        sent = true;
      },
    });
    return fileOf('application/pdf', body);
  };
  await expect(exporting(cut).api.exportFile(ID, toExport, never())).rejects.toMatchObject({
    code: 'offline',
  });
});
