import { randomUUID } from 'node:crypto';
import {
  applyPatches,
  type Block,
  type Definition,
  type JsonPatch,
  migrate,
  newDefinition,
  parseDefinition,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { VERSION_1, version1 } from '../../core/src/schema/testing/version-1.ts';
import { VERSION_4 } from '../../core/src/schema/testing/version-4.ts';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { layoutOf, open, retitle, startService, titled, written } from './testing/service.ts';

type Table = Definition['tables'][number];
const table = (id: string, cell: string | number | null, rows = 500, columns = 20): Table => ({
  id,
  name: 'Prix',
  columns: Array.from({ length: columns }, () => ({
    name: 'Zone',
    kind: typeof cell === 'number' ? ('number' as const) : ('text' as const),
  })),
  rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => cell)),
  source: 'Saisie manuelle',
  date: '2026-01-15',
});
const withTables = (...tables: Table[]): Definition => ({ ...newDefinition('page-1'), tables });
// 1.8 MB.
const longText = (id: string): Block => ({
  ...{ id, mode: 'auto', alt: null, group: null, type: 'text', role: 'body' },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  text: Array.from({ length: 2 }, () => ({
    ...{ kind: 'body', align: 'left' },
    runs: Array.from({ length: 180 }, () => ({ text: 'x'.repeat(5000) })),
  })),
});

describeWithDatabase('definitions', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  const amber = service.as('amber');
  const changesOf = async (url: string) =>
    (
      await sql<
        Record<string, unknown>
      >`select revision, change_id, author, assistant, label, patches from definition_changes
        where definition_id = ${url.split('/').at(-1)}::uuid order by revision`.execute(database)
    ).rows;

  test('creates, then reads the same thing', async () => {
    const definition = written('Bilan', 'a');
    const created = await amber('POST', '/api/definitions', { definition, layout: layoutOf('a') });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      revision: 1,
      updatedAt: '2026-01-15T10:00:00.000Z',
      definition,
      layout: layoutOf('a'),
      ...{ access: 'own', owner: 'amber', editor: null, editingSince: null },
    });
    const read = await amber('GET', `/api/definitions/${created.body.id}`);
    expect([read.status, read.body]).toEqual([200, created.body]);
    // jsonb sorts the keys. The fingerprint of a text must not depend on it.
    expect(JSON.stringify(read.body.definition)).toBe(JSON.stringify(created.body.definition));
  });
  test('applies a change and signs it', async () => {
    const url = await open(amber);
    const change = retitle('Deux', 1);
    expect((await amber('PATCH', url, change)).body).toEqual({ revision: 2 });
    const { body } = await amber('GET', url);
    expect([body.revision, body.definition.title.text]).toEqual([2, 'Deux']);
    expect(await changesOf(url)).toEqual([
      {
        revision: 2,
        change_id: change.changeId,
        author: 'amber',
        assistant: false,
        label: 'Changer le titre',
        patches: change.patches,
      },
    ]);
  });
  test('says what the assistant proposed: the person still signs it', async () => {
    const azure = service.as('azure');
    const url = await open(azure);
    await azure('PATCH', url, retitle('Deux', 1, { assistant: true }));
    expect((await azure('PATCH', url, retitle('Trois', 2, { assistant: 'oui' }))).status).toBe(400);
    await azure('PATCH', url, retitle('Trois', 2));
    expect(await changesOf(url)).toMatchObject([
      { revision: 2, author: 'azure', assistant: true },
      { revision: 3, author: 'azure', assistant: false },
    ]);
  });
  test('stores the patches that the schema gave back, not those received', async () => {
    const url = await open(amber);
    const text = JSON.stringify(
      retitle('Deux', 1, {
        patches: [{ op: 'add', path: '/pages/0/blocks/0', value: table('t', 'a', 1, 1) }],
      }),
    );
    // Fastify refuses `__proto__` on its own; `constructor` with a prototype too.
    for (const key of ['"__proto__":{"a":1}', '"constructor":{"prototype":{"a":1}}']) {
      const { status, body } = await amber('PATCH', url, text.replace('"value":{', `"value":{${key},`), {
        'content-type': 'application/json',
      });
      expect([status, body]).toEqual([400, { error: 'invalid' }]);
    }
    expect(await changesOf(url)).toEqual([]);
  });
  test('gives its first answer to a change sent again, even after others', async () => {
    const url = await open(amber);
    const change = retitle('Deux', 1);
    await amber('PATCH', url, change);
    await amber('PATCH', url, retitle('Trois', 2));
    expect(await amber('PATCH', url, change)).toMatchObject({ status: 200, body: { revision: 2 } });
    const spelled = { ...change, changeId: change.changeId.toUpperCase() };
    expect(await amber('PATCH', url, spelled)).toMatchObject({ status: 200, body: { revision: 2 } });
    expect(await changesOf(url)).toHaveLength(2);
    expect((await amber('GET', url)).body.definition.title.text).toBe('Trois');
  });
  test('refuses an older revision, and gives the current one', async () => {
    const url = await open(amber);
    await amber('PATCH', url, retitle('Deux', 1));
    for (const revision of [1, 3])
      expect(await amber('PATCH', url, retitle('Trois', revision))).toMatchObject({
        status: 409,
        body: { error: 'conflict', revision: 2 },
      });
  });
  test('keeps the lines through a change without lines, a version and a restoration', async () => {
    const url = await open(amber, written('Un', 'a'));
    const layout = async () => (await amber('GET', url)).body.layout;
    await amber('PATCH', url, retitle('Deux', 1, { layout: layoutOf('a') }));
    await amber('PATCH', url, retitle('Trois', 2));
    expect(await layout()).toEqual(layoutOf('a'));
    const version = await amber('POST', `${url}/versions`, { name: 'Validée' });
    await amber('PATCH', url, retitle('Quatre', 3, { layout: layoutOf('b') }));
    expect(await layout()).toEqual(layoutOf('b'));
    expect((await amber('GET', `${url}/versions/${version.body.id}`)).body.layout).toEqual(layoutOf('a'));
    await amber('POST', `${url}/versions/${version.body.id}/restore`);
    expect(await layout()).toEqual(layoutOf('a'));
  });
  test('gives each version its own content', async () => {
    const url = await open(amber);
    const { body: one } = await amber('POST', `${url}/versions`, { name: 'Un' });
    await amber('PATCH', url, retitle('Deux', 1));
    const { body: two } = await amber('POST', `${url}/versions`, { name: 'Deux' });
    const titleOf = async (id: string) =>
      (await amber('GET', `${url}/versions/${id}`)).body.definition.title.text;
    expect([await titleOf(one.id), await titleOf(two.id)]).toEqual(['Un', 'Deux']);
  });
  test('restores revision 1 from revision 5 as revision 6, without erasing anything', async () => {
    const url = await open(amber);
    const version = await amber('POST', `${url}/versions`, { name: 'Première' });
    expect(version).toMatchObject({ status: 201, body: { name: 'Première', revision: 1, author: 'amber' } });
    for (let i = 1; i < 5; i++) await amber('PATCH', url, retitle(`Titre ${i}`, i));
    const before = await changesOf(url);
    service.clock.now += 1000;
    const restored = await amber('POST', `${url}/versions/${version.body.id}/restore`);
    expect(restored).toMatchObject({ status: 200, body: { revision: 6, definition: titled('Un') } });
    expect((await amber('GET', url)).body).toEqual(restored.body);
    // Each revision after the first has its row, so that the log has no hole.
    const after = await changesOf(url);
    expect(after.slice(0, -1)).toEqual(before);
    expect(after.at(-1)).toEqual({
      revision: 6,
      assistant: false,
      change_id: expect.any(String),
      author: 'amber',
      label: 'Première',
      patches: expect.any(Array),
    });
    expect(applyPatches(titled('Titre 4'), after.at(-1)?.patches as JsonPatch[])).toEqual(titled('Un'));
    expect((await amber('GET', `${url}/versions`)).body.items).toEqual([version.body]);
    expect(await amber('PATCH', url, retitle('Ensuite', 6))).toMatchObject({ body: { revision: 7 } });
    // The version did not follow.
    expect((await amber('GET', `${url}/versions/${version.body.id}`)).body).toMatchObject({
      id: url.split('/').at(-1),
      revision: 1,
      definition: titled('Un'),
    });
  });

  test.each([
    ['breaks the schema', [{ op: 'replace', path: '/title/text', value: '' }]],
    ['writes to the prototype', [{ op: 'add', path: '/__proto__/x', value: 1 }]],
    ['has an unknown path', [{ op: 'add', path: '/nothing', value: 1 }]],
    ['is not a list', { op: 'remove', path: '/title' }],
    ['is empty', []],
    [
      'is one too many',
      Array.from({ length: 501 }, () => ({ op: 'replace', path: '/title/text', value: 'a' })),
    ],
    [
      'raises the version of the schema',
      [{ op: 'replace', path: '/schemaVersion', value: SCHEMA_VERSION + 1 }],
    ],
  ])('refuses a patch that %s, and keeps the revision', async (_, patches) => {
    const url = await open(amber);
    const answer = await amber('PATCH', url, retitle('Deux', 1, { patches }));
    expect([answer.status, answer.body]).toEqual([400, { error: 'invalid' }]);
    expect((await amber('GET', url)).body.revision).toBe(1);
    expect(await changesOf(url)).toEqual([]);
  });
  test('refuses an array of twenty million holes at once', async () => {
    const url = await open(amber);
    const patches = [{ op: 'replace', path: '/pages/0/blocks/length', value: 20_000_000 }];
    const memory = process.memoryUsage().rss;
    const start = performance.now();
    expect((await amber('PATCH', url, retitle('Deux', 1, { patches }))).status).toBe(400);
    expect(performance.now() - start).toBeLessThan(100);
    expect(process.memoryUsage().rss - memory).toBeLessThan(50_000_000);
  });

  // The database itself refuses NUL and lone surrogates: that would be an error of the service.
  test.each(['\u0000', '\ud800', '\udc00'])('refuses %j in every text with 400', async (character) => {
    await expect(sql`select ${JSON.stringify(character)}::jsonb`.execute(database)).rejects.toThrow();
    const text = `a${character}`;
    const url = await open(amber);
    const added = { ...table('t', 'a', 1, 1), [text]: 1 };
    const attempts = [
      () => amber('POST', '/api/definitions', { definition: titled(text), layout: null }),
      () => amber('POST', '/api/definitions', { definition: { ...titled('a'), [text]: 1 }, layout: null }),
      () => amber('POST', '/api/definitions', { definition: titled('a'), layout: layoutOf(text) }),
      () => amber('PATCH', url, retitle(text, 1)),
      () => amber('PATCH', url, retitle('a', 1, { label: text })),
      () => amber('PATCH', url, retitle('a', 1, { layout: layoutOf(text) })),
      () => amber('PATCH', url, retitle('a', 1, { [text]: 1 })),
      () => amber('PATCH', url, retitle('a', 1, { patches: [{ op: 'remove', path: `/${text}` }] })),
      () =>
        amber('PATCH', url, retitle('a', 1, { patches: [{ op: 'add', path: '/tables/0', value: added }] })),
      () => amber('POST', `${url}/versions`, { name: text }),
      () => amber('PUT', `${url}/lock`, { [text]: true }),
    ];
    for (const attempt of attempts) {
      const answer = await attempt();
      expect([answer.status, answer.body]).toEqual([400, { error: 'invalid' }]);
    }
  });
  test('stores every other character as it is', async () => {
    const text = 'é e\u0301 😀 \\u0000 "\' \u2028 \ufeff';
    const url = await open(amber);
    expect((await amber('PATCH', url, retitle(text, 1, { label: text }))).status).toBe(200);
    expect((await amber('GET', url)).body.definition.title.text).toBe(text);
    expect((await changesOf(url))[0]?.label).toBe(text.trim());
  });
  test('keeps the numbers exactly', async () => {
    const definition = withTables(table('t', 0, 1, 7));
    const values = [0.1, 1.2345678901234567e-30, 1e30, 123456789.12345679, -2.5, 9007199254740991, 1e-7];
    Object.assign(definition.tables[0] ?? {}, { rows: [values] });
    const { body } = await amber('POST', '/api/definitions', { definition, layout: null });
    expect((await amber('GET', `/api/definitions/${body.id}`)).body.definition).toEqual(definition);
  });

  test.each([
    ['a token among the properties', { definition: { ...titled('a'), token: 'x' }, layout: null }],
    ['no layout', { definition: titled('a') }],
    [
      'a more recent definition',
      { definition: { ...titled('a'), schemaVersion: SCHEMA_VERSION + 1 }, layout: null },
    ],
    ['a text', 'x'],
    ['nothing', undefined],
    ['a list', []],
  ])('refuses to create from %s', async (_, body) => {
    const answer = await amber('POST', '/api/definitions', body);
    expect([answer.status, answer.body]).toEqual([400, { error: 'invalid' }]);
  });
  test('refuses what is not JSON, too deep or too large', async () => {
    const send = (payload: string, type = 'application/json') =>
      amber('POST', '/api/definitions', payload, { 'content-type': type });
    const deep = 200_000;
    for (const text of ['{', '', `${'['.repeat(deep)}${']'.repeat(deep)}`, '{"definition":1,"layout":1}'])
      expect(await send(text)).toMatchObject({ status: 400, body: { error: 'invalid' } });
    expect(await send('a=b', 'application/x-www-form-urlencoded')).toMatchObject({ status: 400 });
    expect(await send(`"${'a'.repeat(3_000_000)}"`)).toMatchObject({
      status: 413,
      body: { error: 'too-large' },
    });
  });

  test('does not let small changes add up to more than one request may hold', async () => {
    const url = await open(amber);
    const add = (id: string, revision: number) =>
      amber(
        'PATCH',
        url,
        retitle('a', revision, {
          patches: [{ op: 'add', path: '/pages/0/blocks/0', value: longText(id) }],
        }),
      );
    expect(await add('one', 1)).toMatchObject({ status: 200 });
    expect(await add('two', 2)).toMatchObject({ status: 413, body: { error: 'too-large' } });
    expect((await amber('GET', url)).body.revision).toBe(2);
  });

  test('still saves one of version 4 that was just below 2 MB: its migration makes it heavier', async () => {
    // The requests of a person are counted.
    const ochre = service.as('ochre');
    const chart = VERSION_4.pages[0]?.blocks.find(({ type }) => type === 'chart');
    const holding = (length: number) => {
      const texts = Array.from({ length: Math.ceil(length / 5000) }, (_, i) =>
        'x'.repeat(Math.min(5000, length - 5000 * i)),
      );
      const { group: _, ...text } = longText('text');
      const runs = texts.map((one) => ({ text: one }));
      const body = [runs.slice(0, 200), runs.slice(200)].map((some) => ({
        kind: 'body',
        align: 'left',
        runs: some,
      }));
      return {
        ...VERSION_4,
        pages: Array.from({ length: 4 }, (_, p) => ({
          id: `p${p}`,
          blocks: [
            ...(p === 0 ? [{ ...text, text: body }] : []),
            ...Array.from({ length: 199 }, (_, i) => ({ ...chart, id: `c${p}-${i}` })),
          ],
        })),
      };
    };
    const sizeOf = (one: object) => JSON.stringify(one).length;
    // Some texts are cut in more pieces than those that the first one counts.
    const old = holding(5000 + 2 * 1024 * 1024 - sizeOf(holding(5000)) - 10_000);
    expect(sizeOf(old)).toBeGreaterThan(2 * 1024 * 1024 - 10_000);
    expect(sizeOf(old)).toBeLessThan(2 * 1024 * 1024);
    const url = await open(ochre);
    await sql`update definitions set definition = ${JSON.stringify(old)}::jsonb
      where id = ${url.split('/').at(-1)}::uuid`.execute(database);
    expect(await ochre('PATCH', url, retitle('a', 1))).toMatchObject({ status: 200 });
    // Its copy is sent whole.
    const { definition } = (await ochre('GET', url)).body;
    expect(sizeOf(definition)).toBeGreaterThan(2 * 1024 * 1024);
    expect(await ochre('POST', '/api/definitions', { definition, layout: null })).toMatchObject({
      status: 201,
    });
  });

  test('lists its own infographics, the most recent first, page by page', async () => {
    const jade = service.as('jade');
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      service.clock.now += 1000;
      ids.unshift(
        (await jade('POST', '/api/definitions', { definition: titled(`N${i}`), layout: null })).body.id,
      );
    }
    const first = (await jade('GET', '/api/definitions?limit=2')).body.items;
    expect(first).toEqual([
      {
        ...{ id: ids[0], title: 'N4', format: 'a4-portrait', revision: 1, updatedAt: expect.any(String) },
        ...{ access: 'own', owner: 'jade', shared: false },
      },
      expect.objectContaining({ id: ids[1] }),
    ]);
    const next = (await jade('GET', `/api/definitions?limit=50&before=${first[1].updatedAt}`)).body.items;
    expect(next.map(({ id }: { id: string }) => id)).toEqual(ids.slice(2));
    await jade('PUT', `/api/definitions/${ids[4]}/lock`, {});
    service.clock.now += 1000;
    await jade('PATCH', `/api/definitions/${ids[4]}`, retitle('Repris', 1));
    expect((await jade('GET', '/api/definitions')).body.items[0]).toMatchObject({
      title: 'Repris',
      revision: 2,
    });
  });
  test('no infographic is lost between two pages when several have the same date', async () => {
    const coral = service.as('coral');
    for (let i = 0; i < 5; i++)
      await coral('POST', '/api/definitions', { definition: titled(`N${i}`), layout: null });
    const seen = new Set<string>();
    let before = '';
    for (;;) {
      const { items } = (await coral('GET', `/api/definitions?limit=2${before}`)).body;
      if (items.length === 0) break;
      for (const { id } of items) seen.add(id);
      before = `&before=${items.at(-1).updatedAt}`;
    }
    expect(seen.size).toBe(5);
  });
  test.each([
    'limit=0',
    'limit=101',
    'limit=1e1',
    'limit=',
    'limit=2&limit=3',
    'before=yesterday',
    'before=2026-13-01T00:00:00Z',
    'before=%00',
    'other=1',
  ])('refuses the list with %s', async (query) => {
    expect(await amber('GET', `/api/definitions?${query}`)).toMatchObject({ status: 400 });
  });
  test.each(['0000-01-01T00:00:00Z', '9999-12-31T23:59:59Z'])(
    'lists before the extreme date %s',
    async (date) => {
      expect((await amber('GET', `/api/definitions?before=${date}`)).status).toBe(200);
    },
  );

  test('deletes: everything then answers 404, and the content stays in the database', async () => {
    const url = await open(amber);
    const version = await amber('POST', `${url}/versions`, { name: 'V' });
    expect(await amber('DELETE', url)).toMatchObject({ status: 204, body: null });
    // In two parts: one person writes 4 times at once at most.
    const answers = await Promise.all([
      amber('GET', url),
      amber('DELETE', url),
      amber('PATCH', url, retitle('Deux', 1)),
      amber('GET', `${url}/versions`),
      amber('GET', `${url}/versions/${version.body.id}`),
    ]);
    answers.push(
      ...(await Promise.all([
        amber('POST', `${url}/versions`, { name: 'V' }),
        amber('POST', `${url}/versions/${version.body.id}/restore`),
        amber('PUT', `${url}/lock`, { takeOver: true }),
        amber('DELETE', `${url}/lock`),
      ])),
    );
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 404));
    const id = url.split('/').at(-1);
    expect((await amber('GET', '/api/definitions?limit=100')).body.items).not.toContainEqual(
      expect.objectContaining({ id }),
    );
    const { rows } = await sql`select definition from definitions where id = ${id}::uuid`.execute(database);
    expect(rows).toEqual([{ definition: titled('Un') }]);
  });

  describeWithDatabase('the rights', () => {
    const jade = service.as('jade');
    const routes = (url: string, version: string) =>
      [
        ['GET', url],
        ['PATCH', url, retitle('Volé', 1)],
        ['DELETE', url],
        ['GET', `${url}/versions`],
        ['POST', `${url}/versions`, { name: 'V' }],
        ['GET', `${url}/versions/${version}`],
        ['POST', `${url}/versions/${version}/restore`],
        ['PUT', `${url}/lock`, {}],
        ['PUT', `${url}/lock`, { takeOver: true }],
        ['DELETE', `${url}/lock`],
      ] as const;
    test('the infographic of someone else answers 404 on every route, with the same tab too', async () => {
      const tab = randomUUID();
      const owner = service.as('amber', tab);
      const url = await open(owner);
      const { body: version } = await owner('POST', `${url}/versions`, { name: 'V' });
      const other = service.as('jade', tab);
      for (const [method, path, body] of routes(url, version.id))
        expect([method, path, await other(method, path, body)]).toMatchObject([
          method,
          path,
          { status: 404, body: { error: 'not-found' } },
        ]);
      expect((await jade('GET', '/api/definitions?limit=100')).body.items).not.toContainEqual(
        expect.objectContaining({ id: url.split('/').at(-1) }),
      );
      // Neither the content nor the lock moved.
      expect((await owner('PATCH', url, retitle('Deux', 1))).body).toEqual({ revision: 2 });
      expect((await owner('GET', `${url}/versions`)).body.items).toHaveLength(1);
    });
    test('a version is only reached through its own infographic', async () => {
      const [mine, other] = [await open(amber), await open(amber)];
      const { body: version } = await amber('POST', `${mine}/versions`, { name: 'V' });
      const theirs = await open(jade);
      for (const [call, url] of [
        [amber, other],
        [jade, theirs],
      ] as const) {
        expect(await call('GET', `${url}/versions/${version.id}`)).toMatchObject({ status: 404 });
        expect(await call('POST', `${url}/versions/${version.id}/restore`)).toMatchObject({ status: 404 });
        expect((await call('GET', url)).body.revision).toBe(1);
      }
    });
    test.each(['x', '1', '%00', 'null', "' or 1=1 --".replaceAll(' ', '%20'), `${randomUUID()}0`, '{}'])(
      'the identifier %s answers 404',
      async (id) => {
        for (const [method, path, body] of routes(`/api/definitions/${id}`, randomUUID()))
          expect(await amber(method, path, body)).toMatchObject({
            status: 404,
            body: { error: 'not-found' },
          });
        const url = await open(amber);
        expect(await amber('GET', `${url}/versions/${id}`)).toMatchObject({ status: 404 });
        expect(await amber('POST', `${url}/versions/${id}/restore`)).toMatchObject({ status: 404 });
      },
    );
    // Two accounts may differ by that alone: neither ever receives the work of the other.
    test.each([
      ['amber', 'Amber'],
      ['h\u00e9l', 'he\u0301l'],
      ['amber', 'amber '],
      ['amber', '\u0430mber'],
    ])('%j and %j are two persons', async (first, second) => {
      const person = (username: string) => {
        service.portal.answer = async () => Response.json({ username });
        return service.as(randomUUID());
      };
      const usual = service.portal.answer;
      try {
        const one = person(first);
        const url = await open(one);
        const two = person(second);
        expect((await two('GET', url)).status).toBe(404);
        expect((await one('GET', url)).status).toBe(200);
      } finally {
        service.portal.answer = usual;
      }
    });
  });

  test('a definition stored by a more recent service is not declared invalid for good', async () => {
    const url = await open(amber);
    const id = url.split('/').at(-1);
    await sql`update definitions set definition = jsonb_set(definition, '{schemaVersion}', '99') where id = ${id}::uuid`.execute(
      database,
    );
    for (const answer of [await amber('GET', url), await amber('PATCH', url, retitle('Deux', 1))])
      expect(answer).toMatchObject({ status: 503, body: { error: 'unavailable' } });
  });
  test('a stored definition that nobody can read is named in the log, and told apart from a silent service', async () => {
    // Another person: `amber` is close to the requests of one minute.
    const coral = service.as('coral');
    const url = await open(coral);
    const id = url.split('/').at(-1);
    const { body: version } = await coral('POST', `${url}/versions`, { name: 'Secret' });
    await sql`update definitions set definition = '{"schemaVersion":1,"title":{"text":"Secret"}}' where id = ${id}::uuid`.execute(
      database,
    );
    await sql`update definition_versions set definition = '{}' where id = ${version.id}::uuid`.execute(
      database,
    );
    const lines = () =>
      service
        .log()
        .split('\n')
        .filter((line) => line.includes(`"reason":"unreadable definition ${id}"`)).length;
    const unreadable = { status: 500, body: { error: 'unreadable' } };
    expect(await coral('GET', url)).toMatchObject(unreadable);
    expect(lines()).toBe(1);
    expect(await coral('PATCH', url, retitle('Deux', 1))).toMatchObject(unreadable);
    expect(await coral('GET', `${url}/versions/${version.id}`)).toMatchObject(unreadable);
    expect(await coral('POST', `${url}/versions/${version.id}/restore`)).toMatchObject(unreadable);
    expect(service.log()).not.toContain('Secret');
  });
  describeWithDatabase('written by the first application', () => {
    // Someone else: the requests of one person are counted.
    const coral = service.as('coral');
    /** As the first service stored it, with the lock held. */
    const stored = async (definition: object) => {
      const url = await open(coral);
      await sql`update definitions set definition = ${JSON.stringify(definition)}::jsonb where id = ${url.split('/').at(-1)}::uuid`.execute(
        database,
      );
      return url;
    };
    const rowOf = async (url: string) =>
      (
        await sql<{
          definition: object;
        }>`select definition from definitions where id = ${url.split('/').at(-1)}::uuid`.execute(database)
      ).rows[0]?.definition;

    test('is read as the current version, several at a time, and the row stays as it was', async () => {
      const second = migrate(VERSION_1['every-type'], undefined, 2) as Definition;
      for (const definition of [...Object.values(VERSION_1), second]) {
        const url = await stored(definition);
        const answers = await Promise.all([coral('GET', url), coral('GET', url), coral('GET', url)]);
        for (const { status, body } of answers)
          expect([status, body.revision, body.definition]).toEqual([200, 1, parseDefinition(definition)]);
        expect(await rowOf(url)).toEqual(definition);
      }
    });
    test('is changed, named, restored and copied without losing a block', async () => {
      const before = VERSION_1['every-type'];
      const now = parseDefinition(before);
      const url = await stored(before);
      const { body: version } = await coral('POST', `${url}/versions`, { name: 'Avant' });
      expect((await coral('GET', `${url}/versions/${version.id}`)).body.definition).toEqual(now);
      expect(await coral('PATCH', url, retitle('Deux', 1))).toMatchObject({ body: { revision: 2 } });
      expect(await rowOf(url)).toEqual({ ...now, title: { ...now.title, text: 'Deux' } });
      const restored = await coral('POST', `${url}/versions/${version.id}/restore`);
      expect(restored).toMatchObject({ status: 200, body: { revision: 3 } });
      expect(await rowOf(url)).toEqual(now);
      // An old page that makes a copy.
      const copy = await coral('POST', '/api/definitions', { definition: before, layout: null });
      expect([copy.status, copy.body.definition]).toEqual([201, now]);
    });
    test('a change of an old page is refused as a conflict, and nothing is written', async () => {
      const url = await stored(version1());
      const { schemaVersion: _, ...old } = retitle('Deux', 1);
      const conflict = { status: 409, body: { error: 'conflict', revision: 1 } };
      expect(await coral('PATCH', url, old)).toMatchObject(conflict);
      expect(await coral('PATCH', url, { ...old, schemaVersion: SCHEMA_VERSION + 1 })).toMatchObject(
        conflict,
      );
      expect(await rowOf(url)).toEqual(version1());
      expect(await changesOf(url)).toEqual([]);
    });
    test('a change stored before the update is known again under its identifier', async () => {
      const url = await open(coral);
      const { schemaVersion: _, ...old } = retitle('Deux', 1);
      await coral('PATCH', url, { ...old, schemaVersion: SCHEMA_VERSION });
      expect(await coral('PATCH', url, old)).toMatchObject({ status: 200, body: { revision: 2 } });
      expect(await changesOf(url)).toHaveLength(1);
    });
  });
  test('stores the largest definition', async () => {
    const definition = withTables(...['a', 'b', 'c', 'd'].map((id) => table(id, 'abcdefg')));
    const { status, body } = await amber('POST', '/api/definitions', { definition, layout: null });
    expect(status).toBe(201);
    expect((await amber('GET', `/api/definitions/${body.id}`)).body.definition).toEqual(definition);
  });
});
