import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { CLIENT, createOAuthServer, PORTAL } from '../packages/auth/src/testing/oauth-server.ts';
import { checkRealPortal } from './check-real-portal.mjs';

const APP = 'https://mapstudio.example';
const SERVER = 'https://server.example/arcgis';
const LAYER = `${SERVER}/rest/services/Workshop/Repairs/FeatureServer/0`;
const PRINT = `${SERVER}/rest/services/Print/GPServer/Export`;
const MAP = 'a'.repeat(32);
const ENV = { PORTAL_URL: PORTAL, OAUTH_CLIENT_ID: CLIENT, PUBLIC_URL: APP, TRUSTED_URLS: SERVER };
const parameters = (templates = ['A4 Portrait', 'MAP_ONLY']) => [
  { name: 'Web_Map_as_JSON' },
  { name: 'Format', choiceList: ['PDF', 'PNG32'] },
  { name: 'Layout_Template', choiceList: templates },
];
const good = {
  [`${PORTAL}/sharing/rest`]: { currentVersion: '2024.2' },
  [`${PORTAL}/sharing/rest/oauth2/authorize`]: '<html>Sign in</html>',
  [`${PORTAL}/sharing/rest/portals/self`]: {
    isPortal: true,
    enterpriseVersion: '11.5.0',
    helperServices: { printTask: { url: PRINT } },
  },
  [`${PORTAL}/sharing/rest/community/self`]: {
    username: 'demo',
    storageUsage: 2 ** 20,
    storageQuota: 2 ** 30,
  },
  [`${PORTAL}/sharing/rest/search`]: { results: [{ id: MAP }] },
  [`${PORTAL}/sharing/rest/content/items/${MAP}`]: { type: 'Web Map' },
  [`${PORTAL}/sharing/rest/content/items/${MAP}/data`]: { operationalLayers: [{ layers: [{ url: LAYER }] }] },
  [LAYER]: {
    capabilities: 'Query',
    objectIdField: 'OBJECTID',
    maxRecordCount: 2000,
    advancedQueryCapabilities: { supportsStatistics: true, supportsPagination: true },
  },
  [`${LAYER}/query`]: { count: 240 },
  [PRINT]: { executionType: 'esriExecutionTypeSynchronous', parameters: parameters() },
};
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'X-Esri-Authorization' };

/** The Portal, its server and the browser of the person. `closed`: open to anyone, by address. */
function world({ changes = {}, oauth = {}, cors = CORS, revokesAll = false, keepsAll = false } = {}) {
  const portal = createOAuthServer(oauth);
  const answers = { ...good, ...changes };
  const asked = [];
  const fetch = async (address, init = {}) => {
    const { origin, pathname } = new URL(address);
    const url = origin + pathname;
    const headers = new Headers(init.headers);
    const form = new URLSearchParams(init.body);
    const token = headers.get('x-esri-authorization')?.replace('Bearer ', '') ?? form.get('token');
    asked.push({ url, method: init.method ?? 'GET', token, address });
    if (init.redirect !== 'manual') throw new Error('it would follow a redirection');
    init.signal?.throwIfAborted();
    if (init.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (/\/oauth2\/(token|revokeToken)$/.test(url)) {
      const isRevoked = url.endsWith('revokeToken');
      if (isRevoked && keepsAll) return Response.json({ success: true });
      const response = await portal.fetch(url, {
        ...init,
        headers: {},
        signal: undefined,
        redirect: 'error',
      });
      if (isRevoked && revokesAll) portal.refreshTokens.clear();
      return new Response(response.body, { status: response.status, headers: cors });
    }
    const answer = answers[url];
    if (answer instanceof Error) throw answer;
    if (answer instanceof Response) return answer.clone();
    if (typeof answer === 'string') return new Response(answer);
    if (answer === undefined) return new Response('Not found', { status: 404 });
    const isOpen =
      !/\/(self|search|data|0|query|Export|a{32})$/.test(url) || url.startsWith('https://open.example');
    if (!isOpen && !portal.accessTokens.has(token))
      return Response.json({ error: { code: 499, message: `Token ${token} required` } }, { headers: cors });
    return Response.json(answer, { headers: cors });
  };
  return { portal, asked, fetch };
}
/** `wrap` changes the network. `passed` is null after an interruption. */
async function run({ env = {}, open, wrap = (fetch) => fetch, stop, ...options } = {}) {
  const { portal, asked, fetch } = world(options);
  const lines = [];
  const passed = await checkRealPortal(
    { ...ENV, ...env },
    {
      log: (line) => lines.push(line),
      fetch: wrap(fetch),
      open: async (request) => (open ? open(request, portal) : portal.authorize(request.address)),
      ...(stop && { signal: stop.signal }),
    },
  ).catch((error) => {
    if (!stop?.signal.aborted) throw error;
    return null;
  });
  const text = lines.join('\n');
  assert.doesNotMatch(text, /(access|refresh|code)-\d/, 'a secret is shown');
  return { passed, text, portal, asked };
}
const isPath = (address, path) => new URL(address).pathname.endsWith(path);
/** Changes the answers to `path`, from the one of rank `from` on, among those whose form has `grant`. */
const answering =
  (path, change, { grant = '', from = 1, to = Number.POSITIVE_INFINITY } = {}) =>
  (fetch) => {
    let rank = 0;
    return async (address, init) => {
      const isIt = isPath(address, path) && String(init?.body ?? '').includes(grant);
      if (!isIt || ++rank < from || rank > to) return fetch(address, init);
      return change(await fetch(address, init), init);
    };
  };

test('a good Portal passes, is only read, and no authorisation outlives the trial', async () => {
  const { passed, text, portal, asked } = await run();
  assert.equal(passed, true, text);
  for (const said of [
    /ok +Version : ArcGIS Enterprise 11\.5\.0/,
    /ok +Origine/,
    /1 Mo utilisés sur 1024 Mo/,
    /ok +Couche : .*avec jeton, 240 ligne.*statistiques oui, tri non, pages oui/,
    /ok +Impression : .*A4 Portrait, MAP_ONLY/,
    /ok +Durée d’un travail long : 130 minutes accordées/,
    /ok +Révocation de la première/,
    /ok +La seconde après la révocation/,
    /ÉCHEC 0, .*pas essayé 0/,
  ])
    assert.match(text, said);
  assert.equal(portal.refreshTokens.size, 0);
  const posted = asked.filter(({ method }) => method === 'POST').map(({ url }) => url);
  assert.deepEqual(
    [...new Set(posted)].sort(),
    [
      LAYER,
      `${LAYER}/query`,
      `${PORTAL}/sharing/rest/oauth2/revokeToken`,
      `${PORTAL}/sharing/rest/oauth2/token`,
    ].sort(),
  );
  // Never in an address, which journals keep.
  for (const { address } of asked) assert.doesNotMatch(address, /(access|refresh|code)-\d/);
});

const refused = (code) => ({ error: { code, message: 'refused' } });
const json = (body, init) => Response.json(body, init);
const page = (error) => ({
  [`${PORTAL}/sharing/rest/oauth2/authorize`]: `<script>{"error_description":"${error}"}</script>`,
});
const failure = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
const AT = { rest: `${PORTAL}/sharing/rest`, self: `${PORTAL}/sharing/rest/portals/self` };
for (const [name, options, said] of [
  [
    'an unknown certificate',
    { changes: { [AT.rest]: failure('SELF_SIGNED_CERT_IN_CHAIN') } },
    /ÉCHEC +Portal : .*certificat[\s\S]*--use-system-ca/,
  ],
  [
    'an unknown host',
    { changes: { [AT.rest]: failure('ENOTFOUND') } },
    /ÉCHEC +Portal : ce nom de serveur est inconnu/,
  ],
  [
    'a redirection',
    {
      changes: { [AT.rest]: new Response(null, { status: 302, headers: { location: 'https://x.example' } }) },
    },
    /ÉCHEC +Portal : .*autre adresse/,
  ],
  [
    'a Windows session before ArcGIS',
    { changes: { [AT.rest]: json({}, { status: 401, headers: { 'www-authenticate': 'Negotiate' } }) } },
    /ÉCHEC +Portal : .*session Windows/,
  ],
  [
    'a page in place of the Portal',
    { changes: { [AT.rest]: '<html>' } },
    /ÉCHEC +Portal : la réponse n’est pas/,
  ],
  [
    'another origin allowed',
    { cors: { ...CORS, 'access-control-allow-origin': 'https://x.example' } },
    /ÉCHEC +Origine[\s\S]*ajouter https:\/\/mapstudio\.example/,
  ],
  [
    'the header of the token refused',
    { cors: { 'access-control-allow-origin': APP } },
    /ÉCHEC +Origine : l’en-tête/,
  ],
  [
    'an unknown application',
    { changes: page('Invalid client_id') },
    /ÉCHEC +Connexion 1 .*ne connaît pas[\s\S]*OAUTH_CLIENT_ID/,
  ],
  [
    'an address of return that is not registered',
    { changes: page('Invalid redirect_uri') },
    /ÉCHEC +Connexion 1 [\s\S]*https:\/\/mapstudio\.example\/auth\/callback/,
  ],
  ['a person who refuses', { oauth: { failure: 'denied' } }, /ÉCHEC +Connexion 1 .*refusée ou annulée/],
  [
    'an answer to another request',
    { open: async () => `${APP}/auth/callback?state=x&code=y` },
    /ÉCHEC +Connexion 1 .*pas été reçu/,
  ],
  ['no answer', { open: async () => '' }, /ÉCHEC +Connexion 1 .*pas été reçu/],
  [
    'a short authorisation',
    { oauth: { maxMinutes: 60 } },
    /ÉCHEC +Durée d’un travail long : .*60 minutes[\s\S]*maxTokenExpirationMinutes/,
  ],
  [
    'a revocation that ends everything',
    { revokesAll: true },
    /ÉCHEC +La seconde après la révocation : elle est tombée/,
  ],
  [
    'a revocation without effect',
    { keepsAll: true },
    /ÉCHEC +Révocation de la première : elle fonctionne encore/,
  ],
  [
    'an older version',
    { changes: { [AT.self]: { ...good[AT.self], enterpriseVersion: '11.3.0' } } },
    /à savoir +Version : MapStudio vise la 11\.5/,
  ],
  [
    'no print service',
    { changes: { [AT.self]: { isPortal: true, enterpriseVersion: '11.5.0' } } },
    /ÉCHEC +Impression : l’organisation n’a pas/,
  ],
  [
    'no MAP_ONLY',
    { changes: { [PRINT]: { parameters: parameters(['A4']) } } },
    /ÉCHEC +Impression : le modèle MAP_ONLY .*A4/,
  ],
  [
    'a layer without queries',
    { changes: { [LAYER]: { ...good[LAYER], capabilities: 'Map' } } },
    /ÉCHEC +Couche : .*requêtes/,
  ],
  ['a layer that is not shared', { changes: { [LAYER]: refused(403) } }, /ÉCHEC +Couche : accès refusé/],
  [
    'no web map',
    { changes: { [`${AT.rest}/search`]: { results: [] } } },
    /pas essayé +Carte web[\s\S]*pas essayé +Couche/,
  ],
  ['a setting that is missing', { env: { OAUTH_CLIENT_ID: '' } }, /ÉCHEC +Réglages : .*OAUTH_CLIENT_ID/],
  [
    'a Portal without https',
    { env: { PORTAL_URL: 'http://portal.example' } },
    /ÉCHEC +Réglages : .*PORTAL_URL/,
  ],
])
  test(name, async () => {
    const { passed, text, portal } = await run(options);
    assert.match(text, said);
    assert.match(text, /Bilan : /);
    // An older version is only told.
    assert.equal(passed, name === 'an older version', text);
    if (!options.keepsAll) assert.equal(portal.refreshTokens.size, 0, 'an authorisation is left');
  });

test('the token only goes to the servers of the lists', async () => {
  const OPEN = 'https://open.example/arcgis/rest/services/Open/FeatureServer/0';
  const changes = { [OPEN]: good[LAYER], [`${OPEN}/query`]: { count: 3 } };
  const unknown = await run({ env: { LAYER_URL: OPEN }, changes });
  assert.match(unknown.text, /ÉCHEC +Couche : .*aucune liste/);
  assert.equal(
    unknown.asked.some(({ url }) => url.startsWith(OPEN)),
    false,
  );
  const known = await run({ env: { LAYER_URL: OPEN, PUBLIC_URLS: 'https://open.example/arcgis' }, changes });
  assert.match(known.text, /ok +Couche : se lit sans jeton, 3 ligne/);
  const helperServices = { printTask: { url: 'https://open.example/arcgis/Export' } };
  const print = await run({ changes: { ...changes, [AT.self]: { ...good[AT.self], helperServices } } });
  assert.match(print.text, /ÉCHEC +Impression : .*sous TRUSTED_URLS/);
  for (const { asked } of [unknown, known, print])
    for (const { url, token } of asked) if (url.startsWith('https://open.example')) assert.equal(token, null);
});

test('a web map with a hidden slash is not under a list', async () => {
  const layers = [{ url: `${SERVER}/x%2f..%2f../open/FeatureServer/0` }];
  const { text, asked } = await run({
    changes: { [`${AT.rest}/content/items/${MAP}/data`]: { operationalLayers: layers } },
  });
  assert.match(text, /à savoir +Carte web : ces serveurs ne sont dans aucune liste/);
  assert.equal(
    asked.some(({ url }) => url.includes('%2f')),
    false,
  );
});

test('with MapStudio installed, both returns use the page that keeps the address', async () => {
  const paths = [];
  const { portal, fetch } = world({ changes: { [`${APP}/health`]: json({ status: 'ok' }) } });
  const lines = [];
  const open = async ({ address, redirectUri }) => {
    paths.push(new URL(redirectUri).pathname);
    return portal.authorize(address);
  };
  assert.equal(await checkRealPortal(ENV, { log: (line) => lines.push(line), fetch, open }), false);
  assert.deepEqual(paths, ['/api/jobs/return', '/api/jobs/return']);
  assert.match(lines.join('\n'), /pas essayé +Adresse de retour \/auth\/callback/);
});

const cut = () =>
  new Response(new ReadableStream({ start: (body) => body.error(new TypeError('terminated')) }), {
    headers: CORS,
  });
const without =
  (...names) =>
  async (response) => {
    const body = await response.json();
    for (const name of names) delete body[name];
    return json(body, { headers: CORS });
  };
for (const [name, options, said] of [
  [
    'tokens without the name of the person, which the application refuses',
    { wrap: answering('/token', without('username'), { grant: 'code_verifier' }) },
    /ÉCHEC +Connexion 1 .*nom[\s\S]*Que faire/,
  ],
  [
    'tokens without their duration, which the application refuses',
    { wrap: answering('/token', without('expires_in'), { grant: 'code_verifier' }) },
    /ÉCHEC +Connexion 1 .*durée[\s\S]*Que faire/,
  ],
  [
    'a preflight refused, with the right headers',
    {
      wrap: (fetch) => async (address, init) =>
        init?.method === 'OPTIONS'
          ? new Response(null, { status: 403, headers: CORS })
          : fetch(address, init),
    },
    /ÉCHEC +Origine : .*OPTIONS.*403[\s\S]*Que faire/,
  ],
  ...[
    ['Portal', '/portals/self', 'Origine'],
    ['print service', '/GPServer/Export', 'Impression'],
  ].map(([who, path, line]) => [
    `a reading of the ${who} that a page may not see`,
    {
      wrap: (fetch) => async (address, init) => {
        const answer = await fetch(address, init);
        return init?.method === 'OPTIONS' || !isPath(address, path) ? answer : new Response(answer.body);
      },
    },
    new RegExp(`ÉCHEC +${line} : .*\\(CORS\\)`),
  ]),
  [
    'a sign-in page that stops in the middle',
    { wrap: answering('/authorize', cut) },
    /ÉCHEC +Connexion 1 .*arrêtée au milieu[\s\S]*Que faire : .*recommencer/,
  ],
  [
    'a Portal that breaks down at the last step',
    {
      wrap: answering('/token', () => json(refused(503)), { grant: 'grant_type=refresh', from: 4 }),
    },
    /ÉCHEC +La seconde après la révocation : .*panne \(code 503\)[\s\S]*recommencer/,
  ],
  [
    'another account at the second address',
    {
      open: ({ name, address }, portal) => {
        if (name === 'second') portal.options.username = 'other';
        return portal.authorize(address);
      },
    },
    /ÉCHEC +Connexion 2 .*même compte/,
  ],
  [
    'a layer beside the folder of the list',
    { env: { LAYER_URL: LAYER.replace('/arcgis/', '/arcgis2/') } },
    /ÉCHEC +Couche : .*aucune liste/,
  ],
  [
    'a layer with a hidden slash',
    { env: { LAYER_URL: LAYER.replace('/Workshop/', '/%2f../') } },
    /ÉCHEC +Couche/,
  ],
  [
    'a layer that sends elsewhere',
    { changes: { [LAYER]: new Response(null, { status: 307, headers: { location: 'https://x.example' } }) } },
    /ÉCHEC +Couche : .*autre adresse/,
  ],
])
  test(name, async () => {
    const { passed, text, portal, asked } = await run(options);
    assert.match(text, said);
    assert.equal(passed, false);
    assert.equal(portal.refreshTokens.size, 0, 'an authorisation is left');
    assert.equal(
      asked.some(({ url }) => /arcgis2|%2f|x\.example/.test(url)),
      false,
    );
  });

test('a token that the Portal repeats is not shown', async () => {
  // `run` looks for it.
  const change = async (answer, init) => {
    const body = await answer.json();
    const token = new Headers(init.headers).get('x-esri-authorization');
    return json(token ? { ...body, enterpriseVersion: `11.5 ${token}` } : body, { headers: CORS });
  };
  const { text } = await run({ wrap: answering('/portals/self', change) });
  assert.match(text, /ok +Version : .*\(retiré\)/);
});

test('waits as long as the application, then says it', async (t) => {
  const delays = [];
  t.mock.method(AbortSignal, 'timeout', (delay) => {
    delays.push(delay);
    return AbortSignal.abort(new DOMException('late', 'TimeoutError'));
  });
  const { text } = await run();
  assert.match(text, /ÉCHEC +Portal : pas de réponse en 10 secondes/);
  assert.deepEqual(delays, [10_000]);
});

for (const rotation of ['soft', 'strict'])
  test(`refresh tokens that change (${rotation}) are all closed`, async () => {
    const { passed, text, portal } = await run({ oauth: { rotation } });
    assert.equal(passed, true, text);
    assert.match(text, /rafraîchissement changé/);
    assert.equal(portal.refreshTokens.size, 0);
  });

for (const [name, grant] of [
  ['the exchange of the code', 'code_verifier'],
  ['a renewal', 'grant_type=refresh'],
])
  for (const rotation of ['none', 'strict']) {
    test(`interrupted during ${name} (${rotation}), closes what the Portal gave`, async () => {
      const stop = new AbortController();
      const wrap = (fetch) => async (address, init) => {
        const answer = await fetch(address, init);
        if (String(init?.body).includes(grant)) {
          stop.abort();
          init.signal.throwIfAborted();
        }
        return answer;
      };
      const { passed, text, portal } = await run({ stop, wrap, oauth: { rotation } });
      assert.equal(passed, null);
      assert.equal(portal.refreshTokens.size, 0);
      assert.doesNotMatch(text, /perdue/);
    });
    for (const [how, lose] of [
      [
        'late',
        () => {
          throw new DOMException('late', 'TimeoutError');
        },
      ],
      ['cut', cut],
    ])
      test(`an answer ${how} during ${name} (${rotation}) is told, with what to do`, async () => {
        const { text } = await run({
          oauth: { rotation },
          wrap: answering('/token', lose, { grant, to: 1 }),
        });
        assert.match(text, /à savoir +Fin : .*perdue.*peut-être[\s\S]*Que faire : .*Portal/);
      });
  }
test('a refusal of the Portal leaves nothing to close', async () => {
  const wrap = answering('/token', () => json(refused(400)), { grant: 'code_verifier' });
  assert.doesNotMatch((await run({ wrap })).text, /Fin :/);
});

test('a revocation that the Portal refuses is said as such', async () => {
  const { passed, text } = await run({ wrap: answering('/revokeToken', () => json({ success: false })) });
  assert.equal(passed, false);
  assert.match(text, /ÉCHEC +Révocation de la première : le Portal .*refus[\s\S]*Que faire/);
  assert.match(text, /à savoir +Fin : .*pas pu être fermée[\s\S]*Que faire/);
});

/** The command itself, with a browser that follows the addresses it shows. `revoking` delays each revocation. */
async function command(t, visit, isTaken = false, revoking = async () => {}) {
  const { portal, fetch } = world();
  const server = createServer(async (request, response) => {
    const chunks = await request.toArray();
    const { url, method, headers } = request;
    if (url.endsWith('/revokeToken')) await revoking(child);
    // The browser sends its origin: without it, the headers of a real server are not proved.
    assert.match(headers.origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
    const body = chunks.length > 0 ? Buffer.concat(chunks).toString() : undefined;
    const token = headers['x-esri-authorization'];
    const init = {
      method,
      redirect: 'manual',
      ...(body && { body }),
      headers: token ? { 'x-esri-authorization': token } : {},
    };
    const answer = await fetch(new URL(url, PORTAL).href, init);
    response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
  }).listen(0, '127.0.0.1');
  const free = createServer((_, response) => response.writeHead(404).end()).listen(0, '127.0.0.1');
  await Promise.all([once(server, 'listening'), once(free, 'listening')]);
  const app = `http://127.0.0.1:${free.address().port}`;
  if (!isTaken) {
    free.close();
    await once(free, 'close');
  }
  const origin = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath, [join(import.meta.dirname, 'check-real-portal.mjs')], {
    env: {
      ...process.env,
      ...{ OAUTH_CLIENT_ID: CLIENT, PORTAL_URL: PORTAL.replace('https://portal.example', origin) },
      // Without any other server: this test has no network.
      ...{ PUBLIC_URL: app, TRUSTED_URLS: '', PUBLIC_URLS: '', LAYER_URL: '', PRINT_URL: '', WEB_MAP_ID: '' },
    },
  });
  t.after(() => {
    child.kill();
    server.close();
    free.close();
  });
  let text = '';
  let seen = 0;
  child.stderr.on('data', (chunk) => {
    text += chunk;
  });
  child.stdout.on('data', (chunk) => {
    text += chunk;
    const addresses = text.match(/^http\S+authorize\S+(?=\n)/gm) ?? [];
    for (const address of addresses.slice(seen)) {
      seen++;
      visit({ child, app, back: () => portal.authorize(address.replace(origin, 'https://portal.example')) });
    }
  });
  const [code] = await once(child, 'close');
  return { code, text, portal };
}

test('the command receives the answer of the browser on this machine', async (t) => {
  const { code, text, portal } = await command(t, async ({ app, back }) => {
    const address = back();
    // Another page cannot answer in its place.
    assert.equal((await globalThis.fetch(`${app}/auth/callback?state=x&code=y`)).status, 404);
    assert.equal((await globalThis.fetch(address)).status, 200);
  });
  assert.match(text, /ok +Révocation de la première[\s\S]*ok +La seconde après la révocation/);
  assert.doesNotMatch(text, /(access|refresh)-\d/);
  // The layer and the print service are on a server that is not in the settings.
  assert.equal(code, 1);
  assert.equal(portal.refreshTokens.size, 0);
});

test('elsewhere, the person pastes the address where the browser came back', async (t) => {
  const { text, portal } = await command(t, ({ child, back }) => child.stdin.write(`${back()}\n`), true);
  assert.match(text, /collez-la ici[\s\S]*ok +La seconde après la révocation/);
  assert.equal(portal.refreshTokens.size, 0);
});

test('a blank line is not an answer', async (t) => {
  const { text, portal } = await command(t, ({ child, back }) => child.stdin.write(`\n${back()}\n`), true);
  // Twice: the first question must not listen to the second one.
  assert.match(text, /Rien n’a été collé[\s\S]*ok +Connexion 1[\s\S]*Rien n’a été collé[\s\S]*Bilan/);
  assert.equal(portal.refreshTokens.size, 0);
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  test(`stopped by ${signal}, even twice, the command still closes what it opened`, async (t) => {
    let visits = 0;
    const visit = async ({ child, back }) => {
      if (visits++ === 0) await globalThis.fetch(back());
      else child.kill(signal);
    };
    // The second one, while the Portal has not answered yet.
    const revoking = async (child) => {
      child.kill(signal);
      await setTimeout(100);
    };
    const { code, text, portal } = await command(t, visit, false, revoking);
    assert.match(text, /Interruption reçue[\s\S]*Essai interrompu/);
    assert.equal(code, 1);
    assert.equal(visits, 2);
    assert.equal(portal.refreshTokens.size, 0);
  });
test('the terminal closed, the command still closes what it opened', async (t) => {
  let visits = 0;
  const { portal } = await command(t, async ({ child, back }) => {
    if (visits++ === 0) return void (await globalThis.fetch(back()));
    child.stdout.destroy();
    child.stderr.destroy();
    child.kill('SIGHUP');
  });
  assert.equal(portal.refreshTokens.size, 0);
});
