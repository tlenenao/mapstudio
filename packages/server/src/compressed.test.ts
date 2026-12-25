import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, expect, test } from 'vitest';
import { openDatabase } from './database.ts';
import { config, startService } from './testing/service.ts';

const script = Buffer.from('const answer = 42;\n'.repeat(100));
const page = Buffer.from(`<!doctype html><title>MapStudio</title>${'<p>text</p>'.repeat(100)}`);
const files = {
  'index.html': page,
  'index.html.br': brotliCompressSync(page),
  'index.html.gz': gzipSync(page),
  'assets/main.js': script,
  'assets/main.js.br': brotliCompressSync(script),
  'assets/main.js.gz': gzipSync(script),
  'assets/tiny.js': Buffer.from('a'),
};
const appDir = mkdtempSync(join(tmpdir(), 'compressed-'));
mkdirSync(join(appDir, 'assets'));
for (const [file, bytes] of Object.entries(files)) writeFileSync(join(appDir, file), bytes);

// Nothing listens there: these tests need no database.
const { database } = openDatabase('postgres://someone@127.0.0.1:1/x');
const { app } = startService(database, { config: { ...config, appDir } });
afterAll(async () => {
  await app.close();
  await database.destroy();
  rmSync(appDir, { recursive: true });
});
const get = (url: string, headers: Record<string, string> = {}, method: 'GET' | 'HEAD' = 'GET') =>
  app.inject({ method, url, headers });
const CHROMIUM = 'gzip, deflate, br, zstd';

test.each([
  [CHROMIUM, 'br', 'assets/main.js.br'],
  ['gzip, deflate', 'gzip', 'assets/main.js.gz'],
  ['br;q=0, gzip', 'gzip', 'assets/main.js.gz'],
  ['identity', undefined, 'assets/main.js'],
  ['br;q=0, gzip;q=0', undefined, 'assets/main.js'],
  ['*;q=0', undefined, 'assets/main.js'],
  ['', undefined, 'assets/main.js'],
  [undefined, undefined, 'assets/main.js'],
] as const)('to a client that accepts %j, sends the script as %s', async (accepted, encoding, file) => {
  const r = await get('/assets/main.js', accepted === undefined ? {} : { 'accept-encoding': accepted });
  expect(r.statusCode).toBe(200);
  expect(r.rawPayload).toEqual(files[file]);
  expect(r.headers['content-encoding']).toBe(encoding);
  expect(r.headers).toMatchObject({
    'content-type': expect.stringMatching(/^(text|application)\/javascript; charset=utf-8$/),
    'content-length': String(files[file].length),
    'cache-control': 'public, max-age=0',
    vary: 'accept-encoding',
  });
});
test('a file without a compressed one is sent as it is', async () => {
  const r = await get('/assets/tiny.js', { 'accept-encoding': CHROMIUM });
  expect([r.statusCode, r.body, r.headers['content-encoding']]).toEqual([200, 'a', undefined]);
  expect(r.headers.vary).toBe('accept-encoding');
});
test('each form of a file has its own ETag, good for a 304', async () => {
  const tags = [];
  for (const accepted of [CHROMIUM, 'gzip', 'identity']) {
    const headers = { 'accept-encoding': accepted };
    const etag = String((await get('/assets/main.js', headers)).headers.etag);
    const again = await get('/assets/main.js', { ...headers, 'if-none-match': etag });
    expect([again.statusCode, again.body, again.headers.vary]).toEqual([304, '', 'accept-encoding']);
    tags.push(etag);
  }
  expect(new Set(tags).size).toBe(3);
});
test('HEAD and ranges are about the form that is sent', async () => {
  for (const [accepted, file] of [
    [CHROMIUM, 'assets/main.js.br'],
    ['identity', 'assets/main.js'],
  ] as const) {
    const headers = { 'accept-encoding': accepted };
    const whole = await get('/assets/main.js', headers);
    const head = await get('/assets/main.js', headers, 'HEAD');
    const { date: _, ...expected } = whole.headers;
    expect([head.statusCode, head.body]).toEqual([200, '']);
    expect(head.headers).toMatchObject(expected);
    const part = await get('/assets/main.js', { ...headers, range: 'bytes=2-9' });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload).toEqual(files[file].subarray(2, 10));
    expect(part.headers['content-range']).toBe(`bytes 2-9/${files[file].length}`);
    expect(part.headers['content-encoding']).toBe(whole.headers['content-encoding']);
  }
});
// From its own route, and from the handler of the addresses of the application.
test.each(['/', '/index.html', '/e/some-id', '/sdk-notes'])(
  'the page at %s only changes in form',
  async (url) => {
    const plain = await get(url);
    expect(plain.rawPayload).toEqual(page);
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=0',
      'content-security-policy': expect.stringContaining("default-src 'none'"),
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    const brotli = await get(url, { 'accept-encoding': CHROMIUM });
    expect(brotli.rawPayload).toEqual(files['index.html.br']);
    expect(brotli.headers['content-encoding']).toBe('br');
    const form = ['content-encoding', 'content-length', 'etag', 'last-modified', 'date'];
    const rest = (headers: object) => Object.entries(headers).filter(([name]) => !form.includes(name));
    expect(rest(brotli.headers)).toEqual(rest(plain.headers));
  },
);
test.each([
  ...['/assets/main.js.br', '/assets/main.js.gz', '/index.html.br', '/assets/none.js.br', '/x%2Ebr'],
  // The maps must be told that a file of theirs is missing.
  ...['/sdk/none.js', '/glyphs/none/0-255.pbf', '/SDK/none.js', '/%73dk/none.js', '/sdk'],
])('nothing is at %s', async (url) => {
  for (const accepted of [CHROMIUM, 'identity']) {
    const r = await get(url, { 'accept-encoding': accepted });
    expect([r.statusCode, r.body, r.headers['content-encoding']]).toEqual([
      404,
      '{"error":"not-found"}',
      undefined,
    ]);
  }
});
test.each(['/%E0%A4%A', '/sdk/%', '/%ff'])(
  'a malformed address, %s, is the fault of the client',
  async (url) => {
    expect((await get(url)).statusCode).toBe(400);
  },
);
test('the answers of the API are not compressed', async () => {
  const r = await get('/api/config', { 'accept-encoding': CHROMIUM });
  expect([r.statusCode, r.headers['content-encoding'], r.headers.vary]).toEqual([200, undefined, undefined]);
});
