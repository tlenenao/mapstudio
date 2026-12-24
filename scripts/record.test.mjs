import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const script = resolve(import.meta.dirname, 'record.mjs');
const offline = resolve(import.meta.dirname, 'offline.mjs');

async function run(args, env = {}) {
  const { RECORD_PORTAL_URL: _, RECORD_HOSTS: _hosts, RECORD_ALLOWED_HOSTS: _allowed, ...base } = process.env;
  const child = spawn(process.execPath, [script, ...args], {
    env: { ...base, NODE_OPTIONS: `--import=${pathToFileURL(offline)}`, ...env },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
  const [status] = await once(child, 'close');
  return { status, output };
}
// A local server stands for the portal.
async function serve(t, answer) {
  const server = createServer(answer).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `127.0.0.1:${server.address().port}`;
}
function files(requests) {
  const cwd = mkdtempSync(join(tmpdir(), 'record-'));
  writeFileSync(join(cwd, 'requests.json'), JSON.stringify(requests));
  return [join(cwd, 'requests.json'), join(cwd, 'out')];
}

test('records one request at a time, under its own name, without the host', async (t) => {
  let active = 0;
  let most = 0;
  const seen = [];
  const host = await serve(t, async (request, response) => {
    most = Math.max(most, ++active);
    seen.push([request.method, request.url, request.headers['user-agent']]);
    await setTimeout(20);
    active--;
    response.end(`http://${host}/next`);
  });
  const [list, out] = files([
    { name: 'a', path: '/a', params: { x: '1' } },
    { name: 'b', path: '/b', method: 'POST', params: { x: '1' } },
  ]);
  const { status, output } = await run([list, out], { RECORD_PORTAL_URL: `http://${host}/portal` });
  assert.equal(status, 0, output);
  assert.equal(most, 1);
  assert.deepEqual(seen, [
    ['GET', '/a?x=1', 'mapstudio-recorder'],
    ['POST', '/b', 'mapstudio-recorder'],
  ]);
  const texts = readdirSync(out).map((file) => readFileSync(join(out, file), 'utf8'));
  assert.equal(texts.length, 2);
  for (const text of texts) {
    assert.doesNotMatch(text, /127\.0\.0\.1/);
    assert.match(text, /portal\.example\/next/);
  }
});
test('declares other hosts and allows public ones', async (t) => {
  const host = await serve(t, (_, response) => response.end('https://maps.real.test/x http://www.w3.org/'));
  const [list, out] = files([{ name: 'self', path: '/self' }]);
  const env = { RECORD_PORTAL_URL: `http://${host}`, RECORD_HOSTS: 'maps.real.test=server.example' };
  const refused = await run([list, out], env);
  assert.equal(refused.status, 1);
  assert.match(refused.output, /self: .*undeclared host/);
  const { status, output } = await run([list, out], { ...env, RECORD_ALLOWED_HOSTS: 'www.w3.org' });
  assert.equal(status, 0, output);
  const text = readFileSync(join(out, readdirSync(out)[0]), 'utf8');
  assert.equal(JSON.parse(text).body, 'https://server.example/x http://www.w3.org/');
});
test('refuses a declared host without a replacement, without quoting it', async () => {
  const [list, out] = files([]);
  const env = { RECORD_PORTAL_URL: 'https://gis.example.org', RECORD_HOSTS: 'maps.real.test' };
  const { status, output } = await run([list, out], env);
  assert.equal(status, 1);
  assert.match(output, /RECORD_HOSTS/);
  assert.doesNotMatch(output, /real\.test/);
});
test('ignores the spaces around a declaration, and refuses what would declare nothing', async (t) => {
  const host = await serve(t, (_, response) => response.end('https://maps.real.test/x'));
  const [list, out] = files([{ name: 'self', path: '/self' }]);
  const record = (hosts) => run([list, out], { RECORD_PORTAL_URL: `http://${host}`, RECORD_HOSTS: hosts });
  const accepted = await record(' maps.real.test=server.example , tiles.real.test:6443=tiles.example ');
  assert.equal(accepted.status, 0, accepted.output);
  for (const refused of [
    'https://maps.real.test=server.example',
    'maps.real.test/x=server.example',
    'maps.real.test =server.example',
    'Maps.real.test=server.example',
    'maps.real.test:443=server.example',
    'maps real.test=server.example',
    'maps.real.test=https://server.example',
    'maps.real.test=server.example,maps.real.test=tiles.example',
    `${host}=server.example,maps.real.test=server.example`,
  ]) {
    const { status, output } = await record(refused);
    assert.equal(status, 1, refused);
    assert.match(output, /RECORD_HOSTS/);
    assert.doesNotMatch(output, /real|127\.0/);
  }
});
test('refuses a malformed request file without quoting it', async () => {
  const [list, out] = files([]);
  writeFileSync(list, '[{"name":"hidden",');
  const { status, output } = await run([list, out], { RECORD_PORTAL_URL: 'https://gis.example.org' });
  assert.equal(status, 1);
  assert.match(output, /must be a JSON list/);
  assert.doesNotMatch(output, /hidden/);
});
test('refuses an address that is not http or https', async () => {
  const [list, out] = files([]);
  for (const address of ['file:///hidden', 'hidden']) {
    const { status, output } = await run([list, out], { RECORD_PORTAL_URL: address });
    assert.equal(status, 1);
    assert.match(output, /address must be http: or https:/);
    assert.doesNotMatch(output, /hidden/);
  }
});
test('the script cannot reach the network during the tests', async () => {
  const [list, out] = files([{ name: 'a', path: '/a' }]);
  const { status, output } = await run([list, out], { RECORD_PORTAL_URL: 'https://portal.invalid' });
  assert.equal(status, 1);
  assert.match(output, /tests must stay offline/);
});
test('a failure names the request, not the host', async (t) => {
  const host = await serve(t, (request) => request.socket.destroy());
  const [list, out] = files([{ name: 'broken', path: '/a' }]);
  const { status, output } = await run([list, out], { RECORD_PORTAL_URL: `http://${host}` });
  assert.equal(status, 1);
  assert.match(output, /broken/);
  assert.doesNotMatch(output, /127\.0\.0\.1/);
});
test('explains its use when the address or an argument is missing', async () => {
  for (const [args, env] of [
    [['a', 'b'], {}],
    [['a'], { RECORD_PORTAL_URL: 'https://gis.example.org' }],
  ]) {
    const { status, output } = await run(args, env);
    assert.equal(status, 2);
    assert.match(output, /RECORD_PORTAL_URL/);
  }
});
