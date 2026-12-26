import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { crc32, deflateSync } from 'node:zlib';
import { assetResponseSchema, MAX_ASSET_BYTES, MAX_DRAWING_BYTES, type SvgNode } from '@mapstudio/core';
import Fastify from 'fastify';
import { sql } from 'kysely';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { assetRoutes, readDrawing, readImage } from './assets/routes.ts';
import { cleanImage, headerOf } from './assets/sniff.ts';
import { createAssets } from './assets/store.ts';
import { openDatabase } from './database.ts';
import type { ApiFailure } from './failure.ts';
import type { User } from './identity.ts';
import { createQuotas } from './quotas/store.ts';
import { createSecurity } from './security.ts';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { config, startService } from './testing/service.ts';

const unsupported = expect.objectContaining({ code: 'unsupported', status: 400 });
const invalid = expect.objectContaining({ code: 'invalid' });

const uint32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
function chunk(type: string, data: Buffer = Buffer.alloc(0)): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}
const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const ihdr = (width: number, height: number, ...kind: number[]) =>
  chunk(
    'IHDR',
    Buffer.concat([
      uint32(width),
      uint32(height),
      Buffer.from([8, 2, 0, 0, 0].with(0, kind[0] ?? 8).with(1, kind[1] ?? 2)),
    ]),
  );
const idat = (width: number, height: number, seed = 0) =>
  chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height, seed)));
/** A true picture. `extra`: before its pixels. */
const png = (width = 3, height = 2, seed = 0, ...extra: Buffer[]) =>
  Buffer.concat([SIGNATURE, ihdr(width, height), ...extra, idat(width, height, seed), chunk('IEND')]);

function segment(marker: number, data: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const frame = (width: number, height: number, marker = 0xc0, components = 3) => {
  const data = Buffer.alloc(6 + 3 * components);
  data[0] = 8;
  data.writeUInt16BE(height, 1);
  data.writeUInt16BE(width, 3);
  data[5] = components;
  return segment(marker, data);
};
// With an escaped 0xFF, a restart and filling bytes, as a true scan may hold.
const SCAN = Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4, 0xff]);
const TABLES = segment(0xdb, Buffer.alloc(65));
const scan = segment(0xda, Buffer.from([3, 1, 0, 2, 0, 3, 0, 0, 63, 0]));
// One code of one bit.
const CODES = segment(0xc4, Buffer.from([0, 1, ...Array(15).fill(0), 7]));
/** The structure of a JPEG: the service decodes nothing. */
const jpeg = (width = 3, height = 2, ...extra: Buffer[]) =>
  Buffer.concat([SOI, ...extra, TABLES, frame(width, height), scan, SCAN, EOI]);
const GPS = segment(0xe1, Buffer.from('Exif\0\0 GPSLatitude 1.234'));
const SCRIPT = Buffer.from('<script>alert(1)</script>');

describe('the bytes tell what a file is', () => {
  test('type and size', () => {
    expect(headerOf(png(30, 20))).toEqual({ type: 'image/png', width: 30, height: 20 });
    expect(headerOf(jpeg(30, 20, GPS))).toEqual({ type: 'image/jpeg', width: 30, height: 20 });
  });
  test('a start too short to tell is not a refusal', () => {
    for (const file of [png(), jpeg(3, 2, GPS)]) {
      const answers = Array.from({ length: file.length + 1 }, (_, i) => headerOf(file.subarray(0, i)));
      const known = answers.findIndex((answer) => answer !== null);
      expect(known).toBeGreaterThan(16);
      expect(answers.slice(known).every((answer) => answer?.width === 3)).toBe(true);
    }
  });
  test.each([
    ['HTML', Buffer.from('<!DOCTYPE html><script>alert(1)</script>')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;')],
    ['PDF', Buffer.from('%PDF-1.7\n')],
    ['WebP', Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ')],
    ['nothing', Buffer.alloc(0)],
    ['HTML before a PNG', Buffer.concat([SCRIPT, png()])],
    ['a PNG that does not start with its header', Buffer.concat([SIGNATURE, idat(1, 1), ihdr(1, 1)])],
    ['a PNG without a width', png(0, 2)],
    ['a JPEG without a height', jpeg(3, 0)],
    ['a JPEG without a frame', Buffer.concat([SOI, scan, SCAN, EOI])],
    ['a lossless JPEG', Buffer.concat([SOI, frame(3, 2, 0xc3), scan, SCAN, EOI])],
    ['a JPEG for print, in four inks', Buffer.concat([SOI, frame(3, 2, 0xc0, 4), scan, SCAN, EOI])],
    ['a PNG of 3 bits', Buffer.concat([SIGNATURE, ihdr(3, 2, 3, 0), idat(3, 2), chunk('IEND')])],
    [
      'a PNG of 4 bits for each colour',
      Buffer.concat([SIGNATURE, ihdr(3, 2, 4, 2), idat(3, 2), chunk('IEND')]),
    ],
    ['a PNG of an unknown kind', Buffer.concat([SIGNATURE, ihdr(3, 2, 8, 5), idat(3, 2), chunk('IEND')])],
  ])('refuses %s', (_, file) => {
    expect(() => cleanImage(file)).toThrow(unsupported);
  });
  test('40 megapixels, and no more', () => {
    expect(headerOf(Buffer.concat([SIGNATURE, ihdr(8_000, 5_000)]))).toMatchObject({ width: 8_000 });
    for (const file of [
      Buffer.concat([SIGNATURE, ihdr(8_000, 5_001)]),
      Buffer.concat([SIGNATURE, ihdr(60_000, 60_000)]),
      Buffer.concat([SIGNATURE, ihdr(0xffffffff, 0xffffffff)]),
      jpeg(60_000, 60_000),
    ])
      expect(() => headerOf(file)).toThrow(invalid);
  });
});

describe('what is kept of a file', () => {
  test('a plain picture is kept as it is', () => {
    for (const file of [png(), jpeg()]) expect(cleanImage(Buffer.from(file)).bytes).toEqual(file);
  });
  test('neither position, nor profile, nor comment', () => {
    const text = chunk('tEXt', Buffer.concat([Buffer.from('Comment\0'), SCRIPT]));
    const exif = chunk('eXIf', Buffer.from('GPSLatitude 1.234'));
    const clear = chunk('tRNS', Buffer.alloc(6));
    expect(cleanImage(png(3, 2, 0, text, exif, clear)).bytes).toEqual(png(3, 2, 0, clear));
    const profile = segment(0xe2, Buffer.from('ICC_PROFILE\0'));
    const comment = segment(0xfe, SCRIPT);
    // Says how the colours are written: without it, they would change.
    const adobe = segment(0xee, Buffer.from('Adobe\0d\0\0\0\0\0'));
    expect(adobe).toHaveLength(16);
    expect(cleanImage(jpeg(3, 2, GPS, profile, adobe, comment)).bytes).toEqual(jpeg(3, 2, adobe));
    expect(cleanImage(jpeg(3, 2, segment(0xee, SCRIPT))).bytes).toEqual(jpeg());
  });
  test('a progressive JPEG keeps all its scans', () => {
    const file = Buffer.concat([SOI, frame(3, 2, 0xc2), CODES, scan, SCAN, TABLES, scan, SCAN, EOI]);
    expect(cleanImage(Buffer.from(file)).bytes).toEqual(file);
  });
  test('filling bytes before a marker', () => {
    const filling = Buffer.alloc(3, 0xff);
    const file = Buffer.concat([SOI, filling, GPS, filling, TABLES, filling, frame(3, 2), scan, SCAN, EOI]);
    expect(cleanImage(file).bytes).toEqual(jpeg());
  });
  test('the tables that a picture may have', () => {
    const wide = segment(0xdb, Buffer.concat([Buffer.from([0x13]), Buffer.alloc(128), Buffer.alloc(65)]));
    const restarts = segment(0xdd, Buffer.from([0, 8]));
    const twoCodes = segment(0xc4, Buffer.concat([CODES.subarray(4), Buffer.from([0x11]), Buffer.alloc(16)]));
    const file = jpeg(3, 2, wide, restarts, twoCodes);
    expect(cleanImage(Buffer.from(file)).bytes).toEqual(file);
    const colours = png(3, 2, 0, chunk('PLTE', Buffer.alloc(768)), chunk('tRNS', Buffer.alloc(256)));
    expect(cleanImage(Buffer.from(colours)).bytes).toEqual(colours);
  });
  // Another file, whole, in a part that is kept: a ZIP is read from its end.
  test.each([
    ['the end of a PNG', Buffer.concat([png().subarray(0, -12), chunk('IEND', SCRIPT)])],
    ['a palette too long', png(3, 2, 0, chunk('PLTE', Buffer.alloc(771)))],
    ['a palette cut in a colour', png(3, 2, 0, chunk('PLTE', SCRIPT.subarray(0, 25)))],
    ['a second palette', png(3, 2, 0, chunk('PLTE', Buffer.alloc(3)), chunk('PLTE', Buffer.alloc(3)))],
    ['a transparency too long', png(3, 2, 0, chunk('tRNS', Buffer.alloc(257)))],
    ['a second transparency', png(3, 2, 0, chunk('tRNS', SCRIPT), chunk('tRNS', SCRIPT))],
    ['a table of quantities', jpeg(3, 2, segment(0xdb, Buffer.concat([TABLES.subarray(4), SCRIPT])))],
    ['a table of quantities without a number', jpeg(3, 2, segment(0xdb, SCRIPT))],
    ['a table of an unknown kind', jpeg(3, 2, segment(0xdb, Buffer.alloc(65, 0x41)))],
    [
      'a scan of 26 colours',
      Buffer.concat([SOI, frame(3, 2), segment(0xda, Buffer.alloc(56, 26)), SCAN, EOI]),
    ],
    ['an empty table', jpeg(3, 2, segment(0xdb, Buffer.alloc(0)))],
    ['a table of codes', jpeg(3, 2, segment(0xc4, Buffer.concat([CODES.subarray(4), SCRIPT])))],
    [
      'a table of more than 256 codes',
      jpeg(3, 2, segment(0xc4, Buffer.from([0, 255, 2, ...Array(271).fill(0)]))),
    ],
    ['the interval of restarts', jpeg(3, 2, segment(0xdd, SCRIPT))],
    [
      'the end of a frame',
      Buffer.concat([SOI, segment(0xc0, Buffer.concat([frame(3, 2).subarray(4), SCRIPT])), scan, SCAN, EOI]),
    ],
    [
      'the start of a scan',
      Buffer.concat([SOI, frame(3, 2), segment(0xda, Buffer.concat([scan.subarray(4), SCRIPT])), SCAN, EOI]),
    ],
    ['too many scans', Buffer.concat([SOI, frame(3, 2, 0xc2), ...Array(101).fill(scan), EOI])],
  ])('no room for a text or a file in %s', (_, file) => {
    expect(() => cleanImage(file)).toThrow(unsupported);
  });
  test.each([
    ['a script after a PNG', Buffer.concat([png(), SCRIPT])],
    ['a script after a JPEG', Buffer.concat([jpeg(), SCRIPT])],
    ['a PNG cut midway', png().subarray(0, -14)],
    ['a PNG without its end', png().subarray(0, -12)],
    ['a JPEG cut midway', jpeg().subarray(0, -2)],
    ['a JPEG cut in a table', jpeg().subarray(0, 40)],
    ['a PNG without pixels', Buffer.concat([SIGNATURE, ihdr(1, 1), chunk('IEND')])],
    ['two headers in a PNG', png(3, 2, 0, ihdr(9_000, 9_000))],
    ['two frames in a JPEG', jpeg(3, 2, frame(3, 2))],
    ['an unknown part that a PNG needs', png(3, 2, 0, chunk('ABCD'))],
    ['a part longer than the file', Buffer.concat([SIGNATURE, ihdr(1, 1), uint32(0xffffffff), SCRIPT])],
    ['an unknown marker in a JPEG', jpeg(3, 2).fill(0x01, 3, 4)],
    ['a crowd of parts', png(3, 2, 0, ...Array.from({ length: 10_001 }, () => chunk('tEXt')))],
  ])('refuses %s', (_, file) => {
    expect(() => cleanImage(file)).toThrow(unsupported);
  });
});

describe('reading a body', () => {
  const partsOf = (file: Buffer, size: number) =>
    Array.from({ length: Math.ceil(file.length / size) }, (_, i) => file.subarray(i * size, (i + 1) * size));
  const read = (parts: Buffer[], length = Buffer.concat(parts).length) =>
    readImage(Readable.from(parts), String(length));

  test('an image in small pieces', async () => {
    expect(await read(partsOf(jpeg(3, 2, GPS), 1))).toEqual({
      ...{ type: 'image/jpeg', width: 3, height: 2, bytes: jpeg() },
    });
  });
  test('the size is known, and refused before the first byte', async () => {
    let asked = false;
    async function* body() {
      asked = true;
      yield png();
    }
    await expect(readImage(body(), String(MAX_ASSET_BYTES + 1))).rejects.toMatchObject({ code: 'too-large' });
    await expect(readDrawing(body(), String(MAX_DRAWING_BYTES + 1))).rejects.toMatchObject({
      code: 'too-large',
    });
    await expect(readImage(body(), undefined)).rejects.toThrow(invalid);
    expect(asked).toBe(false);
  });
  test('8 MB, but not a header lost beyond the first 256 KB', async () => {
    const padding = (count: number) =>
      Array.from({ length: count }, () => segment(0xe1, Buffer.alloc(60_000)));
    expect((await read(partsOf(jpeg(3, 2, ...padding(3)), 65_536))).bytes).toEqual(jpeg());
    await expect(read(partsOf(jpeg(3, 2, ...padding(5)), 65_536))).rejects.toThrow(unsupported);
    const noise = chunk('IDAT', Buffer.alloc(MAX_ASSET_BYTES - png().length - 12));
    const full = png(3, 2, 0, noise);
    expect(full).toHaveLength(MAX_ASSET_BYTES);
    expect((await read(partsOf(full, 65_536))).bytes).toHaveLength(MAX_ASSET_BYTES);
  });
  test('the person gets the refusal, not a cut connection', async () => {
    const server = createServer(async (incoming, response) => {
      const failure = await readImage(incoming, incoming.headers['content-length']).catch((error) => error);
      response.writeHead((failure as ApiFailure).status ?? 200, { Connection: 'close' }).end();
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const body = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(MAX_ASSET_BYTES - 6)]);
    const { status } = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body });
    expect(status).toBe(400);
    server.close();
  });

  const DRAWING: SvgNode = {
    tag: 'svg',
    attributes: { viewBox: '0 0 24.5 12' },
    children: [
      { tag: 'path', attributes: { d: 'M0 0h1', fill: '#123456', 'fill-rule': 'evenodd' }, children: [] },
    ],
  };
  const draw = (drawing: unknown) => {
    const text = typeof drawing === 'string' ? drawing : JSON.stringify(drawing);
    return readDrawing(Readable.from([Buffer.from(text)]), String(Buffer.byteLength(text)));
  };
  test('a drawing goes through the cleaner, which leaves its own work as it is', async () => {
    const { bytes, ...rest } = await draw(DRAWING);
    expect(rest).toEqual({ type: 'application/json', width: 24.5, height: 12 });
    expect(JSON.parse(bytes.toString())).toEqual(DRAWING);
    expect((await draw(bytes.toString())).bytes).toEqual(bytes);
  });
  test.each([
    ['an unknown element', { ...DRAWING, children: [{ tag: 'script', attributes: {}, children: [] }] }],
    ['an unknown attribute', { ...DRAWING, attributes: { onload: 'alert(1)' } }],
    ['an address', { ...DRAWING, attributes: { fill: 'url(https://data.example/a)' } }],
    ['another root', { tag: 'g', attributes: {}, children: [] }],
    ['a file as it came', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['a prototype', '{"tag":"svg","attributes":{"__proto__":{"onload":"x"}},"children":[]}'],
    ['a list', []],
  ])('refuses %s in a drawing', async (_, drawing) => {
    await expect(draw(drawing)).rejects.toThrow(invalid);
  });
  test.each(['0 0 1e300 1', '0 0 1 1e-300', '1e9 0 1 1', '0 -1e9 1 1'])(
    'refuses the box %s',
    async (viewBox) => {
      await expect(draw({ ...DRAWING, attributes: { viewBox } })).rejects.toThrow(invalid);
    },
  );
  test('refuses a text, which the page would draw in a font of its own', async () => {
    const text = { tag: 'text', attributes: {}, children: ['A'] };
    await expect(draw({ ...DRAWING, children: [text] })).rejects.toThrow(unsupported);
  });
});

describe('places are limited', () => {
  const MB = 1024 * 1024;
  // More than a connection holds by itself.
  const SIZE = 64 * MB;
  /** The routes over a store in memory, on a true connection. */
  async function connected() {
    const lines: string[] = [];
    const app = Fastify({ logger: { stream: { write: (line: string) => lines.push(line) } } });
    app.setErrorHandler(createSecurity(config).answerError);
    app.decorateRequest('user');
    app.addHook('onRequest', async (request) => {
      request.user = { username: String(request.headers['x-user']), rights: [] } as unknown as User;
    });
    const added = { id: randomUUID(), width: 3, height: 2 };
    app.register(
      assetRoutes({
        add: async () => added,
        find: async () => ({ type: 'image/png', size: SIZE }),
        findIn: async () => ({ type: 'image/png', size: SIZE }),
        findInModel: async () => ({ type: 'image/png', size: SIZE }),
        async *pieces() {
          for (let at = 0; at < SIZE; at += MB) yield Buffer.alloc(MB);
        },
      }),
    );
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const start = (user: string, path: string, length?: number) => {
      const headers = {
        'x-user': user,
        ...(length ? { 'content-length': length, 'content-type': 'image/png' } : {}),
      };
      const method = length ? 'POST' : 'GET';
      const sent = request({ port, host: '127.0.0.1', path, method, headers, agent: false });
      const answer = new Promise<IncomingMessage>((done) => sent.on('response', done));
      sent.on('error', () => {});
      if (!length) sent.end();
      return { sent, answer };
    };
    /** Paused: nothing takes it, but its first bytes. */
    const read = async (user: string) =>
      (await start(user, `/assets/${randomUUID()}`).answer) as IncomingMessage;
    /** The first bytes, and no more. */
    const upload = (user: string) => {
      const { sent, answer } = start(user, '/assets', png().length);
      sent.write(png().subarray(0, 20));
      return { answer, finish: () => sent.end(png().subarray(20)), leave: () => sent.destroy() };
    };
    const connections = () => new Promise((done) => app.server.getConnections((_, count) => done(count)));
    return { app, read, upload, connections, log: () => lines.join('') };
  }

  test('no copy stays on the disk of the browser, where the next person would find it', async () => {
    const { app, read } = await connected();
    // Without a word of the route, `security.ts` says `no-store`: with PostgreSQL, below.
    const response = await read('amber');
    expect(response.headers['cache-control']).toBeUndefined();
    response.destroy();
    await app.close();
  });
  test('a page of 20 images opens, but one person does not hold the memory of the service', async () => {
    const { app, read, connections } = await connected();
    const page = await Promise.all(Array.from({ length: 30 }, () => read('amber')));
    const statuses = page.map(({ statusCode }) => statusCode);
    expect(statuses.filter((status) => status === 200)).toHaveLength(24);
    expect(statuses.filter((status) => status === 429)).toHaveLength(6);
    const other = await read('jade');
    expect(other.statusCode).toBe(200);
    // Left in the middle, each gives its place back.
    for (const response of [...page, other]) response.destroy();
    await vi.waitFor(async () => expect(await connections()).toBe(0));
    const next = await read('amber');
    expect(next.statusCode).toBe(200);
    let size = 0;
    for await (const part of next) size += part.length;
    expect(size).toBe(SIZE);
    await app.close();
  });
  test('an image that nobody takes loses its connection', async () => {
    const { app, read, connections, log } = await connected();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const response = await read('amber');
    const [late] = timers.mock.calls.find(([, delay]) => delay === 60_000) ?? [];
    timers.mockRestore();
    response.on('error', () => {});
    expect(late).toBeDefined();
    late?.();
    await vi.waitFor(async () => expect(await connections()).toBe(0));
    expect(log()).toContain('FILE_NOT_TAKEN');
    await app.close();
  });
  test('one image sent at a time by a person, three by everyone', async () => {
    const { app, upload, connections } = await connected();
    const first = upload('amber');
    await vi.waitFor(async () => expect(await connections()).toBe(1));
    expect((await upload('amber').answer).statusCode).toBe(429);
    const others = ['jade', 'lena'].map(upload);
    await vi.waitFor(async () => expect((await upload('rita').answer).statusCode).toBe(503));
    others[0]?.leave();
    await vi.waitFor(async () => {
      const { answer, finish } = upload('rita');
      finish();
      expect((await answer).statusCode).toBe(201);
    });
    first.finish();
    expect((await first.answer).statusCode).toBe(201);
    others[1]?.leave();
    await app.close();
  });
  test('images on their way take nothing from the 30 MB of the saves', async () => {
    // Nothing listens there.
    const { database } = openDatabase('postgres://127.0.0.1:1/x');
    const own = startService(database);
    await own.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = own.app.server.address() as AddressInfo;
    const start = (name: string, path: string, length: number) => {
      const headers = {
        'x-esri-authorization': `Bearer token-${name}`,
        'content-type': path === 'assets' ? 'image/png' : 'application/json',
        'content-length': length,
      };
      const sent = request({ port, host: '127.0.0.1', path: `/api/${path}`, method: 'POST', headers });
      const status = new Promise((done) => sent.on('response', (r) => done(r.resume().statusCode)));
      sent.on('error', () => {}).write('{');
      return { sent, status };
    };
    const images = ['amber', 'jade', 'lena'].map((name) => start(name, 'assets', MAX_ASSET_BYTES));
    const saves = Array.from({ length: 14 }, (_, i) => start(`p${i}`, 'definitions', 2 * MB));
    await vi.waitFor(() => expect(own.portal.calls).toHaveLength(17));
    const last = start('rita', 'definitions', 10);
    last.sent.end('123456789');
    expect(await last.status).toBe(400);
    for (const { sent } of [...images, ...saves]) sent.destroy();
    await own.app.close();
    await database.destroy();
  });
});

describeWithDatabase('the images of a person', () => {
  const { database } = useDatabase().open();
  const service = startService(database);
  afterAll(() => service.app.close());
  const send = async (username: string, file: Buffer | string, type = 'image/png') => {
    const response = await service.app.inject({
      method: 'POST',
      url: '/api/assets',
      headers: { 'x-esri-authorization': `Bearer token-${username}`, 'content-type': type },
      payload: file,
    });
    return { status: response.statusCode, body: response.json() };
  };
  const get = (username: string, id: string) =>
    service.app.inject({
      url: `/api/assets/${id}`,
      headers: { 'x-esri-authorization': `Bearer token-${username}` },
    });
  const count = async (owner: string) =>
    (
      await sql<{ count: number }>`select count(*)::int as count from assets where owner = ${owner}`.execute(
        database,
      )
    ).rows[0]?.count;

  test('an image comes back without what it told, and can run nothing', async () => {
    // Under a false name: only the bytes count.
    const { status, body } = await send('amber', jpeg(30, 20, GPS), 'image/png');
    expect([status, assetResponseSchema.parse(body)]).toEqual([201, body]);
    expect(body).toMatchObject({ width: 30, height: 20 });
    const response = await get('amber', body.id);
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(jpeg(30, 20));
    expect(response.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'content-length': String(jpeg(30, 20).length),
      'content-disposition': 'attachment',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    expect(service.log()).not.toContain('GPSLatitude');
  });
  test('an image larger than one piece comes back whole', async () => {
    const noise = Buffer.alloc(1_300_000, 'a picture, in many pieces');
    const file = png(3, 2, 0, chunk('IDAT', noise));
    const { body } = await send('amber', file);
    expect((await get('amber', body.id)).rawPayload.equals(file)).toBe(true);
  });
  test('a drawing comes back as data, never as a file SVG', async () => {
    const drawing = { tag: 'svg', attributes: { viewBox: '0 0 2.5 1' }, children: [] };
    const { status, body } = await send('amber', JSON.stringify(drawing), 'application/json; charset=utf-8');
    expect([status, body.width, body.height]).toEqual([201, 2.5, 1]);
    const response = await get('amber', body.id);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.json()).toEqual(drawing);
  });
  test('what is refused is not written', async () => {
    const bad = JSON.stringify({ tag: 'script', attributes: {}, children: [] });
    for (const [file, type, status, error] of [
      [SCRIPT, 'image/png', 400, 'unsupported'],
      [SCRIPT, 'text/html', 400, 'unsupported'],
      ['<svg/>', 'image/svg+xml', 400, 'unsupported'],
      [Buffer.concat([png(), SCRIPT]), 'image/png', 400, 'unsupported'],
      ['', 'image/png', 400, 'invalid'],
      [jpeg(60_000, 60_000), 'image/jpeg', 400, 'invalid'],
      [bad, 'application/json', 400, 'invalid'],
      [Buffer.alloc(MAX_ASSET_BYTES + 1), 'image/png', 413, 'too-large'],
      [' '.repeat(MAX_DRAWING_BYTES + 1), 'application/json', 413, 'too-large'],
    ] as const)
      expect(await send('rita', file, type)).toEqual({ status, body: { error } });
    expect(await count('rita')).toBe(0);
  });
  test('the same image twice is the same one, for each person', async () => {
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await send('lena', png(5, 5))).body.id);
    expect(new Set(ids).size).toBe(1);
    expect(await count('lena')).toBe(1);
    expect((await send('dana', png(5, 5))).body.id).not.toBe(ids[0]);
  });
  test('the image of another person does not exist', async () => {
    const { body } = await send('lena', png(6, 6));
    for (const [username, id] of [
      ['dana', body.id],
      ['lena', randomUUID()],
      ['lena', 'x'],
    ] as const) {
      const response = await get(username, id);
      expect([response.statusCode, response.json()]).toEqual([404, { error: 'not-found' }]);
    }
    expect((await service.app.inject({ url: `/api/assets/${body.id}` })).statusCode).toBe(401);
  });
  const fill = (owner: string, images: number, size: number) =>
    sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
      select gen_random_uuid(), ${owner}, 'image/png', 1, 1, convert_to(repeat('x', ${size}::int), 'utf8'), i::text, now()
      from generate_series(1, ${images}::int) i`.execute(database);
  const full = (error: string) => ({ status: 409, body: { error } });
  test('200 images, even sent together', async () => {
    await fill('bruno', 197, 1);
    const { body } = await send('bruno', png(4, 4));
    // By the store itself: the route takes one at a time, but forgets a person who leaves.
    const assets = createAssets({
      database,
      now: () => new Date(),
      newId: () => randomUUID(),
      quotas: createQuotas(database),
    });
    const answers = await Promise.allSettled(
      [1, 2, 3, 4].map((seed) =>
        assets.add({ username: 'bruno' } as User, {
          type: 'image/png',
          width: 4,
          height: 4,
          bytes: png(4, 4, seed),
        }),
      ),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'fulfilled',
      'rejected',
      'rejected',
    ]);
    expect(await count('bruno')).toBe(200);
    expect(await send('bruno', png(7, 7))).toEqual(full('asset-count'));
    // One that is there already takes no place.
    expect(await send('bruno', png(4, 4))).toEqual({ status: 201, body });
    expect((await send('chloe', png(7, 7))).status).toBe(201);
  });
  test('200 MB', async () => {
    const MB = 1024 * 1024;
    for (let i = 0; i < 4; i++)
      await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
        values (gen_random_uuid(), 'emile', 'image/png', 1, 1,
          convert_to(repeat('x', ${50 * MB - 25}::int), 'utf8'), ${`big ${i}`}, now())`.execute(database);
    // 100 bytes are left.
    expect(png().length).toBeLessThan(100);
    expect((await send('emile', png())).status).toBe(201);
    expect(await send('emile', png(9, 9))).toEqual(full('asset-quota'));
  });
});
