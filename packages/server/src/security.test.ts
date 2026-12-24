import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { openDatabase } from './database.ts';
import { INVALID_TOKEN, json, startService } from './testing/service.ts';

// Nothing listens there: these tests need no database, except to see it fail.
const { database } = openDatabase('postgres://someone:hidden-password@127.0.0.1:1/x');
const service = startService(database);
const { app } = service;
const token = { 'x-esri-authorization': 'Bearer token-amber' };
const usual = service.portal.answer;
afterEach(() => {
  service.portal.answer = usual;
});
afterAll(async () => {
  await app.close();
  await database.destroy();
});

test('the public configuration holds the Portal and the client, nothing else', async () => {
  const r = await app.inject('/api/config');
  expect([r.statusCode, r.json()]).toEqual([
    200,
    { portalUrl: 'https://portal.example/portal', clientId: 'mapstudio' },
  ]);
});
test('the settings need a token', async () => {
  const refused = await app.inject('/api/settings');
  expect([refused.statusCode, refused.json()]).toEqual([401, { error: 'unauthenticated' }]);
  const r = await app.inject({ url: '/api/settings', headers: token });
  expect([r.statusCode, r.json()]).toEqual([
    200,
    { trustedUrls: ['https://server.example:6443/arcgis'], timeZone: 'Etc/UTC', indicators: [] },
  ]);
});
test.each([
  'secret-token',
  'Basic secret-token',
  'Bearer',
  'Bearer ',
  'Bearer secret-token, Bearer token-amber',
  `Bearer ${'a'.repeat(5000)}`,
  'Bearer é',
])('refuses the header %j without asking the Portal', async (value) => {
  const calls = service.portal.calls.length;
  const r = await app.inject({ url: '/api/settings', headers: { 'x-esri-authorization': value } });
  expect([r.statusCode, r.json()]).toEqual([401, { error: 'unauthenticated' }]);
  expect(service.portal.calls.length).toBe(calls);
});
test.each([
  ['refused', async () => json(INVALID_TOKEN), 401, 'unauthenticated'],
  [
    'silent',
    async () => Promise.reject(new DOMException('secret-token', 'TimeoutError')),
    503,
    'unavailable',
  ],
])('answers when the token is %s', async (_, answer, status, error) => {
  service.portal.answer = answer;
  const r = await app.inject({
    url: '/api/settings',
    headers: { 'x-esri-authorization': 'Bearer secret-token' },
  });
  expect([r.statusCode, r.json()]).toEqual([status, { error }]);
});
test('the body of a stranger is not read', async () => {
  const r = await app.inject({
    method: 'POST',
    url: '/api/definitions',
    payload: `"${'a'.repeat(3_000_000)}"`,
  });
  expect(r.statusCode).toBe(401);
});
test('nothing after the hook sees the token', async () => {
  const seen = startService(database);
  let headers = '';
  seen.app.get('/probe', async (request) => {
    headers = JSON.stringify([
      request.headers,
      request.raw.headers,
      request.raw.rawHeaders,
      request.raw.headersDistinct,
    ]);
    return {};
  });
  await seen.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = seen.app.server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/probe`, {
    headers: { 'X-Esri-Authorization': 'Bearer secret-token', 'x-tab': 'kept' },
  });
  expect([response.status, await response.text()]).toEqual([200, '{}']);
  await seen.app.close();
  expect(headers).toContain('kept');
  expect(headers).not.toContain('secret-token');
});

test.each([
  ['GET', '/', 200],
  ['GET', '/e/some-id', 200],
  ['GET', '/assets/main.js', 200],
  ['GET', '/health', 200],
  ['GET', '/api/config', 200],
  ['GET', '/api/settings', 401],
  ['GET', '/api/unknown', 401],
  ['GET', '/api/%zz', 400],
  ['GET', '/%zz', 400],
  ['GET', '/render', 404],
  ['POST', '/', 404],
] as const)('%s %s answers %i with the security headers', async (method, url, status) => {
  const r = await app.inject({ method, url });
  expect(r.statusCode).toBe(status);
  expect(r.headers).toMatchObject({
    'content-security-policy': expect.stringContaining(
      "connect-src 'self' https://portal.example https://server.example:6443;",
    ),
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
  if (url.startsWith('/api')) expect(r.headers['cache-control']).toBe('no-store');
  if (url.startsWith('/api') && status !== 200) expect(Object.keys(r.json())).toEqual(['error']);
});
test('an unknown address of the API is not the application', async () => {
  const known = await app.inject({ url: '/api/unknown', headers: token });
  expect([known.statusCode, known.json()]).toEqual([404, { error: 'not-found' }]);
  const method = await app.inject({ method: 'PUT', url: '/api/settings', headers: token });
  expect([method.statusCode, method.json()]).toEqual([404, { error: 'not-found' }]);
});
test('serves the application on its own routes, but not the page to print', async () => {
  for (const url of ['/', '/e/some-id', '/unknown?x=1']) {
    const r = await app.inject(url);
    expect([r.headers['content-type'], r.body]).toEqual([
      'text/html; charset=utf-8',
      expect.stringContaining('<title>MapStudio</title>'),
    ]);
  }
  expect((await app.inject('/assets/main.js')).headers['content-type']).toContain('javascript');
  for (const url of ['/render', '/render/', '/render?x=1', '/%72ender'])
    expect([url, (await app.inject(url)).statusCode]).toEqual([url, 404]);
  for (const url of ['/../package.json', '/..%2f..%2fapp.ts', '/assets/..%2f..%2f..%2fapp.ts'])
    expect((await app.inject(url)).body).not.toContain('import ');
});

test('300 requests a minute for each person', async () => {
  const { clock, app: limited } = startServiceForLimits();
  const ask = async (name: string) =>
    (
      await limited.inject({
        url: '/api/settings',
        headers: { 'x-esri-authorization': `Bearer token-${name}` },
      })
    ).statusCode;
  for (let i = 0; i < 300; i++) expect(await ask('amber')).toBe(200);
  expect(await ask('amber')).toBe(429);
  expect(await ask('jade')).toBe(200);
  clock.now += 60_000;
  expect(await ask('amber')).toBe(200);
});
const startServiceForLimits = () => startService(database);
test('10 writes at once for each person: their bodies share the memory of the service', async () => {
  const own = startService(database);
  await own.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = own.app.server.address() as AddressInfo;
  const start = (name: string) => {
    const sent = request(`http://127.0.0.1:${port}/api/definitions`, {
      method: 'POST',
      headers: {
        'x-esri-authorization': `Bearer token-${name}`,
        'content-type': 'application/json',
        'content-length': 10,
      },
    });
    sent.on('error', () => {}).write('{');
    const status = new Promise((done) => sent.on('response', (r) => done(r.resume().statusCode)));
    return { sent, status };
  };
  const pending = Array.from({ length: 10 }, () => start('amber'));
  await vi.waitFor(() => expect(own.log().match(/incoming request/g)).toHaveLength(10));
  const refused = start('amber');
  expect(await refused.status).toBe(429);
  const read = await own.app.inject({ url: '/api/settings', headers: token });
  expect(read.statusCode).toBe(200);
  // Another person is not held back: refused for its content only.
  const jade = start('jade');
  jade.sent.end('123456789');
  expect(await jade.status).toBe(400);
  // Left in the middle or answered, a write gives its place back.
  for (const { sent } of [...pending, refused]) sent.destroy();
  const status = async () => {
    const next = start('amber');
    next.sent.end('123456789');
    return next.status;
  };
  await vi.waitFor(async () => expect(await status()).toBe(400));
  for (let i = 0; i < 12; i++) expect(await status()).toBe(400);
  // Also when the client left while the Portal was thinking: no other event will come.
  own.clock.now += 10 * 60_000;
  let answer = (_: Response) => {};
  own.portal.answer = () => new Promise((resolve) => (answer = resolve));
  const before = own.lines.length;
  const impatient = Array.from({ length: 10 }, () => start('amber'));
  await vi.waitFor(() => expect(own.lines.length).toBeGreaterThanOrEqual(before + 10));
  for (const { sent } of impatient) sent.destroy();
  await vi.waitFor(async () =>
    expect(await new Promise((done) => own.app.server.getConnections((_, count) => done(count)))).toBe(0),
  );
  answer(json({ username: 'amber' }));
  expect(await status()).toBe(400);
  await own.app.close();
});

test('an error of the database gives a code, and its log neither the address nor the message', async () => {
  const r = await app.inject({ url: '/api/definitions', headers: token });
  expect([r.statusCode, r.json()]).toEqual([503, { error: 'unavailable' }]);
  expect(service.log()).toContain('"reason":"ECONNREFUSED"');
  expect(service.log()).not.toContain('hidden-password');
});
test('the log holds neither header, body nor query, whatever the request', async () => {
  const own = startService(database);
  await own.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = own.app.server.address() as AddressInfo;
  const secret = 'secret-token';
  const at = `http://127.0.0.1:${port}`;
  const headers = { 'x-esri-authorization': `Bearer ${secret}`, authorization: `Bearer ${secret}` };
  own.portal.answer = async () => json({ error: { code: 498, message: secret } });
  for (const path of [
    '/',
    '/api/config',
    '/api/settings',
    '/api/definitions',
    `/unknown/${secret}`,
    `/api/${secret}`,
    '/%zz',
  ])
    for (const method of ['GET', 'POST'])
      await fetch(`${at}${path}?token=${secret}`, {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        ...(method === 'POST' ? { body: `{"${secret}"` } : {}),
      });
  own.portal.answer = async () => json({ username: 'amber' });
  for (const body of [`{"${secret}"`, `{"definition":"${secret}"}`])
    await fetch(`${at}/api/definitions`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body,
    });
  // Node reports what it cannot parse, with the bytes received.
  await new Promise<void>((done) => {
    const socket = connect(port, '127.0.0.1', () =>
      socket.write(`GET / HTTP/1.1\r\nX-Esri-Authorization: Bearer ${secret}\r\nbad header\r\n\r\n`),
    );
    socket.on('close', () => done()).resume();
  });
  // A client that leaves in the middle of its body.
  await new Promise<void>((done) => {
    const leaving = request(`${at}/api/definitions?token=${secret}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', 'content-length': 1000 },
    });
    leaving.on('error', () => done());
    leaving.write(`{"${secret}`, () => setTimeout(() => leaving.destroy(), 50));
  });
  await own.app.close();
  // The log is really captured.
  expect(own.lines.length).toBeGreaterThan(30);
  expect(own.log()).toContain('/api/definitions');
  expect(own.log()).not.toContain(secret);
});
test('the whole log of these tests holds no token', () => {
  expect(service.lines.length).toBeGreaterThan(30);
  expect(service.log()).not.toMatch(/secret-token|token-amber/);
});
test('an unknown tab or person is no reason to answer 500', async () => {
  const r = await app.inject({
    method: 'PUT',
    url: `/api/definitions/${randomUUID()}/lock`,
    headers: { ...token, 'x-tab': 'é' },
  });
  expect(r.statusCode).toBe(400);
});
