import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { MissingRecordingError, recordFetch, replayFetch, requestKey } from './recording.ts';

const dir = () => mkdtemp(join(tmpdir(), 'rec-'));
const hosts = { 'gis.real.test': 'portal.example' };

test('the key ignores host, token and parameter order', async () => {
  const a = await requestKey('https://a.test/q?x=1&y=2&token=T');
  expect(await requestKey('https://b.test/q?y=2&x=1')).toBe(a);
  expect(await requestKey('https://a.test/q?x=1&y=3')).not.toBe(a);
});
test('a form body is part of the key', async () => {
  const post = (where: string) =>
    requestKey('https://a.test/q', { method: 'POST', body: new URLSearchParams({ where }) });
  expect(await post('1=1')).not.toBe(await post('1=0'));
});
test('replays what was recorded', async () => {
  const d = await dir();
  await recordFetch(d, hosts, async () => Response.json({ count: 3 }))('https://gis.real.test/q?token=T');
  const r = await replayFetch(d)('https://portal.example/q');
  expect([r.status, await r.json()]).toEqual([200, { count: 3 }]);
});
test('replays binary bodies byte for byte', async () => {
  const d = await dir();
  const bytes = Uint8Array.from([0x25, 0x50, 0, 0xff, 0x80]);
  const upstream = async () => new Response(bytes, { headers: { 'content-type': 'application/pdf' } });
  await recordFetch(d, hosts, upstream)('https://gis.real.test/f.pdf');
  const r = await replayFetch(d)('https://portal.example/f.pdf');
  expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes);
});
test('writes neither token nor real host', async () => {
  const d = await dir();
  const upstream = async () => Response.json({ url: 'https://gis.real.test/x?token=SECRET1' });
  await recordFetch(d, hosts, upstream)('https://gis.real.test/q?token=SECRET1');
  const [file] = await readdir(d);
  const text = await readFile(join(d, file as string), 'utf8');
  expect(text).not.toMatch(/SECRET1|gis\.real\.test/);
  expect(text).toContain('portal.example');
});
test('refuses to record an undeclared host', async () => {
  const call = recordFetch(await dir(), hosts, async () => new Response(''))('https://other.test/q');
  await expect(call).rejects.toThrow(/undeclared host/);
});
test('a missing recording fails and never reaches the network', async () => {
  await expect(replayFetch(await dir())('https://portal.example/none')).rejects.toThrow(/no recording/i);
});

// Beyond the brief: other forms of requests, tokens and hosts.

const token = 'fake+tok/en=1';
const form = (params: Record<string, string>): RequestInit => ({
  method: 'POST',
  body: new URLSearchParams(params),
});
const json = (value: unknown, headers = {}): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(value),
  headers: { 'content-type': 'application/json', ...headers },
});

/** Records one exchange and returns the text of all the files written. */
async function recorded(path: string, init: RequestInit | undefined, reply: BodyInit, type = 'text/plain') {
  const d = await dir();
  const upstream = async () => new Response(reply, { headers: { 'content-type': type } });
  const error = await recordFetch(
    d,
    hosts,
    upstream,
  )(`https://gis.real.test${path}`, init).then(
    () => undefined,
    (e: Error) => e.message,
  );
  const files = await readdir(d);
  const text = (await Promise.all(files.map((f) => readFile(join(d, f), 'utf8')))).join('');
  return { d, error, text };
}

test('the key separates methods and paths, and ignores the order of JSON keys only', async () => {
  const key = (value: string) => requestKey('https://a.test/q', form({ outStatistics: value }));
  expect(await key('[{"a":1,"b":{"c":2,"d":3}}]')).toBe(await key('[{"b":{"d":3,"c":2},"a":1}]'));
  expect(await key('[1,2]')).not.toBe(await key('[2,1]'));
  expect(await key('[broken')).not.toBe(await key('[broken2'));
  expect(await requestKey('https://a.test/q')).not.toBe(await requestKey('https://a.test/r'));
  expect(await requestKey('https://a.test/q?x=1')).not.toBe(
    await requestKey('https://a.test/q', form({ x: '1' })),
  );
});
test('the key joins the query and the form, multipart included', async () => {
  const data = new FormData();
  data.set('x', '1');
  data.set('token', token);
  expect(await requestKey('https://a.test/q?y=2', { method: 'POST', body: data })).toBe(
    await requestKey('https://a.test/q', form({ x: '1', y: '2' })),
  );
});
test('the key covers a JSON body without its token', async () => {
  const key = (value: unknown) => requestKey('https://a.test/q', json(value));
  expect(await key({ a: 1, b: 2, token })).toBe(await key({ b: 2, a: 1 }));
  expect(await key({ a: 1 })).not.toBe(await key({ a: 2 }));
});
test('the key ignores a token nested in a parameter', async () => {
  const key = (t: string) =>
    requestKey(
      'https://a.test/q',
      form({ map: JSON.stringify({ token: t, url: `https://a.test/l?token=${t}` }) }),
    );
  expect(await key('one')).toBe(await key('two'));
});
test('computing the key or recording leaves a Request usable', async () => {
  const request = new Request('https://gis.real.test/q', form({ x: '1' }));
  await requestKey(request);
  let sent = '';
  const upstream: typeof fetch = async (input, init) => {
    sent = await new Request(input, init).text();
    return new Response('ok');
  };
  const response = await recordFetch(await dir(), hosts, upstream)(request);
  expect([sent, await response.text()]).toEqual(['x=1', 'ok']);
});
test('refuses an uploaded file, whose content would not be compared', async () => {
  const data = new FormData();
  data.set('file', new Blob(['x']));
  await expect(requestKey('https://a.test/q', { method: 'POST', body: data })).rejects.toThrow(/file/);
});

test.each<[string, string, RequestInit | undefined]>([
  ['the query', `/q?token=${encodeURIComponent(token)}`, undefined],
  ['a form body', '/q', form({ f: 'json', token })],
  ['a JSON body', '/q', json({ token })],
  ['a nested JSON parameter', '/q', form({ map: JSON.stringify({ layer: { token } }) })],
  [
    'a nested address',
    '/q',
    form({ map: `{"url":"https://gis.real.test/l?token=${encodeURIComponent(token)}"}` }),
  ],
  ['the Authorization header', '/q', { headers: { authorization: `Bearer ${token}` } }],
  ['the Esri header', '/q', { headers: { 'x-esri-authorization': `Bearer ${token}` } }],
])('scrubs a token sent in %s, in every form of the response', async (_, path, init) => {
  const reply = [
    token,
    encodeURIComponent(token),
    encodeURIComponent(token).toLowerCase(),
    encodeURIComponent(encodeURIComponent(token)),
    JSON.stringify(token).replaceAll('/', '\\/'),
    'https:\\/\\/GIS.real.test\\/x',
    encodeURIComponent('https://gis.real.test/x'),
  ].join('\n');
  const { error, text } = await recorded(path, init, reply, 'text/plain; from=gis.real.test');
  expect(error).toBeUndefined();
  expect(text).not.toMatch(/fake|gis\.|real\.test/i);
  expect(JSON.parse(text).body.match(/portal\.example/g)).toHaveLength(2);
  expect(JSON.parse(text).contentType).toBe('text/plain; from=portal.example');
});
test('scrubs a token that only the response contains, wherever it is repeated', async () => {
  const reply = '{"access_token":"issued-1","next":"/x?token=issued-2&a=1","log":"issued-1 issued-2"}';
  const { error, text } = await recorded('/q', undefined, reply);
  expect(error).toBeUndefined();
  expect(text).not.toMatch(/issued/);
});
test('replays a request that contained a real host and a token', async () => {
  const map = (host: string, t: string) => form({ map: `{"url":"https://${host}/l?token=${t}"}` });
  const { d, text } = await recorded('/print', map('gis.real.test', 'one-token'), 'ok');
  expect(text).not.toMatch(/gis|one-token/);
  const r = await replayFetch(d)('https://portal.example/print', map('portal.example', 'other'));
  expect(await r.text()).toBe('ok');
});

test.each<[string, BodyInit]>([
  ['an escaped host', 'https://gis%2Ereal%2Etest/x'],
  ['a host in JSON escapes', '"gis\\u002ereal\\u002etest"'],
  ['a token in JSON escapes', '"\\u0066ake+tok/en=1"'],
  ['a token in percent escapes', '%66ake%2Btok%2Fen%3D1'],
  ['a host in numeric HTML entities', 'gis&#46;real&#x02E;test'],
  ['a host in binary content', Uint8Array.from([0xff, 0, ...Buffer.from('gis.real.test')])],
  ['a token in binary content', Uint8Array.from([0xff, 0, ...Buffer.from(token)])],
  ['a host in UTF-16', Uint8Array.from([0xff, 0xfe, ...Buffer.from('gis.real.test', 'utf16le')])],
])('fails without writing nor quoting it when %s remains', async (_, reply) => {
  const { error, text } = await recorded('/q', { headers: { authorization: `Bearer ${token}` } }, reply);
  expect(error).toMatch(/not recorded: a token or a real host remains/);
  expect(error).not.toMatch(/fake|real\.test/);
  expect(text).toBe('');
});
test('refuses an answer that a redirection took to an undeclared host', async () => {
  const response = new Response('x');
  Object.defineProperty(response, 'url', { value: 'https://other.test/login' });
  const call = recordFetch(await dir(), hosts, async () => response)('https://gis.real.test/q');
  await expect(call).rejects.toThrow(/undeclared host/);
});
test('refuses cookies, which can carry a session', async () => {
  const { error } = await recorded('/q', { headers: { cookie: 'session=1' } }, 'x');
  expect(error).toMatch(/cookie/i);
});
test('replays an empty response and an HTTP error', async () => {
  const d = await dir();
  const replies = [new Response(null, { status: 204 }), new Response('no', { status: 503 })];
  const record = recordFetch(d, hosts, async () => replies.shift() as Response);
  await record('https://gis.real.test/empty');
  await record('https://gis.real.test/down');
  const statuses = ['empty', 'down'].map(async (p) => (await replayFetch(d)(`https://a.test/${p}`)).status);
  expect(await Promise.all(statuses)).toEqual([204, 503]);
});
test('keeps the byte order mark of a text', async () => {
  const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]);
  const { d } = await recorded('/q', undefined, bytes);
  const r = await replayFetch(d)('https://portal.example/q');
  expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes);
});
test('replaces the longest of two hosts or tokens that start alike', async () => {
  const d = await dir();
  const both = { 'gis.real.test': 'portal.example', 'gis.real.test:6443': 'server.example' };
  const reply = 'https://gis.real.test:6443/?token=issued-1 https://gis.real.test/?token=issued-1-more';
  await recordFetch(d, both, async () => new Response(reply))('https://gis.real.test/q');
  const r = await replayFetch(d)('https://portal.example/q');
  expect(await r.text()).toBe('https://server.example/?token=*** https://portal.example/?token=***');
});

/** Records one reply for two declared hosts, one of them with a port. */
async function federated(reply: BodyInit, allowed?: string[]) {
  const d = await dir();
  const names = { 'gis.real.test:7443': 'portal.example', 'maps.real.test': 'server.example' };
  await recordFetch(d, names, async () => new Response(reply), allowed)('https://gis.real.test:7443/q');
  return (await replayFetch(d)('https://portal.example/q')).text();
}
test('replaces a declared host without its port, or with another one', async () => {
  const text = 'https://gis.real.test:7443/a https://gis.real.test:6443/b gis.real.test';
  expect(await federated(text)).toBe('https://portal.example/a https://portal.example:6443/b portal.example');
});
test('refuses an address on an unknown host, without quoting it, unless it is allowed', async () => {
  for (const url of [
    'https://machine.internal.test/x',
    'HTTP:\\/\\/machine.internal.test:6443',
    encodeURIComponent('https://user@machine.internal.test/x'),
  ]) {
    const error = await federated(url).catch((e: Error) => e.message);
    expect(error).toMatch(/undeclared host/);
    expect(error).not.toMatch(/internal/);
  }
  const binary = Uint8Array.from([0xff, ...Buffer.from('https://machine.internal.test')]);
  await expect(federated(binary)).rejects.toThrow(/undeclared host/);
  const text = 'See http://www.w3.org/2000/svg, or https://maps.real.test.';
  expect(await federated(text, ['www.w3.org'])).toBe(text.replace('maps.real.test', 'server.example'));
});
test('refuses to overwrite a recording of the same run', async () => {
  const names = { 'gis.real.test': 'portal.example', 'maps.real.test': 'server.example' };
  const d = await dir();
  const record = recordFetch(
    d,
    names,
    async (input) => new Response(new URL((input as Request).url).pathname),
  );
  await record('https://gis.real.test/q');
  await expect(record('https://maps.real.test/q')).rejects.toThrow(/same key/);
  expect(await readdir(d)).toHaveLength(1);
});
test('refuses a request body that is not UTF-8', async () => {
  const body = Uint8Array.from([0xff, 0xfe]);
  await expect(requestKey('https://a.test/q', { method: 'POST', body })).rejects.toThrow(/UTF-8/);
});
test.each(['accessToken', 'refreshToken', 'esri_token', 'apiKey', 'x-api-key', 'code'])(
  'treats the parameter %s as a token',
  async (name) => {
    const { text } = await recorded(`/q?${name}=hidden-1`, undefined, 'hidden-1');
    expect(text).not.toMatch(/hidden/);
    expect(await requestKey(`https://a.test/q?${name}=1`)).toBe(await requestKey('https://a.test/q'));
  },
);
test('treats the header x-api-key as a token', async () => {
  const { text } = await recorded('/q', { headers: { 'x-api-key': 'hidden-1' } }, 'hidden-1');
  expect(JSON.parse(text).body).toBe('***');
});
test('masks the other token names in a response, but keeps a code', async () => {
  const reply = '{"accessToken":"hidden-1","apiKey":"hidden-2","esri_token":"hidden-3","code":"zone-code-1"}';
  const { text } = await recorded('/q', undefined, reply);
  expect(text).not.toMatch(/hidden/);
  expect(text).toContain('zone-code-1');
});
test('a missing recording has its own error, unlike an unreadable directory', async () => {
  const d = await dir();
  await expect(replayFetch(d)('https://portal.example/q')).rejects.toBeInstanceOf(MissingRecordingError);
  await writeFile(join(d, 'file'), '');
  const unreadable = replayFetch(join(d, 'file'))('https://portal.example/q');
  await expect(unreadable).rejects.not.toBeInstanceOf(MissingRecordingError);
});
