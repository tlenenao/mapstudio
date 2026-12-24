// Checks a running composition from the outside:
//   docker compose -f deploy/compose.yaml up --detach && node scripts/smoke.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
const url = `http://127.0.0.1:${process.env.PORT ?? 21000}/health`;
const healthy = { status: 'ok', database: 'ok', render: 'ok' };
const services = ['server', 'render', 'database'];

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const compose = (...args) => docker('compose', '-f', resolve(root, 'deploy/compose.yaml'), ...args);
const run = (service, ...command) => compose('exec', '-T', service, ...command);
const containers = Object.fromEntries(services.map((name) => [name, compose('ps', '--quiet', name)]));
const inspect = (service, format) => docker('inspect', '--format', format, containers[service]);

async function check(label, body) {
  await body();
  console.log(`ok - ${label}`);
}

async function health() {
  const start = performance.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return { code: response.status, body: await response.json(), ms: performance.now() - start };
  } catch (error) {
    return { code: 0, body: String(error.cause ?? error), ms: performance.now() - start };
  }
}

async function waitForHealth(code, body) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const last = await health();
    if (last.code === code) {
      assert.deepEqual(last.body, body);
      return;
    }
    assert.ok(Date.now() < deadline, `no HTTP ${code} within 60 s, last answer: ${JSON.stringify(last)}`);
    await sleep(500);
  }
}

// Opens a real connection from inside the container; anything but "open" is the reason of the failure.
const probe = (service, host, port) =>
  run(
    service,
    'node',
    '-e',
    `const done = (result) => { console.log(result); process.exit(); };
     require('node:net').connect({ host: ${JSON.stringify(host)}, port: ${port} })
       .on('connect', () => done('open')).on('error', (error) => done(error.code ?? error.name));
     setTimeout(done, 3000, 'timeout');`,
  );

// Each target is also tried from the service: this proves that the target answers and that the probe works.
function assertRenderCannotReach(targets) {
  for (const [host, port] of targets) {
    assert.equal(probe('server', host, port), 'open', `control: the service must reach ${host}:${port}`);
    assert.notEqual(probe('render', host, port), 'open', `the renderer reaches ${host}:${port}`);
  }
}

await check('/health answers 200', () => waitForHealth(200, healthy));

await check('the renderer reaches the service', () => {
  assert.equal(probe('render', 'server', 21000), 'open');
});
await check('the renderer cannot reach the outside, by address or by name', () => {
  assertRenderCannotReach([
    ['1.1.1.1', 443],
    ['example.com', 443],
  ]);
});
await check('the renderer cannot reach the database', () => {
  const address = inspect('database', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}');
  assertRenderCannotReach([[address, 5432]]);
});
await check('the renderer cannot reach the host', async () => {
  const listener = createServer().listen(0, '0.0.0.0');
  await new Promise((ready) => listener.once('listening', ready));
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter(({ family, internal }) => family === 'IPv4' && !internal);
  assert.notEqual(addresses.length, 0);
  assertRenderCannotReach(addresses.map(({ address }) => [address, listener.address().port]));
  listener.close();
});

const processes = (service) =>
  docker('top', containers[service], '-eo', 'pid,uid,userns,args')
    .split('\n')
    .slice(1)
    .map((line) => {
      const [, uid, userns, ...args] = line.trim().split(/\s+/);
      return { uid: Number(uid), userns, args: args.join(' ') };
    });

for (const service of services) {
  await check(`${service}: no root process, no capability, read-only files`, () => {
    const list = processes(service);
    assert.notEqual(list.length, 0);
    for (const { uid, args } of list) assert.ok(uid > 0, `runs as ${uid}: ${args}`);
    const status = run(service, 'cat', '/proc/1/status');
    assert.match(status, /^CapBnd:\s0+$/m);
    assert.match(status, /^NoNewPrivs:\s1$/m);
    const write = run(service, 'sh', '-c', 'touch /var/tmp/probe 2>&1 || true');
    assert.match(write, /Read-only file system/);
  });
}
await check('Chromium runs inside its own sandbox', () => {
  const list = processes('render');
  const main = list.find(({ args }) => args.startsWith('node '));
  const chromium = list.filter(({ args }) => args.includes('--type='));
  assert.ok(main && chromium.length > 0, JSON.stringify(list));
  assert.ok(list.every(({ args }) => !args.includes('--no-sandbox')));
  assert.ok(
    chromium.some(({ userns }) => /^\d+$/.test(userns) && userns !== main.userns),
    `no Chromium process has its own user namespace: ${JSON.stringify(list)}`,
  );
});
await check('both images run the Node version of the repository', () => {
  const version = `v${readFileSync(resolve(root, '.nvmrc'), 'utf8').trim()}`;
  for (const service of ['server', 'render']) assert.equal(run(service, 'node', '--version'), version);
});

for (const dependency of ['database', 'render']) {
  await check(`/health answers 503 while ${dependency} is stopped, then 200`, async () => {
    compose('stop', dependency);
    assert.equal(inspect(dependency, '{{.State.ExitCode}}'), '0', 'the dependency must stop cleanly');
    const outage = await health();
    assert.deepEqual([outage.code, outage.body], [503, { ...healthy, status: 'down', [dependency]: 'down' }]);
    assert.ok(outage.ms < 3000, `answered in ${Math.round(outage.ms)} ms`);
    compose('start', dependency);
    await waitForHealth(200, healthy);
  });
}
await check('the service stops cleanly', () => {
  compose('stop', 'server');
  assert.equal(inspect('server', '{{.State.ExitCode}}'), '0');
});
