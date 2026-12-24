import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ADR, isAccepted, publish, QUESTIONS } from './publish-images.mjs';

const tag = 'a'.repeat(40);
const isPrivate = (name) => ({ status: 200, body: { name, visibility: 'private' } });
const answers = (visibility, extra) => (name) => ({ status: 200, body: { name, visibility, ...extra } });
const status = (code) => () => ({ status: code, body: {} });
const linkedTo = (repository) => answers('private', { repository });

// Each package answers with its list in order, then keeps repeating the last answer.
async function run({
  server = [isPrivate],
  render = [isPrivate],
  failing = () => false,
  labels = {},
  ...options
} = {}) {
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
    sdkAccepted: false,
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
      if (call.includes('.Config.Labels')) return labels[/server|render/.exec(call)[0]] ?? 'absent';
      if (args[0] === 'inspect') return `sha256:${args.at(-1)}`;
      return '';
    },
    ...options,
  });
  const pushes = calls.filter((call) => call.startsWith('push '));
  return { ...result, calls, requests, pushes };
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
  assert.equal(requests.length, 6, 'each package is checked first, just before its push, and after');
  assert.equal(requests[0].url, 'https://api.example/packages/mapstudio-server');
  assert.equal(requests[0].headers.authorization, 'Bearer not-a-real-token');
  assert.match(lines.join('\n'), /Published/);
});

const closed = {
  missing: status(404),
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
  test(`touches no registry and stays green when one package is ${label}`, async () => {
    const { calls, failed, lines } = await run({ render: [answer] });
    assert.deepEqual(calls, []);
    assert.equal(failed, false);
    assert.match(lines.join('\n'), /Nothing was published.*deploy\/README\.md/);
    assert.match(lines.join('\n'), /mapstudio-render/);
  });
}

test('accepts a private package linked to a private repository', async () => {
  assert.deepEqual((await run({ render: [linkedTo({ private: true })] })).pushes, real);
});

test('fails when a push to a confirmed private package fails, and still checks visibility', async () => {
  const result = await run({ failing: (call) => call === real[1] });
  assert.equal(result.failed, true);
  assert.equal(result.requests.length, 6);
});

test('fails when a package is no longer confirmed private after the push', async () => {
  for (const after of [answers('public'), status(500)]) {
    const result = await run({ render: [isPrivate, isPrivate, after] });
    assert.equal(result.failed, true);
    assert.match(result.lines.join('\n'), /mapstudio-render.*after the push/);
  }
});

test('does not push to a package that stopped being confirmed private just before its push', async () => {
  for (const after of [answers('public'), status(500)]) {
    const first = await run({ server: [isPrivate, after] });
    assert.deepEqual(first.pushes, []);
    assert.equal(first.failed, false, 'nothing was published');
    assert.match(first.lines.join('\n'), /mapstudio-server was not pushed/);

    const second = await run({ render: [isPrivate, after] });
    assert.deepEqual(second.pushes, [real[0]]);
    assert.equal(second.failed, true, 'only one of the two images was published');
    assert.match(second.lines.join('\n'), /mapstudio-render was not pushed/);
  }
});

test('refuses a tag that is not a full commit SHA', async () => {
  for (const bad of ['latest', 'abc1234', undefined]) await assert.rejects(run({ tag: bad }), /commit SHA/);
});

for (const service of ['server', 'render']) {
  for (const [label, value] of Object.entries({ included: 'included', missing: '', unknown: '<no value>' })) {
    test(`publishes nothing when the label of ${service} is ${label}`, async () => {
      const { calls, failed, lines } = await run({ labels: { [service]: value } });
      assert.equal(failed, true);
      assert.deepEqual(
        calls.filter((call) => /^(login|tag|push)/.test(call)),
        [],
      );
      assert.match(lines.join('\n'), new RegExp(`Nothing was published.*ADR-74.*mapstudio-${service}`, 's'));
    });
  }
}
test('publishes the maps once the decision on their rights is accepted', async () => {
  const { failed, pushes } = await run({ labels: { server: 'included' }, sdkAccepted: true });
  assert.equal(failed, false);
  assert.deepEqual(pushes, real);
});
const decision = { status: 'acceptée', publication: 'autorisée', answers: ['non', 'oui', 'oui, privée'] };
const adr = (changes) => {
  const { status, publication, answers } = { ...decision, ...changes };
  const rows = answers.map((answer, i) => `| Question ${i} ? | Parce que. | ${answer} |`).join('\n');
  return `# ADR-74\n\n- **Statut** : ${status}\n- **Publication du SDK** : ${publication}\n\n| Question | Pourquoi | Réponse |\n| --- | --- | --- |\n${rows}\n`;
};
test('opens the publication with every condition', () => {
  assert.equal(isAccepted(adr({})), true);
  assert.equal(isAccepted(adr({ status: 'acceptée ; réponse écrite' })), true);
});
for (const changes of [
  { status: 'proposée' },
  { status: 'proposée ; deviendra acceptée' },
  { status: 'non acceptée' },
  { publication: 'non autorisée' },
  { publication: 'autorisée sous réserve' },
  { publication: 'Autorisée' },
  { publication: '' },
  { answers: ['oui', 'oui', 'aucune'] },
  { answers: ['Aucune', 'oui', 'oui'] },
  { answers: ['oui', '', 'oui'] },
  { answers: ['oui', 'oui'] },
]) {
  test(`keeps the publication closed with ${JSON.stringify(changes)}`, () => {
    assert.equal(isAccepted(adr(changes)), false);
  });
}
test('keeps it closed without the line on the publication', () => {
  assert.equal(isAccepted(adr({}).replace(/^- .*Publication.*\n/m, '')), false);
});
test('finds each condition in the decision itself', () => {
  const text = readFileSync(ADR, 'utf8');
  assert.match(text, /^- \*\*Statut\*\* : (proposée|acceptée)/m);
  assert.match(text, /^- \*\*Publication du SDK\*\* : (non )?autorisée$/m);
  assert.equal(text.match(QUESTIONS).length, 3);
});
