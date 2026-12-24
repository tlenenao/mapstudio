import { createHash, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_THEME, type ExportOutput } from '@mapstudio/core';
import { afterEach, expect, test, vi } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakePortal, open, startService, titled } from '../testing/service.ts';

const MB = 1024 * 1024;
const FILE = Buffer.from('%PDF-file');
const HOUR = 3_600_000;

const documentOf = (changes: object = {}) => ({
  version: 1,
  title: 'Titre',
  language: 'fr',
  bleed: 0,
  theme: DEFAULT_THEME,
  pages: [{ format: 'square', blocks: [] }],
  files: [],
  metadata: { author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision: 1 },
  ...changes,
});
// A document as heavy as asked.
const heavy = (bytes: number) => ({
  files: [{ id: 'map', type: 'application/pdf', base64: 'A'.repeat(Math.ceil(bytes / 4) * 4) }],
});
const requestOf = (changes: object = {}, output: ExportOutput | 'jpeg' = 'pdf') =>
  JSON.stringify({ output, document: documentOf(changes) });

type Asked = { url: string; headers: Headers; body: string; signal: AbortSignal };

afterEach(() => void vi.restoreAllMocks());

describeWithDatabase('the exports', () => {
  const context = useDatabase();
  const { database } = context.open();
  const portal = fakePortal();
  const asked: Asked[] = [];
  const make = async (_: Asked): Promise<Response> => new Response(FILE);
  const renderer = { answer: make };
  const service = startService(database, {
    fetch: async (url: URL | string, init: RequestInit) => {
      if (!String(url).startsWith('http://render.example')) return portal.fetch(url, init);
      const { signal, headers, body } = init;
      const received = {
        url: String(url),
        headers: new Headers(headers),
        body: await new Response(body ?? null).text(),
        signal: signal as AbortSignal,
      };
      asked.push(received);
      return renderer.answer(received);
    },
  });
  afterEach(() => {
    renderer.answer = make;
    asked.length = 0;
  });
  // Never answers, until the request is given up.
  const silent = ({ signal }: Asked) =>
    new Promise<Response>((_resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop);
    });

  const headersOf = (username: string) => ({
    'x-esri-authorization': `Bearer token-${username}`,
    'content-type': 'application/json',
  });
  const send = (username: string, url: string, payload: string | Buffer = requestOf()) =>
    service.app.inject({ method: 'POST', url: `${url}/exports`, headers: headersOf(username), payload });
  const rows = (username: string) =>
    database.selectFrom('exports').selectAll().where('author', '=', username).execute();
  // Each test has its own person: the count of the day is theirs.
  const person = async () => {
    const username = `person-${randomUUID()}`;
    return { username, url: await open(service.as(username)) };
  };
  const spend = async (username: string, url: string, count: number, at = service.clock.now) => {
    await database
      .insertInto('exports')
      .values(
        Array.from({ length: count }, () => ({
          id: randomUUID(),
          definition_id: url.split('/').at(-1) as string,
          output: 'pdf' as const,
          author: username,
          revision: 1,
          sha256: '',
          created_at: new Date(at),
        })),
      )
      .execute();
  };

  test.each([
    ['pdf', 'application/pdf'],
    ['png', 'image/png'],
    ['svg', 'image/svg+xml'],
  ] as const)('gives the %s back, and keeps its fingerprint', async (output, type) => {
    const { username, url } = await person();
    const response = await send(username, url, requestOf({}, output));
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': type,
      'content-disposition': 'attachment',
      'cache-control': 'no-store',
    });
    expect(response.rawPayload.equals(FILE)).toBe(true);
    expect(await rows(username)).toEqual([
      {
        id: expect.any(String),
        definition_id: url.split('/').at(-1),
        output,
        author: username,
        revision: 1,
        sha256: createHash('sha256').update(FILE).digest('hex'),
        created_at: new Date(service.clock.now),
      },
    ]);
  });
  test('the renderer receives the document, and nothing of the person but it', async () => {
    const { username, url } = await person();
    await send(username, url);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe('http://render.example/render');
    expect(asked[0]?.body).toBe(requestOf());
    expect([...(asked[0]?.headers.entries() ?? [])]).toEqual([['content-type', 'application/json']]);
    expect(service.log()).not.toContain('Zoé');
    expect(service.log()).not.toContain(username);
  });
  test.each([
    ['is not JSON', '{"output"'],
    ['is empty', ''],
    ['has no page', requestOf({ pages: [] })],
    ['asks for an unknown kind of file', requestOf({}, 'jpeg')],
    // Neither the file nor the trace may tell a revision that does not exist.
    ['is of a later revision', requestOf({ metadata: { ...documentOf().metadata, revision: 2 } })],
  ])('refuses a request that %s', async (_label, payload) => {
    const { username, url } = await person();
    const response = await send(username, url, payload);
    expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid' }]);
    expect(asked).toEqual([]);
  });
  test('refuses millions of values before it reads them: they would not fit in the memory', async () => {
    const { username, url } = await person();
    const parse = vi.spyOn(JSON, 'parse');
    const response = await send(username, url, `[${'{},'.repeat(5_000_000)}{}]`);
    expect(response.statusCode).toBe(400);
    expect(parse.mock.calls.filter(([text]) => String(text).length > MB)).toEqual([]);
  });
  test('the infographic of another person does not exist, nor does a deleted one', async () => {
    const { username, url } = await person();
    const other = await person();
    const answer = async (address: string) => (await send(username, address)).statusCode;
    expect(await answer(other.url)).toBe(404);
    expect(await answer('/api/definitions/unknown')).toBe(404);
    await service.as(username)('DELETE', url);
    expect(await answer(url)).toBe(404);
    expect(asked).toEqual([]);
  });
  test.each(['pdf-accessible', 'pdf-printer'] as const)('does not make a %s yet', async (output) => {
    const { username, url } = await person();
    const response = await send(username, url, requestOf({}, output));
    expect([response.statusCode, response.json()]).toEqual([501, { error: 'unsupported' }]);
    expect(await rows(username)).toEqual([]);
  });

  test('30 exports a day for each person', async () => {
    const { username, url } = await person();
    await spend(username, url, 29);
    expect((await send(username, url)).statusCode).toBe(200);
    const refused = await send(username, url);
    expect([refused.statusCode, refused.json()]).toEqual([429, { error: 'quota' }]);
    expect(await rows(username)).toHaveLength(30);
    const other = await person();
    expect((await send(other.username, other.url)).statusCode).toBe(200);
  });
  test('a new day starts at midnight', async () => {
    const { username, url } = await person();
    // 10:00 in the service.
    await spend(username, url, 30, service.clock.now - 10 * HOUR - 1);
    expect((await send(username, url)).statusCode).toBe(200);
    await spend(username, url, 29, service.clock.now - 10 * HOUR);
    expect((await send(username, url)).statusCode).toBe(429);
  });
  test('an export in progress counts, so that two do not both pass for the last one of the day', async () => {
    const { username, url } = await person();
    await spend(username, url, 29);
    const release = Promise.withResolvers<Response>();
    renderer.answer = () => release.promise;
    const first = send(username, url);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect((await send(username, url)).statusCode).toBe(429);
    release.resolve(new Response(FILE));
    expect((await first).statusCode).toBe(200);
  });
  test.each<[string, () => Promise<Response>]>([
    ['is full', async () => Response.json({ message: 'secret detail' }, { status: 503 })],
    ['takes too long', async () => new Response(null, { status: 504 })],
    [
      'cannot be reached',
      async () => {
        throw new TypeError('secret detail');
      },
    ],
  ])('a renderer that %s gives 503, and the export does not count', async (_label, answer) => {
    const { username, url } = await person();
    renderer.answer = answer;
    const response = await send(username, url);
    expect([response.statusCode, response.json()]).toEqual([503, { error: 'unavailable' }]);
    expect(service.log()).not.toContain('secret detail');
    expect(await rows(username)).toEqual([]);
  });
  test('a file that the renderer cannot read is a fault of the request', async () => {
    const { username, url } = await person();
    renderer.answer = async () => new Response(null, { status: 400 });
    const response = await send(username, url);
    expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid' }]);
    expect(await rows(username)).toEqual([]);
  });
  test('a silent renderer gives 503', async () => {
    const { username, url } = await person();
    const late = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(late.signal);
    renderer.answer = silent;
    const sent = send(username, url);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    // Longer than the renderer gives itself for an A3 page.
    expect(timeout.mock.calls.at(-1)?.[0]).toBeGreaterThan(60_000);
    late.abort(new DOMException('late', 'TimeoutError'));
    const response = await sent;
    expect([response.statusCode, response.json()]).toEqual([503, { error: 'unavailable' }]);
  });

  test('takes a body of 3 MB, which no other route takes, and none above 40 MB', async () => {
    const { username, url } = await person();
    const payload = requestOf(heavy(3 * MB));
    expect((await send(username, url, payload)).statusCode).toBe(200);
    expect(asked[0]?.body.length).toBe(payload.length);
    for (const [method, address] of [
      ['POST', '/api/definitions'],
      ['PATCH', url],
      ['POST', `${url}/versions`],
    ] as const) {
      const { statusCode } = await service.app.inject({
        method,
        url: address,
        headers: headersOf(username),
        payload,
      });
      expect(statusCode).toBe(413);
    }
    const large = await send(username, url, Buffer.alloc(41 * MB, ' '));
    expect([large.statusCode, large.json()]).toEqual([413, { error: 'too-large' }]);
  });
  test('two at once, for everyone, beside the other writes', async () => {
    const [first, second, third] = [await person(), await person(), await person()];
    const release = Promise.withResolvers<void>();
    renderer.answer = async () => {
      await release.promise;
      return new Response(FILE);
    };
    // More than the 30 MB of the other writes.
    const running = [first, second].map(({ username, url }) =>
      send(username, url, requestOf(heavy(20 * MB))),
    );
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: 10_000 });
    expect((await send(third.username, third.url)).statusCode).toBe(503);
    const write = await service.as(third.username)('POST', '/api/definitions', {
      definition: titled('Deux'),
      layout: null,
    });
    expect(write.status).toBe(201);
    release.resolve();
    expect((await Promise.all(running)).map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    expect((await send(third.username, third.url)).statusCode).toBe(200);
  });
  test('a client that leaves stops the renderer, frees its place, and is not counted', async () => {
    const own = startService(database, {
      fetch: async (url: URL | string, init: RequestInit) => {
        if (!String(url).startsWith('http://render.example')) return portal.fetch(url, init);
        const received = { url: '', headers: new Headers(), body: '', signal: init.signal as AbortSignal };
        asked.push(received);
        return renderer.answer(received);
      },
    });
    await own.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = own.app.server.address() as AddressInfo;
    const { username, url } = await person();
    renderer.answer = silent;
    // One more than there are places.
    for (let i = 1; i <= 3; i++) {
      const leaving = httpRequest(`http://127.0.0.1:${port}${url}/exports`, {
        method: 'POST',
        headers: headersOf(username),
      });
      leaving.on('error', () => {});
      leaving.end(requestOf());
      await vi.waitFor(() => expect(asked).toHaveLength(i));
      leaving.destroy();
      await vi.waitFor(() => expect(asked.at(-1)?.signal.aborted).toBe(true));
    }
    await own.app.close();
    expect(await rows(username)).toEqual([]);
  });
});
