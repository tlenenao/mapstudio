import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { DEFAULT_THEME, type ExportOutput, newMapBlock } from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, expect, test, vi } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakePortal, open, startService, titled } from '../testing/service.ts';

const MB = 1024 * 1024;
const FILE = Buffer.from('%PDF-file');
const HOUR = 3_600_000;

const documentOf = (changes: object = {}) => ({
  version: 2,
  title: 'Titre',
  language: 'fr',
  bleed: 0,
  theme: DEFAULT_THEME,
  pages: [{ title: 'Page 1', format: 'square', blocks: [] }],
  files: [],
  metadata: {
    author: 'Zoé Exemple',
    date: '2026-01-15T10:00:00.000Z',
    revision: 1,
    sources: [],
    dataDate: null,
  },
  ...changes,
});
// A document as heavy as asked.
const heavy = (bytes: number) => ({
  files: [{ id: 'map', type: 'application/pdf', base64: 'A'.repeat(Math.ceil(bytes / 4) * 4) }],
});
const requestOf = (changes: object = {}, output: ExportOutput | 'jpeg' = 'pdf') =>
  JSON.stringify({ output, document: documentOf(changes) });

// As the renderer sends it: with its size.
const fileOf = (body: Buffer | ReadableStream<Buffer>, size = Buffer.isBuffer(body) ? body.length : 0) =>
  new Response(body as BodyInit, { headers: { 'content-length': String(size) } });
/** The end of an answer: whole or cut. */
async function received(response: IncomingMessage) {
  let size = 0;
  response.on('data', (part: Buffer) => {
    size += part.length;
  });
  // A cut answer is an error first: `once` would reject.
  response.on('error', () => {});
  await new Promise((closed) => response.on('close', closed));
  return { complete: response.complete, size };
}

type Asked = { url: string; headers: Headers; body: string; signal: AbortSignal };

afterEach(() => void vi.restoreAllMocks());

describeWithDatabase('the exports', () => {
  const context = useDatabase();
  const { database } = context.open();
  const portal = fakePortal();
  const asked: Asked[] = [];
  const make = async (_: Asked): Promise<Response> => fileOf(FILE);
  const renderer = { answer: make };
  const early: { answer: (() => Promise<Response>) | null } = { answer: null };
  const fetch = async (url: URL | string, init: RequestInit) => {
    if (!String(url).startsWith('http://render.example')) return portal.fetch(url, init);
    if (early.answer) return early.answer();
    const { signal, headers, body } = init;
    const request = {
      url: String(url),
      headers: new Headers(headers),
      body: await new Response(body ?? null).text(),
      signal: signal as AbortSignal,
    };
    asked.push(request);
    return renderer.answer(request);
  };
  const service = startService(database, { fetch });
  afterEach(() => {
    renderer.answer = make;
    early.answer = null;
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
  // A real connection, for what `inject` does not show.
  const connected = async () => {
    const { app, log } = startService(database, { fetch });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    // Without a payload, only the headers leave.
    const start = (
      username: string,
      url: string,
      payload: string | null = requestOf(),
      more: object = {},
    ) => {
      const headers = { ...headersOf(username), ...more };
      const options = { host: '127.0.0.1', port, path: `${url}/exports`, method: 'POST', headers };
      const sent = httpRequest({ ...options, agent: false }).on('error', () => {});
      if (payload === null) sent.flushHeaders();
      else sent.end(payload);
      return sent;
    };
    return { app, start, log };
  };
  const rows = (username: string) =>
    database.selectFrom('exports').selectAll().where('author', '=', username).execute();
  const get = (username: string, id: unknown) =>
    service.app.inject({ method: 'GET', url: `/api/files/${id}`, headers: headersOf(username) });
  const pieces = async (username: string) => {
    const { rows } = await sql`select 1 from file_pieces join files on files.id = file_id
      where owner = ${username}`.execute(database);
    return rows.length;
  };
  // Each test has its own person: the count of the day is theirs.
  const person = async () => {
    const username = `person-${randomUUID()}`;
    return { username, url: await open(service.as(username)) };
  };
  const spend = (username: string, count: number, at = service.clock.now) =>
    sql`insert into audit (at, actor, action, detail)
      select ${new Date(at)}::timestamptz, ${username}, 'export', '{}' from generate_series(1, ${count}::int)`.execute(
      database,
    );

  test.each([
    ['pdf', 'application/pdf'],
    ['pdf-accessible', 'application/pdf'],
    ['pdf-printer', 'application/pdf'],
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
        file_id: response.headers['x-kept-file'],
      },
    ]);
    const kept = await get(username, response.headers['x-kept-file']);
    expect(kept.rawPayload.equals(FILE)).toBe(true);
    expect(kept.headers['content-type']).toBe(response.headers['content-type']);
    // 90 days.
    const files = await database.selectFrom('files').selectAll().where('owner', '=', username).execute();
    expect(files).toMatchObject([{ expires_at: new Date(service.clock.now + 90 * 24 * HOUR), output }]);
  });
  test('the copy that cannot be kept takes nothing from the person, and the trace says it', async () => {
    const part = Buffer.alloc(100_000, 'a');
    const cut = async (username: string) => {
      // Between the two parts, so that the first piece is stored and the last one is not.
      let step = 0;
      const body = new ReadableStream<Buffer>(
        {
          pull: async (controller) => {
            if (step++ === 0) return controller.enqueue(part);
            await vi.waitFor(async () => expect(await pieces(username)).toBeGreaterThan(0));
            await database.deleteFrom('files').where('owner', '=', username).execute();
            controller.enqueue(part);
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      renderer.answer = async () => fileOf(body, 2 * part.length);
    };
    const { username, url } = await person();
    await cut(username);
    const response = await send(username, url);
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload.equals(Buffer.concat([part, part]))).toBe(true);
    expect(await rows(username)).toMatchObject([
      { file_id: null, sha256: createHash('sha256').update(response.rawPayload).digest('hex') },
    ]);
    expect((await get(username, response.headers['x-kept-file'])).statusCode).toBe(404);
    expect(await pieces(username)).toBe(0);
    expect(service.log()).toContain('export not kept');
  });
  test('without room, the file is given, not kept, and the answer says it', async () => {
    const { username, url } = await person();
    await sql`insert into files (id, owner, output, type, size, sha256, created_at)
      values (${randomUUID()}::uuid, ${username}, 'pdf', 'application/pdf', ${2 ** 31 - 1}, '', now())`.execute(
      database,
    );
    const response = await send(username, url);
    expect([response.statusCode, response.rawPayload.equals(FILE)]).toEqual([200, true]);
    expect(response.headers['x-kept-file']).toBeUndefined();
    expect(await rows(username)).toMatchObject([{ file_id: null }]);
    expect(await pieces(username)).toBe(0);
  });
  test('leaves one line in the audit, which names nothing, and none when it fails', async () => {
    const { username, url } = await person();
    const lines = () => database.selectFrom('audit').selectAll().where('actor', '=', username).execute();
    renderer.answer = async () => new Response(null, { status: 503 });
    expect((await send(username, url)).statusCode).toBe(503);
    expect(await lines()).toEqual([]);
    renderer.answer = make;
    expect((await send(username, url)).statusCode).toBe(200);
    expect(await lines()).toEqual([
      {
        id: expect.any(String),
        at: new Date(service.clock.now),
        ...{ actor: username, action: 'export', target: url.split('/').at(-1) },
        detail: { output: 'pdf', revision: 1 },
      },
    ]);
  });
  test('without its line in the audit, the file is not given, nor counted, nor kept', async () => {
    const { username, url } = await person();
    await sql`alter table audit rename to audit_away`.execute(database);
    try {
      expect(await send(username, url)).toMatchObject({
        statusCode: 503,
        payload: '{"error":"unavailable"}',
      });
    } finally {
      await sql`alter table audit_away rename to audit`.execute(database);
    }
    expect(await pieces(username)).toBe(0);
    expect(await rows(username)).toEqual([]);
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
  test('passes on what changed in the file, in the words of the contract only', async () => {
    const { username, url } = await person();
    const warned = async (value: string) => {
      renderer.answer = async () => {
        const response = fileOf(FILE);
        response.headers.set('x-export-warnings', value);
        return response;
      };
      return (await send(username, url, requestOf({}, 'pdf-printer'))).headers['x-export-warnings'];
    };
    expect(await warned('gradient-rasterized,transparency-shift')).toBe(
      'gradient-rasterized,transparency-shift',
    );
    expect(await warned('transparency-shift,secret detail')).toBe('transparency-shift');
    expect(await warned('secret detail')).toBeUndefined();
  });

  test('the whole file, though the answer of the renderer is collected before the file is read', async () => {
    const { username, url } = await person();
    const file = Buffer.alloc(200_000, 1);
    const server = createServer((_, response) => response.setHeader('content-length', file.length).end(file));
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const { port } = server.address() as AddressInfo;
    let held: Promise<unknown> = Promise.resolve();
    renderer.answer = async () => {
      // The service looks for room before it reads the file: it waits here.
      await new Promise<void>((locked) => {
        held = database.transaction().execute(async (trx) => {
          await sql`lock table files in access exclusive mode`.execute(trx);
          locked();
          await sql`select pg_sleep(0.2)`.execute(trx);
        });
      });
      return globalThis.fetch(`http://127.0.0.1:${port}`);
    };
    setFlagsFromString('--expose-gc');
    const collecting = setInterval(runInNewContext('gc'), 1);
    try {
      const { statusCode, rawPayload } = await send(username, url);
      expect([statusCode, rawPayload.length]).toEqual([200, file.length]);
      await held;
    } finally {
      clearInterval(collecting);
      setFlagsFromString('--no-expose-gc');
      server.close();
    }
  });
  test('an empty file is a failure, and leaves no trace', async () => {
    const { username, url } = await person();
    renderer.answer = async () => fileOf(Buffer.alloc(0), 9);
    expect((await send(username, url)).statusCode).toBe(503);
    expect(await rows(username)).toEqual([]);
  });

  test('30 exports a day for each person', async () => {
    const { username, url } = await person();
    await spend(username, 29);
    expect((await send(username, url)).statusCode).toBe(200);
    const refused = await send(username, url);
    expect([refused.statusCode, refused.json()]).toEqual([429, { error: 'export-quota' }]);
    // The refused one left no trace.
    expect(await rows(username)).toHaveLength(1);
    const other = await person();
    expect((await send(other.username, other.url)).statusCode).toBe(200);
  });
  test('a new day starts at midnight', async () => {
    const { username, url } = await person();
    // 10:00 in the service.
    await spend(username, 30, service.clock.now - 10 * HOUR - 1);
    expect((await send(username, url)).statusCode).toBe(200);
    await spend(username, 29, service.clock.now - 10 * HOUR);
    expect((await send(username, url)).statusCode).toBe(429);
  });
  test('an infographic deleted for good gives back no export of the day', async () => {
    const { username, url } = await person();
    await spend(username, 28);
    const call = service.as(username);
    let last = url;
    for (const status of [200, 200, 429]) {
      expect((await send(username, last)).statusCode).toBe(status);
      await call('DELETE', last);
      expect((await call('DELETE', `/api/bin/${last.split('/').at(-1)}`)).status).toBe(204);
      last = await open(call);
    }
  });
  test('one at a time for each person, so that two do not both pass for the last one of the day', async () => {
    const { username, url } = await person();
    await spend(username, 29);
    const release = Promise.withResolvers<Response>();
    renderer.answer = () => release.promise;
    const first = send(username, url);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const second = await send(username, url);
    expect([second.statusCode, second.json()]).toEqual([503, { error: 'busy' }]);
    release.resolve(fileOf(FILE));
    expect((await first).statusCode).toBe(200);
    expect((await send(username, url)).statusCode).toBe(429);
  });
  test.each<[string, number, string, () => Promise<Response>]>([
    ['is full', 503, 'busy', async () => Response.json({ message: 'secret detail' }, { status: 503 })],
    // The same page would take as long the next time.
    ['takes too long', 504, 'export-timeout', async () => new Response(null, { status: 504 })],
    ['fails', 503, 'unavailable', async () => new Response(null, { status: 500 })],
    // The same page would weigh as much the next time.
    ['gives too large a file', 413, 'too-large', async () => fileOf(FILE, 65 * MB)],
    ['made too large a file', 413, 'too-large', async () => new Response(null, { status: 413 })],
    ['does not tell the size of its file', 503, 'unavailable', async () => new Response(FILE)],
    [
      'dies before the first bytes',
      503,
      'unavailable',
      async () =>
        fileOf(new ReadableStream({ start: (body) => body.error(new TypeError('secret detail')) }), 9),
    ],
    [
      'cannot be reached',
      503,
      'unavailable',
      async () => {
        throw new TypeError('secret detail');
      },
    ],
  ])(
    'a renderer that %s gives %i %s, and the export does not count',
    async (_label, status, error, answer) => {
      const { username, url } = await person();
      renderer.answer = answer;
      const response = await send(username, url);
      expect([response.statusCode, response.json()]).toEqual([status, { error }]);
      expect(service.log()).not.toContain('secret detail');
      expect(await rows(username)).toEqual([]);
    },
  );
  test('a file that the renderer cannot read is a fault of the request', async () => {
    const { username, url } = await person();
    renderer.answer = async () => new Response(null, { status: 400 });
    const response = await send(username, url);
    expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid' }]);
    expect(await rows(username)).toEqual([]);
  });
  test.each<[string, object, object]>([
    ['names its block', { statusCode: 422, block: 'map-1' }, { block: 'map-1' }],
    ['names no block', { statusCode: 422 }, {}],
    ['says why', { block: 'map-1', kind: 'too-long' }, { block: 'map-1', kind: 'too-long' }],
    ['gives another reason', { kind: 'secret detail' }, {}],
    ['writes a sentence in place of the block', { block: 'Map 4f: secret detail' }, {}],
    ['writes something else', ['secret detail'], {}],
    ['writes too much', { block: 'map-1', more: 'a'.repeat(10_000) }, {}],
  ])('a map that will always fail has its own code: the renderer %s', async (_label, answer, block) => {
    const { username, url } = await person();
    const body = Buffer.from(JSON.stringify(answer));
    renderer.answer = async () =>
      new Response(body, { status: 422, headers: { 'content-length': String(body.length) } });
    const response = await send(username, url);
    expect([response.statusCode, response.json()]).toEqual([422, { error: 'map-refused', ...block }]);
    expect(service.log()).not.toContain('secret detail');
    expect(await rows(username)).toEqual([]);
  });
  test('a silent renderer gives 503', async () => {
    const { username, url } = await person();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    renderer.answer = silent;
    const sent = send(username, url);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    // Longer than the renderer gives itself for an A3 page.
    const [late] = timers.mock.calls.find(([, delay]) => Number(delay) > 60_000) ?? [];
    expect(late).toBeDefined();
    late?.();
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
      return fileOf(FILE);
    };
    // More than the 30 MB of the other writes.
    const running = [first, second].map(({ username, url }) =>
      send(username, url, requestOf(heavy(20 * MB))),
    );
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: 10_000 });
    expect((await send(third.username, third.url)).json()).toEqual({ error: 'busy' });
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
    const { app, start } = await connected();
    const { username, url } = await person();
    renderer.answer = silent;
    // One more than there are places.
    for (let i = 1; i <= 3; i++) {
      const leaving = start(username, url);
      await vi.waitFor(() => expect(asked).toHaveLength(i));
      leaving.destroy();
      await vi.waitFor(() => expect(asked.at(-1)?.signal.aborted).toBe(true));
    }
    await app.close();
    expect(await rows(username)).toEqual([]);
  });

  test('a client that leaves while the Portal is slow keeps its place until its export is over', async () => {
    const { app, start } = await connected();
    const blocks = [newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, 'a'.repeat(32))];
    const definition = { ...titled('Carte'), pages: [{ id: 'page-1', grid: null, blocks }] };
    const people = Array.from({ length: 2 }, () => `person-${randomUUID()}`);
    const urls = await Promise.all(people.map((one) => open(service.as(one), definition)));
    const portalSays = Promise.withResolvers<Response>();
    const item = vi.spyOn(portal, 'item').mockImplementation(async () => (await portalSays.promise).clone());
    const leaving = people.map((one, i) => start(one, urls[i] as string));
    await vi.waitFor(() => expect(item).toHaveBeenCalledTimes(2));
    const closed = leaving.map((one) => new Promise((done) => one.on('close', done)));
    for (const one of leaving) one.destroy();
    await Promise.all(closed);
    const other = await person();
    const status = async () => {
      const sent = start(other.username, other.url);
      const [response] = (await once(sent, 'response')) as [IncomingMessage];
      response.resume();
      return response.statusCode;
    };
    expect(await status()).toBe(503);
    portalSays.resolve(Response.json({ operationalLayers: [] }));
    await vi.waitFor(async () => expect(await status()).toBe(200));
    await app.close();
  });
  test('a body gives its memory back once it is sent, or as soon as the renderer refuses it', async () => {
    const { username, url } = await person();
    const alloc = vi.spyOn(Buffer, 'allocUnsafeSlow');
    const payload = requestOf(heavy(3 * MB));
    // The first one: `inject` makes its own after it.
    const bodyOf = () =>
      alloc.mock.results[alloc.mock.calls.findIndex(([size]) => size === Buffer.byteLength(payload))]?.value;
    // The renderer has it all: the page takes 60 seconds more.
    renderer.answer = async () => {
      expect(bodyOf().length).toBe(0);
      return fileOf(FILE);
    };
    expect((await send(username, url, payload)).statusCode).toBe(200);
    expect(asked[0]?.body).toBe(payload);
    // It refuses before it has read anything.
    alloc.mockClear();
    early.answer = async () => new Response(null, { status: 503 });
    expect((await send(username, url, payload)).statusCode).toBe(503);
    expect(bodyOf().length).toBe(0);
  });
  test('the pieces of a body give their memory back as they come, even those of a refused request', async () => {
    const { app, start } = await connected();
    const { username, url } = await person();
    const { transfer } = ArrayBuffer.prototype;
    let dropped = 0;
    vi.spyOn(ArrayBuffer.prototype, 'transfer').mockImplementation(function (this: ArrayBuffer, size) {
      dropped += this.byteLength;
      return transfer.call(this, size);
    });
    const taken = start(username, url, requestOf(heavy(3 * MB)));
    const [file] = (await once(taken, 'response')) as [IncomingMessage];
    file.resume();
    expect(file.statusCode).toBe(200);
    // The body too.
    expect(dropped).toBeGreaterThan(6 * MB);
    dropped = 0;
    // As a proxy does: the connection serves again.
    const headers = { connection: 'keep-alive' };
    const address = `/api/definitions/${randomUUID()}`;
    const refused = start(username, address, 'x'.repeat(3 * MB), headers);
    const [response] = (await once(refused, 'response')) as [IncomingMessage];
    expect(response.statusCode).toBe(404);
    await vi.waitFor(() => expect(dropped).toBe(3 * MB));
    refused.destroy();
    // Four at once, whose end never comes: the connection of one more is closed.
    const more = { ...headers, 'content-length': MB };
    const closes: unknown[] = [];
    const unfinished: ReturnType<typeof start>[] = [];
    for (let i = 0; i < 5; i++) {
      const waiting = start(username, address, null, more);
      const [{ headers: answer }] = (await once(waiting, 'response')) as [IncomingMessage];
      closes.push(answer.connection);
      unfinished.push(waiting);
    }
    expect(closes).toEqual([...Array(4).fill('keep-alive'), 'close']);
    for (const waiting of unfinished) waiting.destroy();
    await app.close();
  });
  test('refuses a body that is not JSON without reading it', async () => {
    const { app, start } = await connected();
    const { username, url } = await person();
    // Announced, and never sent: a service that wanted it would wait.
    const headers = { 'content-type': 'text/plain', 'content-length': 40 * MB };
    const refused = start(username, url, null, headers);
    const [response] = (await once(refused, 'response')) as [IncomingMessage];
    expect(response.statusCode).toBe(400);
    refused.destroy();
    await app.close();
  });
  test('passes the file on as it comes, and cuts it when the renderer dies midway', async () => {
    const { app, start, log } = await connected();
    const { username, url } = await person();
    const part = Buffer.alloc(100_000, 'a');
    let renders: ReadableStreamDefaultController<Buffer> | undefined;
    const body = new ReadableStream<Buffer>({
      start: (controller) => {
        renders = controller;
        controller.enqueue(part);
        controller.enqueue(part);
      },
    });
    renderer.answer = async () => fileOf(body, 3 * part.length);
    const [response] = (await once(start(username, url), 'response')) as [IncomingMessage];
    // Before the end of the file.
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-length']).toBe(String(3 * part.length));
    renders?.error(new TypeError('secret detail'));
    const { complete, size } = await received(response);
    expect(complete).toBe(false);
    expect(size).toBeLessThan(3 * part.length);
    expect(await rows(username)).toEqual([]);
    await vi.waitFor(async () => expect(await pieces(username)).toBe(0));
    expect(log()).not.toContain('secret detail');
    // The place is free.
    renderer.answer = make;
    const [next] = (await once(start(username, url), 'response')) as [IncomingMessage];
    expect(await received(next)).toEqual({ complete: true, size: FILE.length });
    await app.close();
  });
  test('an answer that nobody takes loses its connection, and is not counted', async () => {
    const { app, start, log } = await connected();
    const { username, url } = await person();
    // By pieces of 64 KB, as from a socket.
    const [piece, count] = [Buffer.alloc(65_536), 640];
    let given = 0;
    const body = new ReadableStream<Buffer>({
      pull: (controller) => (given++ < count ? controller.enqueue(piece) : controller.close()),
    });
    renderer.answer = async () => fileOf(body, count * piece.length);
    const timers = vi.spyOn(globalThis, 'setTimeout');
    // Paused: nothing reads it.
    const [response] = (await once(start(username, url), 'response')) as [IncomingMessage];
    const [late] = timers.mock.calls.find(([, delay]) => delay === 60_000) ?? [];
    expect(late).toBeDefined();
    late?.();
    const { complete, size } = await received(response);
    expect(complete).toBe(false);
    expect(size).toBeLessThan(count * piece.length);
    expect(log()).toContain('FILE_NOT_TAKEN');
    // Nor was the whole file held here.
    expect(given).toBeLessThan(count);
    expect(await rows(username)).toEqual([]);
    await vi.waitFor(async () => expect(await pieces(username)).toBe(0));
    renderer.answer = make;
    const [next] = (await once(start(username, url), 'response')) as [IncomingMessage];
    expect((await received(next)).complete).toBe(true);
    await app.close();
  });
});
