import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { type ComposeRequest, DEFAULT_THEME, MAX_FILE_BYTES, newDefinition } from '@mapstudio/core';
import { PDFDocument } from 'pdf-lib';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildRender } from './app.ts';
import type { Browsers, Making } from './browsers.ts';
import { composePage } from './compose.ts';
import { exportFile, exportPrinterFile } from './export.ts';
import { failure } from './failure.ts';
import { MAX_JOINED_BYTES, MAX_PARTS } from './join.ts';
import { documentOf } from './testing/documents.ts';

vi.mock('./compose.ts', () => ({ composePage: vi.fn() }));
vi.mock('./export.ts', () => ({ exportFile: vi.fn(), exportPrinterFile: vi.fn() }));
beforeEach(() => void vi.mocked(exportFile).mockReset().mockResolvedValue(Buffer.from('file')));
afterEach(() => {
  vi.useRealTimers();
});

const appDir = mkdtempSync(join(tmpdir(), 'mapstudio-app-'));
mkdirSync(join(appDir, 'assets'));
writeFileSync(join(appDir, 'index.html'), '<script src="/assets/main.js"></script>');
writeFileSync(join(appDir, 'assets/main.js'), 'window.x = 1;');
afterAll(() => rmSync(appDir, { recursive: true }));

const browsersOf = (probe: Browsers['probe'] = async () => true): Browsers => ({
  probe,
  make: async () => Promise.reject(new Error('unused')),
  close: async () => {},
});
const appOf = (probe?: Browsers['probe'], logger?: object | false, profile?: string) =>
  buildRender(browsersOf(probe), appDir, logger, profile);

test('is healthy when the probe succeeds', async () => {
  const r = await appOf().inject('/health');
  expect(r.statusCode).toBe(200);
});
test.each([
  ['answers false', async () => false],
  [
    'fails',
    async () => {
      throw new Error('crash');
    },
  ],
])('is unhealthy when the probe %s', async (_label, probe) => {
  const r = await appOf(probe).inject('/health');
  expect(r.statusCode).toBe(503);
  expect(r.body).not.toContain('crash');
});
test('concurrent checks share one probe', async () => {
  let probes = 0;
  const app = appOf(async () => {
    probes += 1;
    await new Promise((resolve) => setImmediate(resolve));
    return true;
  });
  await app.ready();
  const responses = await Promise.all([app.inject('/health'), app.inject('/health')]);
  expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
  expect(probes).toBe(1);
});
test('answers even when the probe hangs', async () => {
  const app = appOf(() => new Promise(() => {}));
  await app.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const response = app.inject('/health');
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(2000);
  expect((await response).statusCode).toBe(503);
});
test('a good answer serves for three seconds, a bad one never', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const probe = vi.fn(async () => true);
  const app = appOf(probe);
  const ask = async () => (await app.inject('/health')).statusCode;
  expect([await ask(), await ask()]).toEqual([200, 200]);
  vi.advanceTimersByTime(2999);
  expect(await ask()).toBe(200);
  expect(probe).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2);
  probe.mockResolvedValue(false);
  expect([await ask(), await ask()]).toEqual([503, 503]);
  expect(probe).toHaveBeenCalledTimes(3);
});

test('serves the page to print and its files, under the policy of the application', async () => {
  const app = appOf();
  const page = await app.inject('/render');
  expect([page.statusCode, page.body]).toEqual([200, '<script src="/assets/main.js"></script>']);
  expect(page.headers).toMatchObject({
    'content-type': expect.stringContaining('text/html'),
    'content-security-policy': expect.stringContaining("connect-src 'self';"),
  });
  const script = await app.inject('/assets/main.js');
  expect([script.statusCode, script.headers['x-content-type-options']]).toEqual([200, 'nosniff']);
  expect((await app.inject('/assets/other.js')).statusCode).toBe(404);
});

const send = (app: ReturnType<typeof appOf>, payload: string | object, url = '/render') =>
  app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload });
const logged = () => {
  const lines: string[] = [];
  return { logger: { stream: { write: (line: string) => lines.push(line) } }, log: () => lines.join('') };
};

test.each(['pdf', 'png', 'pdf-accessible'] as const)('gives the %s of a document', async (output) => {
  const document = documentOf();
  const response = await send(appOf(), { output, document });
  expect([response.statusCode, response.body]).toEqual([200, 'file']);
  expect(exportFile).toHaveBeenCalledWith(expect.anything(), document, output, expect.any(AbortSignal));
});
test('writes an SVG without a browser', async () => {
  const response = await send(appOf(), { output: 'svg', document: documentOf() });
  expect([response.statusCode, response.body.slice(0, 4)]).toEqual([200, '<svg']);
  expect(exportFile).not.toHaveBeenCalled();
});
test('gives the PDF for a printer, with the profile of the deployment, and says what changed', async () => {
  const document = documentOf();
  const pdf = Buffer.from('file');
  vi.mocked(exportPrinterFile).mockResolvedValue({
    pdf,
    warnings: ['gradient-rasterized', 'transparency-shift'],
  });
  const response = await send(appOf(undefined, false, '/printer.icc'), { output: 'pdf-printer', document });
  expect([response.statusCode, response.body]).toEqual([200, 'file']);
  expect(response.headers['x-export-warnings']).toBe('gradient-rasterized,transparency-shift');
  const [, sent, signal, profile] = vi.mocked(exportPrinterFile).mock.lastCall ?? [];
  expect([sent, profile]).toEqual([document, '/printer.icc']);
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(exportFile).not.toHaveBeenCalled();
  vi.mocked(exportPrinterFile).mockResolvedValue({ pdf, warnings: [] });
  const plain = await send(appOf(), { output: 'pdf-printer', document });
  expect(plain.headers).not.toHaveProperty('x-export-warnings');
});
test('refuses what is not a document, without repeating it', async () => {
  const { logger, log } = logged();
  const app = appOf(undefined, logger);
  for (const payload of [
    '{"title": "Zoé"',
    { output: 'pdf', document: { ...documentOf(), version: 'Zoé' } },
    { output: 'pdf', document: documentOf(), token: 'Zoé' },
  ]) {
    const response = await send(app, payload);
    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain('Zoé');
  }
  expect(exportFile).not.toHaveBeenCalled();
  expect(log()).toContain('/render');
  expect(log()).not.toContain('Zoé');
});
test('takes 40 MB, and no more', async () => {
  const file = (bytes: number) => ({
    output: 'pdf',
    document: { ...documentOf(), files: [{ id: 'map', type: 'application/pdf', base64: 'A'.repeat(bytes) }] },
  });
  const MB = 1024 * 1024;
  expect((await send(appOf(), file(39 * MB))).statusCode).toBe(200);
  expect((await send(appOf(), file(41 * MB))).statusCode).toBe(413);
});
test('a file that the service would refuse is refused here, as too large', async () => {
  const document = documentOf();
  const { logger, log } = logged();
  const app = appOf(undefined, logger);
  const answers = async (bytes: number) => {
    const pdf = Buffer.alloc(bytes);
    vi.mocked(exportFile).mockResolvedValue(pdf);
    vi.mocked(exportPrinterFile).mockResolvedValue({ pdf, warnings: [] });
    return Promise.all(
      (['png', 'pdf-printer'] as const).map(
        async (output) => (await send(app, { output, document })).statusCode,
      ),
    );
  };
  expect(await answers(MAX_FILE_BYTES)).toEqual([200, 200]);
  expect(await answers(MAX_FILE_BYTES + 1)).toEqual([413, 413]);
  expect(log()).toContain('file refused');
});
test('a fault of Ghostscript is told in the log, without a word of the page', async () => {
  const cause = new Error('Zoé');
  for (const [error, status] of [
    [new Error('Ghostscript failed: ioerror'), 500],
    [Object.assign(failure(422, 'Ghostscript failed: ioerror'), { cause, block: '4f' }), 422],
  ] as const) {
    vi.mocked(exportPrinterFile).mockRejectedValue(error);
    const { logger, log } = logged();
    const response = await send(appOf(undefined, logger), { output: 'pdf-printer', document: documentOf() });
    expect(response.statusCode).toBe(status);
    expect(log()).toContain('Ghostscript failed: ioerror');
    expect(log()).not.toContain('Zoé');
  }
});
test.each([
  ['a full queue', failure(503, 'Too many exports: secret'), 503],
  ['an export that is too long', failure(504, 'The export took too long: secret'), 504],
  ['a fault of Chromium', new Error('page.evaluate: secret'), 500],
])('%s is told by its status, and explained in the log only', async (_label, error, status) => {
  vi.mocked(exportFile).mockRejectedValue(error);
  const { logger, log } = logged();
  const response = await send(appOf(undefined, logger), { output: 'pdf', document: documentOf() });
  expect(response.statusCode).toBe(status);
  expect(response.body).not.toContain('secret');
  expect(log()).toContain('secret');
});
test('a map that is refused is named by its block only, and its reason is in the log', async () => {
  const refused = Object.assign(failure(422, 'Map 4f: damaged'), {
    ...{ block: '4f', cause: new Error('secret') },
  });
  vi.mocked(exportFile).mockRejectedValue(refused);
  const { logger, log } = logged();
  const response = await send(appOf(undefined, logger), { output: 'pdf', document: documentOf() });
  expect([response.statusCode, response.json()]).toEqual([422, { statusCode: 422, block: '4f' }]);
  // One more reason, that the person must hear.
  vi.mocked(exportFile).mockRejectedValue(Object.assign(refused, { code: 'TOO_LONG' }));
  const long = await send(appOf(undefined, logger), { output: 'pdf', document: documentOf() });
  expect(long.json()).toEqual({ statusCode: 422, block: '4f', kind: 'too-long' });
  expect(log()).toContain('Map 4f: damaged');
  // The words of a parser can hold a piece of the file.
  expect(log()).not.toContain('secret');
});
test('a client that leaves stops the export, which is no failure', async () => {
  const { logger, log } = logged();
  const app = appOf(undefined, logger);
  const started = Promise.withResolvers<AbortSignal>();
  vi.mocked(exportFile).mockImplementation((_browsers, _document, _output, signal) => {
    started.resolve(signal as AbortSignal);
    return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const leaving = request({
    ...{ host: '127.0.0.1', port, path: '/render', method: 'POST' },
    headers: { 'content-type': 'application/json' },
  });
  leaving.on('error', () => {});
  leaving.end(JSON.stringify({ output: 'pdf', document: documentOf() }));
  const signal = await started.promise;
  expect(signal.aborted).toBe(false);
  leaving.destroy();
  await vi.waitFor(() => expect(signal.aborted).toBe(true));
  await app.close();
  expect(log()).not.toContain('"level":50');
});

const page: ComposeRequest = {
  ...{
    definition: newDefinition('page-1'),
    layout: null,
    theme: DEFAULT_THEME,
    timeZone: 'UTC',
    results: [],
  },
  metadata: { author: 'Zoé', date: '2026-01-15T10:00:00.000Z', revision: 1 },
  about: { indicators: [], subjects: [], entityName: null, licences: [], defaultLicence: null },
};
test('composes a page, for as long as somebody waits for it', async () => {
  const composed = { problems: [], thumbnail: 'AAAA' } as unknown as Awaited<ReturnType<typeof composePage>>;
  vi.mocked(composePage).mockResolvedValue(composed);
  const response = await send(appOf(), page, '/compose');
  expect([response.statusCode, response.json()]).toEqual([200, composed]);
  const [, asked = '', signal] = vi.mocked(composePage).mock.lastCall ?? [];
  expect(JSON.parse(asked)).toEqual(page);
  expect(signal).toBeInstanceOf(AbortSignal);
});
test('one composition at a time: another is refused before its body is read, then taken', async () => {
  const app = appOf();
  const works: PromiseWithResolvers<never>[] = [];
  vi.mocked(composePage)
    .mockReset()
    .mockImplementation(() => {
      const work = Promise.withResolvers<never>();
      works.push(work);
      return work.promise;
    });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  // The longest that is taken: more than what a socket holds by itself.
  const body = `${JSON.stringify(page)}${' '.repeat(30 * 1024 * 1024)}`;
  const headers = { 'content-type': 'application/json' };
  const ask = (signal?: AbortSignal) =>
    fetch(`http://127.0.0.1:${port}/compose`, { method: 'POST', headers, body, signal: signal ?? null });
  const leaving = new AbortController();
  const first = ask(leaving.signal).catch(() => 'left');
  await vi.waitFor(() => expect(works).toHaveLength(1), 10_000);
  expect((await Promise.all([ask(), ask(), ask()])).map(({ status }) => status)).toEqual([503, 503, 503]);
  // Its browser still works: the place is not free yet.
  leaving.abort();
  expect(await first).toBe('left');
  expect((await ask()).status).toBe(503);
  works[0]?.reject(failure(499, 'The client left'));
  await vi.waitFor(async () => {
    const next = ask();
    await vi.waitFor(() => expect(works).toHaveLength(2));
    works[1]?.resolve({ problems: [] } as never);
    expect((await next).status).toBe(200);
  }, 10_000);
  // One that is refused, or whose body is cut, frees it too.
  for (const wrong of ['{', '{}'])
    await vi.waitFor(async () => expect((await send(app, wrong, '/compose')).statusCode).toBe(400));
  await app.close();
});
test('a heavy file waits for the page that is being composed, and no other begins meanwhile', async () => {
  const app = appOf();
  const composing = Promise.withResolvers<never>();
  vi.mocked(composePage).mockReset().mockReturnValue(composing.promise);
  const made = Promise.withResolvers<Buffer>();
  vi.mocked(exportFile).mockReset().mockReturnValue(made.promise);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const headers = { 'content-type': 'application/json' };
  const ask = (path: string, body: unknown, blanks = 0) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      ...{ method: 'POST', headers, body: JSON.stringify(body) + ' '.repeat(blanks) },
    });
  const file = { output: 'pdf', document: documentOf() };
  const page1 = ask('/compose', page);
  await vi.waitFor(() => expect(composePage).toHaveBeenCalledOnce());
  // A light one does not wait.
  const light = ask('/render', file);
  await vi.waitFor(() => expect(exportFile).toHaveBeenCalledOnce());
  const heavy = ask('/render', file, 10 * 1024 * 1024);
  await sleep(300);
  expect(exportFile).toHaveBeenCalledOnce();
  composing.resolve({ problems: [] } as never);
  expect((await page1).status).toBe(200);
  await vi.waitFor(() => expect(exportFile).toHaveBeenCalledTimes(2));
  expect((await ask('/compose', page)).status).toBe(503);
  made.resolve(Buffer.from('file'));
  expect([(await light).status, (await heavy).status]).toEqual([200, 200]);
  await vi.waitFor(async () => expect((await ask('/compose', page)).status).toBe(200));
  await app.close();
});
test('refuses what is not a page to compose, without repeating it', async () => {
  vi.mocked(composePage).mockClear();
  const { logger, log } = logged();
  const app = appOf(undefined, logger);
  for (const payload of [
    { ...page, token: 'Zoé' },
    { ...page, timeZone: 'Zoé' },
    { document: documentOf() },
  ]) {
    const response = await send(app, payload, '/compose');
    expect(response.statusCode).toBe(400);
    expect(response.body + log()).not.toContain('Zoé');
  }
  expect(composePage).not.toHaveBeenCalled();
});

async function pdfOf(title: string): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.addPage([100, 100]);
  return Buffer.from(await pdf.save());
}
// A place, and how many were taken.
function joinOf() {
  const make = vi.fn(<T>(file: (making: Making) => Promise<T>) =>
    file({ signal: AbortSignal.timeout(30_000) } as Making),
  );
  const app = buildRender({ ...browsersOf(), make: make as Browsers['make'] }, appDir);
  const post = (payload: Buffer, headers: Record<string, string>) =>
    app.inject({
      ...{ method: 'POST', url: '/join', payload },
      headers: { 'content-type': 'application/octet-stream', 'x-title': titled('Été'), ...headers },
    });
  return { app, make, post };
}
const titled = (title: string) => Buffer.from(title).toString('base64url');
test('joins the files of the body, with their title', async () => {
  const parts = [await pdfOf('Un'), await pdfOf('Deux')];
  const lengths = parts.map(({ length }) => length).join();
  const { post } = joinOf();
  const response = await post(Buffer.concat(parts), { 'x-lengths': lengths });
  expect(response.statusCode).toBe(200);
  const joined = await PDFDocument.load(response.rawPayload);
  expect([joined.getPageCount(), joined.getTitle()]).toEqual([2, 'Été']);
});
test.each([
  ['no length', {}],
  ['a length of nothing', { 'x-lengths': '10,0' }],
  ['a negative length', { 'x-lengths': '11,-1' }],
  ['an empty length', { 'x-lengths': '10,' }],
  ['a wrong sum', { 'x-lengths': '4,5' }],
  ['another number', { 'x-lengths': '1e1' }],
  ['no title', { 'x-lengths': '10', 'x-title': '' }],
  ['a title in clear', { 'x-lengths': '10', 'x-title': 'a b!' }],
  ['a title that is not UTF-8', { 'x-lengths': '10', 'x-title': '_w' }],
  ['too long a title', { 'x-lengths': '10', 'x-title': titled('a'.repeat(201)) }],
])('refuses to join with %s, before it takes a place', async (_label, headers) => {
  const { make, post } = joinOf();
  expect((await post(Buffer.alloc(10), headers as Record<string, string>)).statusCode).toBe(400);
  expect(make).not.toHaveBeenCalled();
});
test('refuses too many files, or too heavy ones, before a byte of the body', async () => {
  const { app, make, post } = joinOf();
  const many = await post(Buffer.alloc(MAX_PARTS + 1), {
    'x-lengths': Array(MAX_PARTS + 1)
      .fill(1)
      .join(),
  });
  expect(many.statusCode).toBe(413);
  // Nothing is sent but the head: the answer comes all the same.
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const size = String(MAX_JOINED_BYTES + 1);
  const asking = request({
    ...{ host: '127.0.0.1', port, path: '/join', method: 'POST' },
    headers: {
      ...{ 'content-type': 'application/octet-stream', 'content-length': size },
      ...{ 'x-lengths': size, 'x-title': titled('Un') },
    },
  });
  asking.on('error', () => {});
  asking.flushHeaders();
  const [answer] = await once(asking, 'response');
  expect(answer.statusCode).toBe(413);
  asking.destroy();
  await app.close();
  expect(make).not.toHaveBeenCalled();
});
test('a client that leaves in the middle of its files frees the place', async () => {
  const { app, make } = joinOf();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const leaving = request({
    ...{ host: '127.0.0.1', port, path: '/join', method: 'POST' },
    headers: {
      ...{ 'content-type': 'application/octet-stream', 'content-length': '1000' },
      ...{ 'x-lengths': '1000', 'x-title': titled('Un') },
    },
  });
  leaving.on('error', () => {});
  leaving.write(Buffer.alloc(10));
  await vi.waitFor(() => expect(make).toHaveBeenCalled());
  leaving.destroy();
  await expect(make.mock.results[0]?.value).rejects.toBeDefined();
  await app.close();
});
test('files that come too slowly are told so, on a connection that is still open', async () => {
  const stop = new AbortController();
  const make = <T>(file: (making: Making) => Promise<T>) => file({ signal: stop.signal } as Making);
  const app = buildRender({ ...browsersOf(), make: make as Browsers['make'] }, appDir);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const slow = request({
    ...{ host: '127.0.0.1', port, path: '/join', method: 'POST' },
    headers: {
      ...{ 'content-type': 'application/octet-stream', 'content-length': '1000' },
      ...{ 'x-lengths': '1000', 'x-title': titled('Un') },
    },
  });
  slow.on('error', () => {});
  slow.write(Buffer.alloc(10));
  setTimeout(() => stop.abort(failure(504, 'The export took too long')), 200);
  const [answer] = await once(slow, 'response');
  expect(answer.statusCode).toBe(504);
  slow.destroy();
  await app.close();
});
