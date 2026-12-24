import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publish } from './publish-images.mjs';

const tag = 'a'.repeat(40);
const isPrivate = (name) => ({ status: 200, body: { name, visibility: 'private' } });
const answers = (visibility, extra) => (name) => ({ status: 200, body: { name, visibility, ...extra } });
const status = (code) => () => ({ status: code, body: {} });
const linkedTo = (repository) => answers('private', { repository });

// Each package answers with its list in order, then keeps repeating the last answer.
async function run({ server = [isPrivate], render = [isPrivate], failing = () => false, ...options } = {}) {
  const script = { 'mapstudio-server': [...server], 'mapstudio-render': [...render] };
  const calls = [];
  const requests = [];
  const result = await publish({
    services: ['server', 'render'],
    registry: 'registry.example/owner',
    packagesApi: 'https://api.example/packages',
    user: 'someone',
    token: 'not-a-real-token',
    tag,
    fetch: async (url, { headers }) => {
      requests.push({ url, headers });
      const name = url.split('/').at(-1);
      const answer = script[name].length > 1 ? script[name].shift() : script[name][0];
      const { status, body } = answer(name);
      return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status });
    },
    docker: (args, input) => {
      const call = args.join(' ');
      calls.push(call);
      assert.ok(!call.includes('not-a-real-token'), 'token on a command line');
      if (args[0] === 'login') assert.equal(input, 'not-a-real-token');
      if (failing(call)) throw new Error('docker failed');
      if (args[0] === 'compose') return `container-${args.at(-1)}`;
      if (args[0] === 'inspect') return `sha256:${args.at(-1)}`;
      return '';
    },
    ...options,
  });
  const pushes = calls.filter((call) => call.startsWith('push '));
  return { ...result, calls, requests, pushes, real: pushes.filter((call) => !call.endsWith(':probe')) };
}
const real = [
  `push registry.example/owner/mapstudio-server:${tag}`,
  `push registry.example/owner/mapstudio-render:${tag}`,
];

test('pushes the images of the tested containers, under the commit only, when every package is private', async () => {
  const { calls, pushes, requests, failed, lines } = await run();
  assert.equal(failed, false);
  assert.deepEqual(pushes, real);
  assert.ok(calls.includes(`tag sha256:container-server registry.example/owner/mapstudio-server:${tag}`));
  assert.ok(calls.includes(`tag sha256:container-render registry.example/owner/mapstudio-render:${tag}`));
  assert.equal(requests.length, 4, 'each package is checked before and after');
  assert.equal(requests[0].url, 'https://api.example/packages/mapstudio-server');
  assert.equal(requests[0].headers.authorization, 'Bearer not-a-real-token');
  assert.match(lines.join('\n'), /Published/);
});

const closed = {
  public: answers('public'),
  internal: answers('internal'),
  'without visibility': answers(undefined),
  'of another name': () => ({ status: 200, body: { name: 'other', visibility: 'private' } }),
  'private but linked to a public repository': linkedTo({ private: false }),
  'private but linked to a repository of unknown visibility': linkedTo({}),
  'refused with 401': status(401),
  'refused with 403': status(403),
  'failing with 500': status(500),
  'not JSON': () => ({ status: 200 }),
  null: () => ({ status: 200, body: null }),
  unreachable: () => {
    throw new TypeError('fetch failed');
  },
};
for (const [label, answer] of Object.entries(closed)) {
  test(`pushes nothing and stays green when one package is ${label}`, async () => {
    const { pushes, failed, lines } = await run({ render: [answer] });
    assert.deepEqual(pushes, []);
    assert.equal(failed, false);
    assert.match(lines.join('\n'), /Nothing was published/);
    assert.match(lines.join('\n'), /mapstudio-render/);
  });
}

test('accepts a private package linked to a private repository', async () => {
  assert.deepEqual((await run({ render: [linkedTo({ private: true })] })).pushes, real);
});

test('creates a missing package with an empty probe, then checks it', async () => {
  const { calls, pushes, failed } = await run({ server: [status(404), isPrivate] });
  const probe = 'registry.example/owner/mapstudio-server:probe';
  assert.ok(calls.includes(`import - ${probe}`));
  assert.deepEqual(pushes, [`push ${probe}`, ...real]);
  assert.equal(failed, false);
});

test('pushes no real image when the created package is public, or still not found', async () => {
  for (const after of [answers('public'), status(404)]) {
    const result = await run({ server: [status(404), after] });
    assert.equal(result.pushes.length, 1);
    assert.deepEqual(result.real, []);
    assert.equal(result.failed, false);
  }
});

test('stays green when the package cannot be created', async () => {
  for (const command of ['login', 'import', 'push']) {
    const result = await run({ server: [status(404)], failing: (call) => call.startsWith(command) });
    assert.deepEqual(result.real, []);
    assert.equal(result.failed, false);
  }
});

test('fails when a push to a confirmed private package fails, and still checks visibility', async () => {
  const result = await run({ failing: (call) => call === real[1] });
  assert.equal(result.failed, true);
  assert.equal(result.requests.length, 4);
});

test('fails when a package is no longer confirmed private after the push', async () => {
  for (const after of [answers('public'), status(500)]) {
    const result = await run({ render: [isPrivate, after] });
    assert.equal(result.failed, true);
    assert.match(result.lines.join('\n'), /mapstudio-render.*after the push/);
  }
});

test('refuses a tag that is not a full commit SHA', async () => {
  for (const bad of ['latest', 'abc1234', undefined]) await assert.rejects(run({ tag: bad }), /commit SHA/);
});

test('logs out, whatever happened', async () => {
  assert.equal((await run()).calls.at(-1), 'logout registry.example');
  assert.equal((await run({ failing: (call) => call === real[0] })).calls.at(-1), 'logout registry.example');
});
