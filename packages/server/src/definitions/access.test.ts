import { createHash, randomUUID } from 'node:crypto';
import { type Access, DEFAULT_THEME } from '@mapstudio/core';
import { type KyselyPlugin, sql } from 'kysely';
import { beforeAll, expect, test } from 'vitest';
import { addEdition } from '../testing/bin.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakeGrants, seriesOf } from '../testing/jobs.ts';
import { config, fakePortal, retitle, startService, withImages } from '../testing/service.ts';
import { accessOf, reachable } from './access.ts';

const [EDITORS, READERS, OTHERS] = ['e'.repeat(32), 'f'.repeat(32), '0'.repeat(32)];
const ADMINS = config.adminGroupId as string;

// Who may do what. Whoever may not gets the answer of an infographic that does not exist.
// `admin`: publishes the catalogue, and has no other right on the work of someone else.
const PEOPLE = ['owner', 'editor', 'reader', 'stranger', 'admin'] as const;
type Kind = (typeof PEOPLE)[number];
const [yes, no] = [true, false];
//                                                               owner editor reader stranger admin
const MATRIX: Record<string, readonly [boolean, boolean, boolean, boolean, boolean]> = {
  'GET /api/definitions/:id': /*                              */ [yes, yes, yes, no, no],
  'PATCH /api/definitions/:id': /*                            */ [yes, yes, no, no, no],
  'DELETE /api/definitions/:id': /*                           */ [yes, no, no, no, no],
  'GET /api/definitions/:id/versions': /*                     */ [yes, yes, yes, no, no],
  'POST /api/definitions/:id/versions': /*                    */ [yes, yes, no, no, no],
  'GET /api/definitions/:id/versions/:version': /*            */ [yes, yes, yes, no, no],
  'POST /api/definitions/:id/versions/:version/restore': /*   */ [yes, yes, no, no, no],
  'PUT /api/definitions/:id/lock': /*                         */ [yes, yes, no, no, no],
  'DELETE /api/definitions/:id/lock': /*                      */ [yes, yes, no, no, no],
  'GET /api/definitions/:id/shares': /*                       */ [yes, no, no, no, no],
  'PUT /api/definitions/:id/shares': /*                       */ [yes, no, no, no, no],
  'POST /api/definitions/:id/copy': /*                        */ [yes, yes, yes, no, no],
  'GET /api/definitions/:id/assets/:asset': /*                */ [yes, yes, yes, no, no],
  'POST /api/definitions/:id/exports': /*                     */ [yes, yes, yes, no, no],
  'GET /api/definitions/:id/model': /*                        */ [yes, yes, no, no, no],
  'PUT /api/definitions/:id/model': /*                        */ [yes, yes, no, no, no],
  // Made with the rights of the owner. This edition reads no layer: the others are in editions/readers.test.ts.
  'GET /api/definitions/:id/editions': /*                     */ [yes, yes, yes, no, no],
  'POST /api/definitions/:id/editions': /*                    */ [yes, no, no, no, no],
  'GET /api/editions/:id': /*                                 */ [yes, yes, yes, no, no],
  'POST /api/editions/:id/files': /*                          */ [yes, no, no, no, no],
  'GET /api/files/:id': /*                                    */ [yes, yes, yes, no, no],
  'POST /api/jobs': /*                                        */ [yes, no, no, no, no],
  'POST /api/bin/:id/restore': /*                             */ [yes, no, no, no, no],
  'DELETE /api/bin/:id': /*                                   */ [yes, no, no, no, no],
};
// These name no infographic. Their own rights are tested beside them.
const ELSEWHERE = [
  'GET /api/config',
  'GET /api/settings',
  'GET /api/signatures',
  'GET /api/catalogue/:kind',
  'GET /api/catalogue/:kind/:id/:version',
  'POST /api/catalogue/:kind',
  'POST /api/catalogue/:kind/:id/retire',
  'GET /api/styles',
  'POST /api/styles',
  'POST /api/styles/:id/retire',
  // Their own scopes: models/models.test.ts.
  'GET /api/models',
  'GET /api/models/bin',
  'POST /api/models',
  'GET /api/models/:id',
  'DELETE /api/models/:id',
  'POST /api/models/:id/restore',
  'POST /api/models/:id/versions',
  'PUT /api/models/:id/scope',
  'POST /api/models/:id/use',
  'GET /api/models/:id/assets/:asset',
  // Only the images of the person.
  'POST /api/assets',
  'GET /api/assets/:id',
  // `the lists`, below.
  'GET /api/definitions',
  'POST /api/definitions',
  // Only those of the person: `what is made for one person`, below, bin.test.ts and jobs/routes.test.ts.
  'GET /api/bin',
  'GET /api/refreshes',
  'GET /api/jobs',
  'GET /api/jobs/:id',
  'DELETE /api/jobs/:id',
  'GET /api/notifications',
  'POST /api/notifications/read',
  // The cookie of the job stands for the person: jobs/grants.test.ts.
  'GET /api/jobs/:id/authorize',
  'GET /api/jobs/return',
  // Only for whoever has it: series/routes.test.ts.
  'GET /api/series/:id',
  'GET /api/series/:id/items/:n/thumbnail',
  'POST /api/series/:id/items/:n/retry',
  'POST /api/series/:id/retry',
  // The skins of the person, and their copy for everyone: catalogue.test.ts.
  'POST /api/skins',
  'DELETE /api/skins/:id',
  'POST /api/skins/:id/promote',
  // For the whole service.
  'GET /api/audit',
  // Of a whole person, never one of them: transfer.test.ts.
  'GET /api/transfer',
  'POST /api/transfer',
  'GET /api/ops',
  'GET /api/quotas',
  'PUT /api/quotas',
  'POST /api/measures',
];

const FILE = Buffer.from('%PDF-file');
const page = {
  output: 'pdf',
  document: {
    ...{ version: 1, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
    pages: [{ format: 'square', blocks: [] }],
    metadata: { author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision: 1 },
  },
};
describeWithDatabase('the rights on an infographic', () => {
  const context = useDatabase();
  const { database } = context.open();
  let statements = 0;
  const counting: KyselyPlugin = {
    transformQuery: ({ node }) => {
      statements++;
      return node;
    },
    transformResult: async ({ result }) => result,
  };
  const portal = fakePortal();
  const service = startService(database.withPlugin(counting), {
    fetch: async (url: URL | string, init: RequestInit) => {
      if (!String(url).startsWith('http://render.example')) return portal.fetch(url, init);
      await new Response(init.body).arrayBuffer();
      return new Response(FILE, { headers: { 'content-length': String(FILE.length) } });
    },
    ...{ grants: fakeGrants(), jobKinds: { series: () => new Promise<object>(() => {}) } },
  });
  Object.assign(portal.groups, {
    owner: [EDITORS, READERS],
    editor: [EDITORS],
    reader: [READERS],
    stranger: [OTHERS],
    admin: [ADMINS],
  });
  const routes = new Set<string>();
  // Before `ready`: the hooks of the root are those of every group of routes.
  service.app.addHook('onRoute', ({ method, url }) => {
    for (const name of [method].flat()) if (name !== 'HEAD') routes.add(`${name} ${url}`);
  });
  beforeAll(async () => void (await service.app.ready()));

  const tab = randomUUID();
  async function send(who: string, method: string, url: string, body?: unknown) {
    // Another minute for the limit of requests.
    service.clock.now += 1000;
    const before = statements;
    const response = await service.app.inject({
      ...{ method: method as 'GET', url },
      headers: { 'x-esri-authorization': `Bearer token-${who}`, 'x-tab': tab },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    // `connection` follows the bodies that the whole service drops now, and `inject` never ends its own: app.ts.
    const { date: _, connection: __, ...headers } = response.headers;
    const { statusCode: status, body: text } = response;
    return { status, text, headers, statements: statements - before };
  }
  const said = async (answer: ReturnType<typeof send>) => JSON.parse((await answer).text);

  /** An infographic of `owner`, shared with both groups, with one version, one image, one edition, and its lock held by `who`. */
  async function shared(who: Kind, every: 'month' | null = null) {
    const asset = randomUUID();
    await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
      values (${asset}::uuid, 'owner', 'image/png', 1, 1, 'x', ${asset}, now())`.execute(database);
    const definition = withImages('Secret title', [asset]);
    definition.refresh = { ...definition.refresh, every };
    const { id } = await said(send('owner', 'POST', '/api/definitions', { definition, layout: null }));
    const url = `/api/definitions/${id}`;
    const { id: version } = await said(send('owner', 'POST', `${url}/versions`, { name: 'Secret version' }));
    await send('owner', 'PUT', `${url}/shares`, {
      shares: [
        { group: EDITORS, canEdit: true },
        { group: READERS, canEdit: false },
      ],
    });
    await send(who === 'editor' ? 'editor' : 'owner', 'PUT', `${url}/lock`, {});
    const edition = await addEdition(database, id, definition, []);
    // Made from a model that everyone reads.
    await sql`with made as (insert into models (id, owner, scope, created_at)
        values (${randomUUID()}::uuid, 'owner', 'organisation', now()) returning id),
      written as (insert into model_versions (model_id, version, name, description, definition, asks, created_at)
        select id, 1, 'Fiche', '', ${JSON.stringify(definition)}::jsonb, '{}', now() from made)
      insert into definition_models select ${id}::uuid, id, 1, 1, '{}' from made`.execute(database);
    return { id, version, asset, edition, file: await keep('owner', id, edition) };
  }
  /** The document of an edition, or the copy of an export. */
  async function keep(owner: string, definition: string, edition: string | null) {
    const file = randomUUID();
    await sql`insert into files (id, owner, definition_id, edition_id, output, type, size, sha256, created_at)
      values (${file}::uuid, ${owner}, ${definition}::uuid, ${edition}::uuid, 'document', 'application/json',
        ${FILE.length}, ${createHash('sha256').update(FILE).digest('hex')}, now())`.execute(database);
    await sql`insert into file_pieces values (${file}::uuid, 0, ${FILE})`.execute(database);
    return file;
  }
  const bodies: Record<string, (id: string) => unknown> = {
    'PATCH /api/definitions/:id': () => retitle('Deux', 1),
    'POST /api/definitions/:id/versions': () => ({ name: 'V' }),
    'PUT /api/definitions/:id/lock': () => ({ takeOver: true }),
    'PUT /api/definitions/:id/shares': () => ({ shares: [] }),
    'POST /api/definitions/:id/exports': () => page,
    'PUT /api/definitions/:id/model': () => ({
      ...{ version: 1, taken: 1 },
      answers: { entity: null, period: { kind: 'year', year: 2025 }, layers: {} },
    }),
    'POST /api/definitions/:id/editions': () => ({ name: 'E', document: page.document, results: [] }),
    'POST /api/editions/:id/files': () => ({ output: 'pdf' }),
    'POST /api/jobs': (id) => seriesOf(id),
  };
  const stateOf = async (id: string) =>
    (
      await sql`select d.*, (select jsonb_agg(l) from edit_locks l where l.definition_id = d.id) as locks,
        (select jsonb_agg(s order by s.group_id) from definition_shares s where s.definition_id = d.id) as shares,
        (select count(*) from definition_versions v where v.definition_id = d.id) as versions,
        (select count(*) from exports e where e.definition_id = d.id) as exports,
        (select count(*) from editions e where e.definition_id = d.id) as editions,
        (select count(*) from files) as files, (select count(*) from jobs) as jobs,
        (select count(*) from definitions) as everything
        from definitions d where d.id = ${id}::uuid`.execute(database)
    ).rows;

  test('every route of the service is in the matrix, or named as one that reaches no infographic', () => {
    const api = [...routes].filter((route) => route.includes(' /api'));
    expect(api.sort()).toEqual([...Object.keys(MATRIX), ...ELSEWHERE].sort());
    // None of an infographic hides in the second list.
    expect(ELSEWHERE.filter((route) => route.includes('/definitions/'))).toEqual([]);
  });

  const cells = Object.entries(MATRIX).flatMap(([route, rights]) =>
    PEOPLE.map((who, i) => [who, route, rights[i] === true] as const),
  );
  test.each(cells)('%s, %s: %s', async (who, route, allowed) => {
    const one = await shared(who);
    const [method = '', pattern = ''] = route.split(' ');
    // What the route names: the infographic, or what was made from it.
    const [, , kind] = pattern.split('/');
    const named = kind === 'editions' ? one.edition : kind === 'files' ? one.file : one.id;
    if (kind === 'bin') await send('owner', 'DELETE', `/api/definitions/${one.id}`);
    const at = (id: string) =>
      pattern.replace(':id', id).replace(':version', one.version).replace(':asset', one.asset) +
      (route === 'DELETE /api/bin/:id' ? '?editions=1' : '');
    const ask = (id: string) => send(who, method, at(id), bodies[route]?.(id));
    const before = await stateOf(one.id);
    const answer = await ask(named);
    if (allowed) return expect(answer.status, answer.text).toBeLessThan(300);
    // The very same as for no infographic at all: words, headers, and work of the database.
    expect(answer).toEqual(await ask(randomUUID()));
    expect([answer.status, answer.text]).toEqual([404, '{"error":"not-found"}']);
    expect(await stateOf(one.id)).toEqual(before);
    if (method === 'GET') expect((await send(who, 'HEAD', at(named))).status).toBe(404);
  });
  test.each(Object.keys(MATRIX))('nobody, %s: 401', async (route) => {
    const [method = '', pattern = ''] = route.split(' ');
    const url = pattern.replaceAll(/:\w+/g, randomUUID());
    expect((await service.app.inject({ method: method as 'GET', url })).statusCode).toBe(401);
  });

  test.each<[who: Kind, access: Access, outcome: 'ok' | 'not-found']>([
    ['owner', 'own', 'ok'],
    ['editor', 'edit', 'ok'],
    ['editor', 'own', 'not-found'],
    ['reader', 'read', 'ok'],
    ['reader', 'edit', 'not-found'],
    ['stranger', 'read', 'not-found'],
    ['admin', 'read', 'not-found'],
  ])('%s asking for %s: %s', async (who, access, outcome) => {
    const { id } = await shared('owner');
    const person = { username: who, groups: portal.groups[who] ?? [] };
    const row = await reachable(database, person, id, access).select('definitions.id').executeTakeFirst();
    expect(row ? 'ok' : 'not-found').toBe(outcome);
    const expected = { owner: 'own', editor: 'edit', reader: 'read', stranger: null, admin: null }[who];
    expect(await accessOf(database, person, id)).toBe(expected);
  });

  test("the lists: one's own, and what the others share", async () => {
    const { id } = await shared('owner');
    const listed = async (who: Kind, query = '') =>
      (await said(send(who, 'GET', `/api/definitions?limit=100${query}`))).items.find(
        (item: { id: string }) => item.id === id,
      );
    const item = { id, title: 'Secret title', owner: 'owner', shared: true };
    expect(await listed('owner')).toMatchObject({ ...item, access: 'own' });
    expect(await listed('owner', '&scope=mine')).toMatchObject({ ...item, access: 'own' });
    expect(await listed('editor', '&scope=shared')).toMatchObject({ ...item, access: 'edit' });
    expect(await listed('reader', '&scope=shared')).toMatchObject({ ...item, access: 'read' });
    expect(await listed('owner', '&scope=shared')).toBeUndefined();
    for (const who of ['editor', 'reader'] as const) expect(await listed(who)).toBeUndefined();
    for (const who of ['stranger', 'admin'] as const)
      for (const scope of ['mine', 'shared']) expect(await listed(who, `&scope=${scope}`)).toBeUndefined();
  });

  test('what is made for one person: nobody else is told of it', async () => {
    const { id } = await shared('owner', 'month');
    // Two months after its edition.
    const [now, before] = [Date.now() + 62 * 86_400_000, service.clock.now];
    const listed = async (who: Kind, path: string) =>
      (await said(send(who, 'GET', `/api/${path}`))).items.filter((item: { id: string }) => item.id === id);
    service.clock.now = now;
    expect(await listed('owner', 'refreshes')).toHaveLength(1);
    for (const who of ['editor', 'reader'] as const) expect(await listed(who, 'refreshes')).toEqual([]);
    service.clock.now = before;
    await send('owner', 'DELETE', `/api/definitions/${id}`);
    expect(await listed('owner', 'bin')).toHaveLength(1);
    for (const who of ['editor', 'reader'] as const) expect(await listed(who, 'bin')).toEqual([]);
    // Taken back, with its shares: they reach it again.
    expect(await send('owner', 'POST', `/api/bin/${id}/restore`)).toMatchObject({ status: 204, text: '' });
    for (const [who, access] of [
      ['owner', 'own'],
      ['editor', 'edit'],
      ['reader', 'read'],
    ] as const)
      expect(await said(send(who, 'GET', `/api/definitions/${id}`))).toMatchObject({ access });
  });
  test('an export is given to its reader, and no copy is kept that they could not ask for', async () => {
    const { id } = await shared('owner');
    // One written before this rule.
    const old = await keep('reader', id, null);
    expect((await send('reader', 'GET', `/api/files/${old}`)).status).toBe(404);
    const { status, text, headers } = await send('reader', 'POST', `/api/definitions/${id}/exports`, page);
    expect([status, text, headers['x-kept-file']]).toEqual([200, FILE.toString(), undefined]);
    const { rows } = await sql`select author, file_id from exports where definition_id = ${id}::uuid`.execute(
      database,
    );
    expect(rows).toEqual([{ author: 'reader', file_id: null }]);
    expect((await send('owner', 'POST', `/api/definitions/${id}/exports`, page)).headers).toHaveProperty(
      'x-kept-file',
    );
    expect(service.log()).not.toContain('export not kept');
  });

  test('a group left closes the infographic within 5 minutes, and a share withdrawn at once', async () => {
    const [one, two] = [await shared('owner'), await shared('owner')];
    portal.groups.passing = [READERS];
    const status = async (id: string) => (await send('passing', 'GET', `/api/definitions/${id}`)).status;
    expect(await status(one.id)).toBe(200);
    await send('owner', 'PUT', `/api/definitions/${one.id}/shares`, { shares: [] });
    expect(await status(one.id)).toBe(404);
    expect(await status(two.id)).toBe(200);
    portal.groups.passing = [];
    service.clock.now += 5 * 60_000;
    expect(await status(two.id)).toBe(404);
  });
  test('groups come from the Portal, never from the request', async () => {
    const { id } = await shared('owner');
    const answer = await service.app.inject({
      url: `/api/definitions/${id}`,
      headers: {
        ...{ 'x-esri-authorization': 'Bearer token-stranger', 'x-tab': tab },
        ...{ groups: READERS, 'x-groups': READERS, username: 'owner', 'x-username': 'owner' },
      },
    });
    expect(answer.statusCode).toBe(404);
    expect((await send('stranger', 'GET', `/api/definitions?groups=${READERS}`)).status).toBe(400);
  });
  test('the log of the process holds no person, group, title or search', async () => {
    const { id } = await shared('editor');
    await send('reader', 'GET', '/api/definitions?scope=shared&search=Secret%20words');
    await send('reader', 'POST', `/api/definitions/${id}/copy`);
    await send('stranger', 'PUT', `/api/definitions/${id}/shares`, {
      shares: [{ group: OTHERS, canEdit: true }],
    });
    expect(service.log()).toContain('/api/definitions/:id/shares');
    expect(service.log()).not.toMatch(/Secret|token-|stranger|"owner"|"editor"|"reader"/);
    for (const group of [EDITORS, READERS, OTHERS, ADMINS]) expect(service.log()).not.toContain(group);
  });
});
