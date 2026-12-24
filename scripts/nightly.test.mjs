import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { buildRequest, replayFetch } from '../packages/data/src/testing/recording.ts';
import { RECORDINGS, requests } from '../packages/data/src/testing/synthetic.ts';
import { compareShape, compareTable } from './nightly.mjs';

test('ignores values, reports structure', () => {
  assert.deepEqual(compareShape({ a: 1, b: ['x'] }, { a: 9, b: ['y', 'z'] }), []);
  assert.deepEqual(compareShape({ a: 1, b: { c: 1 } }, { a: '1', b: {} }), ['a', 'b.c']);
});
test('a new field is not a regression', () => {
  assert.deepEqual(compareShape({ a: 1 }, { a: 1, z: 1 }), []);
});
test('tells arrays, objects and null apart', () => {
  assert.deepEqual(compareShape({ a: [], b: {}, c: 'x' }, { a: {}, b: [], c: null }), ['a', 'b', 'c']);
  assert.deepEqual(compareShape({ a: 1 }, null), ['(root)']);
});
test('a recorded null says nothing about the type, only that the property exists', () => {
  assert.deepEqual(compareShape({ a: null, b: null, c: null }, { a: 'x', b: null }), ['c']);
});
test('every item needs what all the recorded items have, and each path is given once', () => {
  const recorded = [
    { name: 'a', size: 1, domain: null, tags: [] },
    { name: 'b', domain: { type: 'x' }, tags: [1] },
  ];
  assert.deepEqual(
    compareShape(recorded, [{ name: 'c', domain: { type: 'y' }, tags: [2] }]),
    [],
    'size is optional',
  );
  const live = [
    { domain: {}, tags: ['x'] },
    { name: 1, domain: { type: 'y' }, tags: [] },
  ];
  assert.deepEqual(compareShape(recorded, live), ['[].name', '[].domain.type', '[].tags[]']);
  assert.deepEqual(compareShape([1, 'x'], [true]), [], 'mixed items are not compared');
});
test('an empty list does not pass for one that was recorded with items', () => {
  assert.deepEqual(compareShape({ a: [1] }, { a: [] }), ['a[]']);
  assert.deepEqual(compareShape({ a: [] }, { a: [] }), []);
  const recorded = table([['a', 'String']], { a: 'x' });
  assert.deepEqual(compareTable(recorded, { ...recorded, features: [] }), ['features[]']);
});

const table = (columns, ...rows) => ({
  fieldAliases: Object.fromEntries(columns.map(([name]) => [name, name])),
  fields: columns.map(([name, type]) => ({ name, type })),
  features: rows.map((attributes) => ({ attributes })),
});
test('a table is compared without the names of its columns', () => {
  const recorded = table([['a', 'String']], { a: 'x' }, { a: null });
  assert.deepEqual(compareTable(recorded, table([['b', 'String']], { b: 'y' }, { b: null })), []);
  assert.deepEqual(compareTable(recorded, { ...recorded, features: [{}] }), ['features[].attributes']);
  assert.deepEqual(compareTable(recorded, {}), ['fieldAliases', 'fields', 'features']);
  assert.deepEqual(compareTable(recorded, { ...recorded, fields: [null], features: [null] }), [
    'fields[]',
    'features[]',
  ]);
});
test('the values of a table must have the type recorded for the type of their column', () => {
  const recorded = table(
    [
      ['a', 'String'],
      ['b', 'Date'],
    ],
    { a: 'x', b: 5 },
  );
  const live = (value) => table([['c', 'Date']], { c: value });
  assert.deepEqual(compareTable(recorded, live(9)), []);
  assert.deepEqual(compareTable(recorded, live('2024-01-01')), ['features[].attributes (Date)']);
  assert.deepEqual(compareTable(recorded, table([['c', 'Date']], {})), ['features[].attributes (Date)']);
  assert.deepEqual(compareTable(recorded, table([['c', 'Other']], { c: true })), [], 'never recorded');
});
test('a column that keeps its recorded name must keep its type', () => {
  const recorded = table([['total', 'Integer']], { total: 1 });
  assert.deepEqual(compareTable(recorded, table([['total', 'Double']], { total: 1 })), ['fields[].type']);
});

// Everything below runs the real script against a local server, which stands for the portal and for the
// forge. Whatever comes from the portal, or from the secrets, contains "hidden".
const script = resolve(import.meta.dirname, 'nightly.mjs');
const offline = pathToFileURL(resolve(import.meta.dirname, 'offline.mjs'));
const hastened =
  'data:text/javascript,const%20real=AbortSignal.timeout;AbortSignal.timeout=()=>real.call(AbortSignal,300)';

const layerPath = '/hidden/rest/services/hidden/MapServer/7';
const live = (name, more) => {
  const { params } = requests.find((request) => request.name === name);
  const path = name === 'layer' ? layerPath : `${layerPath}/query`;
  return { name, path, params: { resultRecordCount: '100', ...params, marker: `hidden-${name}` }, ...more };
};
/** The recorded answer, as another server would give it: other columns, texts and extra properties. */
async function answer(name) {
  const spec = requests.find((request) => request.name === name);
  const recorded = await replayFetch(RECORDINGS)(buildRequest(spec, 'https://portal.example'));
  const rename = (value) => {
    if (typeof value === 'string' && !value.startsWith('esri')) return `hidden ${value}`;
    if (typeof value !== 'object' || value === null) return value;
    if (Array.isArray(value)) return value.map(rename);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rename(item)]));
  };
  const body = rename(await recorded.json());
  for (const feature of body.features ?? []) {
    feature.attributes = Object.fromEntries(
      Object.entries(feature.attributes).map(([key, value]) => [`hidden ${key}`, value]),
    );
  }
  return { ...body, hidden_property: 'hidden' };
}

async function run(
  t,
  { specs = [live('layer')], portal = {}, issues = [], forgeStatus = 200, env = {}, preload = [] },
) {
  const seen = [];
  const calls = [];
  let active = 0;
  let most = 0;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const { pathname, searchParams } = new URL(request.url, 'http://local');
    if (pathname.startsWith('/api/')) {
      calls.push({ method: request.method, url: request.url, headers: request.headers, body });
      response.statusCode = forgeStatus;
      return response.end(JSON.stringify(request.method === 'GET' ? issues : { hidden: 'hidden' }));
    }
    most = Math.max(most, ++active);
    seen.push({ method: request.method, pathname, headers: request.headers });
    await setTimeout(10);
    active--;
    const name = searchParams.get('marker').replace('hidden-', '');
    const reply = portal[name] ?? (() => answer(name));
    const result = await reply(response);
    if (result !== undefined) response.end(typeof result === 'string' ? result : JSON.stringify(result));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = `http://127.0.0.1:${server.address().port}`;
  const summary = join(mkdtempSync(join(tmpdir(), 'nightly-')), 'summary.md');
  writeFileSync(summary, '');
  const child = spawn(process.execPath, [script], {
    env: {
      PATH: process.env.PATH,
      NODE_OPTIONS: [offline, ...preload].map((module) => `--import=${module}`).join(' '),
      NIGHTLY_PORTAL_URL: address,
      NIGHTLY_REQUESTS: JSON.stringify(specs),
      GITHUB_API_URL: `${address}/api`,
      GITHUB_SERVER_URL: 'https://forge.example',
      GITHUB_REPOSITORY: 'owner/project',
      GITHUB_RUN_ID: '42',
      GITHUB_TOKEN: 'not-a-real-token',
      GITHUB_STEP_SUMMARY: summary,
      ...env,
    },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
  const [status] = await once(child, 'close');
  const written = readFileSync(summary, 'utf8');
  // Whatever happens, nothing public names the portal or quotes its answers.
  for (const text of [output, written, ...calls.map(({ url, body }) => url + body)]) {
    assert.doesNotMatch(text, /hidden|127\.0\.0\.1|localhost|not-a-real-token/i);
  }
  return { status, output, written, seen, calls, most };
}

const comparable = ['layer', 'totals', 'by-zone', 'percentiles', 'distinct', 'page-1', 'failed', 'error'];

test('accepts another server that answers alike, asked politely', async (t) => {
  const { status, output, written, seen, calls, most } = await run(t, {
    specs: comparable.map((name) => live(name)),
  });
  assert.equal(status, 0, output);
  assert.equal(seen.length, comparable.length);
  assert.equal(most, 1, 'one request at a time');
  assert.equal(calls.length, 0, 'no issue');
  for (const { method, headers } of seen) {
    assert.equal(method, 'GET');
    assert.equal(headers['user-agent'], 'mapstudio-nightly');
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.cookie, undefined);
  }
  assert.match(written, /1\. layer: same shape/);
  assert.match(output, /8\. error: same shape/);
});
test('a change of shape fails and opens an issue that lists only paths', async (t) => {
  const { status, output, calls } = await run(t, {
    specs: [live('layer'), live('page-1')],
    portal: {
      'page-1': async () => {
        const body = await answer('page-1');
        delete body.exceededTransferLimit;
        body.fields[1].name = 5;
        return body;
      },
    },
    issues: [{ number: 3, title: 'Something else' }],
  });
  assert.equal(status, 1);
  assert.match(output, /2\. page-1: changed: .*exceededTransferLimit/);
  assert.match(output, /fields\[\]\.name/);
  assert.deepEqual(
    calls.map(({ method }) => method),
    ['GET', 'POST'],
  );
  assert.match(calls[0].url, /^\/api\/repos\/owner\/project\/issues\?.*creator=github-actions%5Bbot%5D/);
  assert.equal(calls[1].url, '/api/repos/owner/project/issues');
  assert.equal(calls[1].headers.authorization, 'Bearer not-a-real-token');
  const { title, body } = JSON.parse(calls[1].body);
  assert.match(title, /nightly/i);
  assert.match(body, /exceededTransferLimit/);
  assert.match(body, /https:\/\/forge\.example\/owner\/project\/actions\/runs\/42/);
});
test('updates the issue that is already open', async (t) => {
  const portal = { layer: () => ({ hidden: 'hidden' }) };
  const first = await run(t, { portal });
  const { title } = JSON.parse(first.calls[1].body);
  const { status, calls } = await run(t, { portal, issues: [{ number: 7, title }] });
  assert.equal(status, 1);
  assert.deepEqual(
    calls.map(({ method, url }) => `${method} ${url.split('?')[0]}`),
    ['GET /api/repos/owner/project/issues', 'PATCH /api/repos/owner/project/issues/7'],
  );
});
test('says so when the issue cannot be saved', async (t) => {
  const { status, output } = await run(t, { portal: { layer: () => ({}) }, forgeStatus: 403 });
  assert.equal(status, 1);
  assert.match(output, /issue was not saved \(HTTP 403\)/);
  assert.match(output, /1\. layer: changed/);
});

const failure = (status) => (response) => {
  response.statusCode = status;
  response.setHeader('location', 'http://hidden.invalid/');
  return 'hidden';
};
const arcgisError = (code) => () => ({ error: { code, message: 'hidden', details: ['hidden'] } });
for (const [name, reply, expected] of [
  ['a refused path', failure(404), /changed: HTTP 404/],
  ['a redirection, not followed', failure(302), /changed: HTTP 302/],
  ['an answer that is not JSON', () => '<html>hidden</html>', /changed: not JSON/],
  ['an ArcGIS refusal', arcgisError(499), /changed: ArcGIS error 499/],
  ['an ArcGIS failure', arcgisError(500), /changed: ArcGIS error 500/],
  ['an ArcGIS error with a text as code', arcgisError('hidden'), /changed: ArcGIS error, unusual code$/m],
  ['an ArcGIS error with a large code', arcgisError(1234567), /changed: ArcGIS error, unusual code$/m],
  ['a huge answer', () => ' '.repeat(6 << 20), /changed: too large/],
]) {
  test(`${name} opens an issue`, async (t) => {
    const { status, output, calls } = await run(t, { portal: { layer: reply } });
    assert.equal(status, 1);
    assert.match(output, expected);
    assert.equal(calls.length, 2);
  });
}
for (const [name, reply, expected, preload] of [
  ['a broken connection', (response) => void response.destroy(), /unavailable: no answer/],
  ['a silent server', () => undefined, /unavailable: no answer/, [hastened]],
  ['a server failure', failure(503), /unavailable: HTTP 503/],
  ['a request limit', failure(429), /unavailable: HTTP 429/],
]) {
  test(`${name} only gives a warning, unless nothing else answers`, async (t) => {
    const portal = { layer: reply };
    const some = await run(t, { specs: [live('layer'), live('error')], portal, preload });
    assert.equal(some.status, 0, some.output);
    assert.match(some.output, /^::warning::/m);
    const none = await run(t, { specs: [live('layer'), live('layer')], portal, preload });
    assert.equal(none.status, 1);
    assert.match(none.output, /^::error::/m);
    for (const { output, written, calls } of [some, none]) {
      assert.match(output, expected);
      assert.match(written, expected);
      assert.equal(calls.length, 0);
    }
  });
}
test('asks once more after an ArcGIS error, which can be passing', async (t) => {
  const replies = [arcgisError(500), () => answer('layer')];
  const { status, output, seen } = await run(t, { portal: { layer: () => replies.shift()() } });
  assert.equal(status, 0, output);
  assert.equal(seen.length, 2);
});
test('the recorded error is only matched by the same code', async (t) => {
  const { status, output, seen } = await run(t, {
    specs: [live('error')],
    portal: { error: arcgisError(500) },
  });
  assert.equal(status, 1);
  assert.match(output, /1\. error: changed: ArcGIS error 500/);
  assert.equal(seen.length, 2);
});

test('without its secrets, says so and succeeds', async (t) => {
  for (const missing of ['NIGHTLY_PORTAL_URL', 'NIGHTLY_REQUESTS']) {
    const { status, written, seen, calls } = await run(t, { env: { [missing]: '' } });
    assert.equal(status, 0);
    assert.match(written, /Nothing was checked.*NIGHTLY_PORTAL_URL.*NIGHTLY_REQUESTS/);
    assert.deepEqual([seen, calls], [[], []]);
  }
});
test('refuses unusable secrets without quoting them, before any request', async (t) => {
  const valid = live('layer');
  const query = live('page-1');
  for (const [why, options] of [
    ['malformed', { env: { NIGHTLY_REQUESTS: '[{"name":"hidden",' } }],
    ['empty', { specs: [] }],
    ['too many', { specs: Array(11).fill(valid) }],
    ['unknown recording', { specs: [valid, { ...valid, name: 'hidden' }] }],
    ['a recording that is not a query', { specs: [{ ...valid, name: 'print' }] }],
    ['not a GET', { specs: [{ ...valid, method: 'POST' }] }],
    ['a query in the path', { specs: [{ ...valid, path: `${layerPath}?f=json` }] }],
    ['another operation', { specs: [{ ...valid, path: `${layerPath}/hidden` }] }],
    ['another service', { specs: [{ ...valid, path: '/rest/services/hidden/GPServer/hidden/execute' }] }],
    ['another host', { specs: [{ ...valid, path: `http://hidden.invalid${layerPath}` }] }],
    ['another host without scheme', { specs: [{ ...valid, path: `/${layerPath}` }] }],
    ['a token', { specs: [{ ...valid, params: { f: 'json', Token: 'hidden' } }] }],
    ['a code', { specs: [{ ...valid, params: { f: 'json', code: 'hidden-1' } }] }],
    ['a query for every row', { specs: [{ ...query, params: { f: 'json', where: '1=1' } }] }],
    ['a query without parameters', { specs: [{ ...query, params: undefined }] }],
    ['not an address', { env: { NIGHTLY_PORTAL_URL: 'hidden' } }],
    ['another protocol', { env: { NIGHTLY_PORTAL_URL: 'ftp://hidden.invalid' } }],
    ['credentials', { env: { NIGHTLY_PORTAL_URL: 'https://hidden:hidden@hidden.invalid' } }],
  ]) {
    const { status, output, seen, calls } = await run(t, options);
    assert.equal(status, 1, why);
    assert.match(output, /NIGHTLY_PORTAL_URL or NIGHTLY_REQUESTS is not usable/, why);
    assert.deepEqual([seen, calls], [[], []], why);
  }
});
