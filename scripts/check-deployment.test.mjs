import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { checkDeployment } from './check-deployment.mjs';

const POLICY = "default-src 'none'; script-src 'self'";
const HTML = 'text/html; charset=utf-8';
const page = `<link rel="icon" href="data:,"><link rel="stylesheet" href="/assets/a.css">
  <link rel="preload" href="/fonts/a.woff2?v=1&amp;w=2"><a href="https://elsewhere.example/">x</a>
  <script type="module" src="/assets/a.js"></script>`;
const good = {
  '/health': [200, 'application/json', '{"status":"ok","database":"ok","render":"ok"}'],
  '/': [200, HTML, page, { 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' }],
  '/api/settings': [401, 'application/json', '{"error":"unauthenticated"}'],
  '/assets/a.css': [200, 'text/css', ''],
  '/fonts/a.woff2?v=1&w=2': [200, 'font/woff2', ''],
  '/assets/a.js': [200, 'text/javascript', ''],
};

let server;
let asked;
afterEach(() => {
  server?.close();
  server = undefined;
});
// Like the service: any other address answers the page of the application.
async function serve(changes = {}) {
  const answers = { ...good, ...changes };
  asked = [];
  server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    assert.equal(request.headers['x-esri-authorization'], undefined);
    const answer = answers[request.url] ?? answers['/'];
    const [status, type, body, headers] = typeof answer === 'function' ? answer() : answer;
    response.writeHead(status, { 'content-type': type, ...headers }).end(body);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
async function run(changes, seconds = 0) {
  const lines = [];
  const passed = await checkDeployment(await serve(changes), { seconds, log: (line) => lines.push(line) });
  return { passed, text: lines.join('\n') };
}

test('a good deployment passes, and is only read', async () => {
  const { passed, text } = await run();
  assert.equal(passed, true, text);
  assert.doesNotMatch(text, /not ok|down/);
  assert.deepEqual(
    asked.sort(),
    Object.keys(good)
      .map((path) => `GET ${path}`)
      .sort(),
  );
});

const DOWN = [503, 'application/json', '{"status":"down","database":"down","render":"ok"}'];
const plain = { 'content-security-policy': POLICY };
for (const [name, changes, said] of [
  ['the database is down', { '/health': DOWN }, /not ok - .*database/],
  ['/health is not that of MapStudio', { '/health': [200, HTML, page] }, /not ok - \/health/],
  ['no security policy', { '/': [200, HTML, page] }, /not ok - .*content-security-policy/],
  [
    'a policy that forbids nothing',
    { '/': [200, HTML, page, { 'content-security-policy': 'default-src *' }] },
    /not ok - .*content-security-policy/,
  ],
  ['no nosniff', { '/': [200, HTML, page, plain] }, /not ok - .*x-content-type-options/],
  ['the home page fails', { '/': [502, HTML, ''] }, /not ok - .*502/],
  ['the home page has no script', { '/': [...good['/'].with(2, '<p>Welcome</p>')] }, /not ok - .*script/],
  ['the settings answer without a session', { '/api/settings': [200, 'application/json', '{}'] }, /200/],
  ['the settings lead elsewhere', { '/api/settings': [302, HTML, '', { location: '/' }] }, /302/],
  ['a file is missing', { '/assets/a.js': [404, 'text/plain', ''] }, /not ok - \/assets\/a\.js.*404/],
  [
    'the page of the application stands in for a missing file',
    { '/assets/a.css': good['/'] },
    /not ok - \/assets\/a\.css/,
  ],
]) {
  test(`fails, says why and recalls the way back: ${name}`, async () => {
    const { passed, text } = await run(changes);
    assert.equal(passed, false);
    assert.match(text, said);
    for (const step of [1, 2, 3, 4]) assert.match(text, new RegExp(`^  ${step}\\. `, 'm'));
  });
}

test('waits for a service that starts', async () => {
  let calls = 0;
  const { passed } = await run({ '/health': () => (++calls < 3 ? DOWN : good['/health']) }, 10);
  assert.equal(passed, true);
  assert.equal(calls, 3);
});

test('refuses an origin that is not safe, or not an origin, without asking it nor repeating it', async () => {
  for (const origin of [
    undefined,
    'mapstudio.example',
    'http://mapstudio.example',
    'http://localhost.example',
    'ftp://localhost',
    'https://someone:fake-secret@mapstudio.example',
    'https://mapstudio.example/folder',
    'https://mapstudio.example/?token=fake-secret',
  ]) {
    const lines = [];
    const fetched = () => assert.fail('asked');
    const options = { seconds: 0, log: (line) => lines.push(line), fetch: fetched };
    assert.equal(await checkDeployment(origin, options), false, origin);
    assert.doesNotMatch(lines.join('\n'), /fake-secret/);
  }
});

test('the command exits with 0, or 1', async () => {
  const command = (origin) =>
    new Promise((done) => {
      const script = join(import.meta.dirname, 'check-deployment.mjs');
      execFile(process.execPath, [script, origin], (error) => done(error?.code ?? 0));
    });
  assert.equal(await command(`${await serve()}/`), 0);
  assert.equal(await command('http://mapstudio.example'), 1);
});
