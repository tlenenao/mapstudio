import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect, createServer, type Socket } from 'node:net';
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
  // Known, but here the database is down: catalogue.test.ts reads them whole.
  const known = await app.inject({ url: '/api/settings', headers: token });
  expect([known.statusCode, known.json()]).toEqual([503, { error: 'unavailable' }]);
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
      "connect-src 'self' https://portal.example https://server.example:6443 https://open.example;",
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
  for (const url of ['/', '/e/some-id', '/unknown?x=1', '/renderer', '/x?y=%zz&z=/render']) {
    const r = await app.inject(url);
    expect([r.headers['content-type'], r.body]).toEqual([
      'text/html; charset=utf-8',
      expect.stringContaining('<title>MapStudio</title>'),
    ]);
  }
  expect((await app.inject('/assets/main.js')).headers['content-type']).toContain('javascript');
  for (const url of [
    '/render',
    '/render/',
    '/render/x',
    '/render?x=1',
    '/%72ender',
    '/Render',
    '/%52ENDER/x',
  ])
    expect([url, (await app.inject(url)).statusCode]).toEqual([url, 404]);
  for (const url of ['/../package.json', '/..%2f..%2fapp.ts', '/assets/..%2f..%2f..%2fapp.ts'])
    expect((await app.inject(url)).body).not.toContain('import ');
});

test('300 requests a minute for each person', async () => {
  const { clock, app: limited } = startServiceForLimits();
  const ask = async (name: string) =>
    (
      await limited.inject({
        // No route, so no database.
        url: '/api/unknown',
        headers: { 'x-esri-authorization': `Bearer token-${name}` },
      })
    ).statusCode;
  for (let i = 0; i < 300; i++) expect(await ask('amber')).toBe(404);
  expect(await ask('amber')).toBe(429);
  expect(await ask('jade')).toBe(404);
  clock.now += 60_000;
  expect(await ask('amber')).toBe(404);
});
const startServiceForLimits = () => startService(database);
test('4 writes at once for each person: their bodies share the memory of the service', async () => {
  const own = startService(database);
  await own.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = own.app.server.address() as AddressInfo;
  const start = (name: string, method = 'POST') => {
    const path = method === 'POST' ? '' : `/${randomUUID()}`;
    const sent = request(`http://127.0.0.1:${port}/api/definitions${path}`, {
      method,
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
  const sent = Array.from({ length: 10 }, () => start('amber'));
  const answers: unknown[] = [];
  for (const { status } of sent) status.then((code) => answers.push(code));
  await vi.waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(6));
  const refused = start('amber');
  expect(await refused.status).toBe(429);
  // Exactly 4 are being read: the others have their answer.
  expect(answers).toEqual(Array.from({ length: 6 }, () => 429));
  for (const method of ['PATCH', 'PUT', 'DELETE']) {
    const { sent, status } = start('amber', method);
    expect([method, await status]).toEqual([method, 429]);
    sent.destroy();
  }
  const read = await own.app.inject({ url: '/api/unknown', headers: token });
  expect(read.statusCode).toBe(404);
  // Another person is not held back: refused for its content only.
  const jade = start('jade');
  jade.sent.end('123456789');
  expect(await jade.status).toBe(400);
  // Left in the middle or answered, a write gives its place back.
  for (const write of [...sent, refused]) write.sent.destroy();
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

test('30 MB of bodies at once for everyone, and no more', async () => {
  const own = startService(database);
  await own.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = own.app.server.address() as AddressInfo;
  let person = 0;
  const MB = 1024 * 1024;
  // Another person each time. In pieces, without a length, the body counts for the largest one.
  const start = (length: number | null) => {
    const headers = {
      'x-esri-authorization': `Bearer token-p${person++}`,
      'content-type': 'application/json',
      ...(length === null ? {} : { 'content-length': length }),
    };
    const sent = request(`http://127.0.0.1:${port}/api/definitions`, { method: 'POST', headers });
    sent.on('error', () => {}).write('{');
    const status = new Promise((done) => sent.on('response', (r) => done(r.resume().statusCode)));
    return { sent, status };
  };
  const reading = (count: number) =>
    vi.waitFor(() => expect(own.portal.calls.length).toBeGreaterThanOrEqual(count));
  const connections = () => new Promise((done) => own.app.server.getConnections((_, count) => done(count)));
  for (const [length, most] of [
    [2 * MB, 15],
    [null, 14],
  ] as const) {
    const before = own.portal.calls.length;
    const pending = Array.from({ length: most }, () => start(length));
    await reading(before + most);
    const refused = start(length ? 100 : 2 * MB);
    expect(await refused.status).toBe(503);
    // Refused for good, not for now: never to be sent again.
    for (const { sent } of [...pending.slice(1), refused]) sent.destroy();
    await vi.waitFor(async () => expect(await connections()).toBeLessThanOrEqual(1));
    const huge = start(40 * MB);
    expect(await huge.status).toBe(413);
    huge.sent.destroy();
    pending[0]?.sent.destroy();
    await vi.waitFor(async () => expect(await connections()).toBe(0));
  }
  // Whatever way they ended, all of them gave their place back: 15 fit again.
  const before = own.portal.calls.length;
  const again = Array.from({ length: 14 }, () => start(2 * MB));
  await reading(before + 14);
  const last = start(10);
  last.sent.end('123456789');
  expect(await last.status).toBe(400);
  for (const { sent } of again) sent.destroy();
  await own.app.close();
});
test('writes without a body take none of the 30 MB', async () => {
  // A database that never answers: every write waits for it.
  const sockets: Socket[] = [];
  const silent = createServer((socket) => sockets.push(socket.on('error', () => {}))).listen(0, '127.0.0.1');
  await new Promise((ready) => silent.once('listening', ready));
  const { port } = silent.address() as AddressInfo;
  const slow = openDatabase(`postgres://127.0.0.1:${port}/x`);
  const own = startService(slow.database);
  const waiting = Array.from({ length: 20 }, (_, i) =>
    own.as(`p${i}`)('DELETE', `/api/definitions/${randomUUID()}`),
  );
  await vi.waitFor(() => expect(own.portal.calls).toHaveLength(20));
  expect((await own.as('jade')('POST', '/api/definitions', {})).status).toBe(400);
  for (const { status } of await Promise.all(waiting)) expect(status).toBe(503);
  for (const socket of sockets) socket.destroy();
  silent.close();
  await own.app.close();
  await slow.database.destroy();
});
test('nothing is written in the middle of an answer', async () => {
  const own = startService(database);
  own.app.get('/half', (_, reply) => {
    reply.hijack();
    reply.raw.write('half');
  });
  await own.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = own.app.server.address() as AddressInfo;
  const got = await new Promise<string>((done) => {
    let text = '';
    const socket = connect(port, '127.0.0.1', () => socket.write('GET /half HTTP/1.1\r\nhost: x\r\n\r\n'));
    socket.on('error', () => {}).on('close', () => done(text));
    socket.on('data', (data) => {
      text += data;
      if (text.endsWith('half\r\n')) socket.write('malformed\r\n\r\n');
    });
  });
  expect(got.match(/HTTP\/1\.1/g)).toHaveLength(1);
  expect(got.endsWith('half\r\n')).toBe(true);
  await own.app.close();
});
test('a request too slow or malformed gets the same answer as the others', async () => {
  const own = startService(database);
  // Checked by Node every 30 seconds, so it can last 90.
  expect(own.app.server.requestTimeout).toBe(60_000);
  await own.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = own.app.server.address() as AddressInfo;
  const answerTo = (text: string, act: () => void = () => {}) =>
    new Promise<string>((done) => {
      let got = '';
      const socket = connect(port, '127.0.0.1', () => socket.write(text, act));
      socket.on('data', (data) => (got += data)).on('close', () => done(got));
    });
  const malformed = await answerTo('secret-token\r\n\r\n');
  const slow = answerTo('POST /api/definitions HTTP/1.1\r\nhost: x\r\ncontent-length: 9\r\n\r\n{');
  own.app.server.once('connection', (socket) => {
    const late = Object.assign(new Error('secret-token'), { code: 'ERR_HTTP_REQUEST_TIMEOUT' });
    own.app.server.emit('clientError', late, socket);
  });
  for (const [answer, status, error] of [
    [malformed, '400 Bad Request', 'invalid'],
    [await slow, '408 Request Timeout', 'unavailable'],
  ] as const) {
    const [head = '', body = ''] = answer.split('\r\n\r\n');
    expect(head).toContain(`HTTP/1.1 ${status}`);
    expect(JSON.parse(body)).toEqual({ error });
    expect(head.toLowerCase()).toContain('content-security-policy: ');
    expect(head.toLowerCase()).toContain('cache-control: no-store');
  }
  expect(own.log()).not.toContain('secret-token');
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
test('a policy and its signatures need the right on the settings, before the body is read', async () => {
  for (const [method, url] of [
    ['POST', '/api/catalogue/layer-policy'],
    ['POST', '/api/catalogue/layer-policy/repairs/retire'],
    ['GET', '/api/signatures'],
  ] as const) {
    // Neither JSON nor a policy.
    const headers = { ...token, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) };
    const r = await app.inject({ method, url, headers, ...(method === 'POST' ? { payload: '{' } : {}) });
    expect([url, r.statusCode, r.json()]).toEqual([url, 403, { error: 'forbidden' }]);
  }
});
test('an unknown tab or person is no reason to answer 500', async () => {
  const r = await app.inject({
    method: 'PUT',
    url: `/api/definitions/${randomUUID()}/lock`,
    headers: { ...token, 'x-tab': 'é' },
  });
  expect(r.statusCode).toBe(400);
});
