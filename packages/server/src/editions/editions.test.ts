import { createHash, randomUUID } from 'node:crypto';
import { type DataResult, DEFAULT_THEME, type Definition, exportRequestSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, expect, test, vi } from 'vitest';
import { indicatorOf } from '../../../core/src/create/testing/index.ts';
import { COMPUTED_1 } from '../../../core/src/schema/testing/computed-1.ts';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { createFiles } from '../files/store.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { config, fakePortal, open, retitle, startService, titled } from '../testing/service.ts';

const MB = 1024 * 1024;
const PDF = Buffer.from('%PDF-accessible');
const LAYER = 'https://server.example:6443/arcgis/rest/services/repairs/MapServer/0';
const INDICATOR = indicatorOf('repairs', { source: { layerUrl: LAYER, label: 'Atelier' } });

const documentOf = (revision = 1, changes: object = {}) => ({
  ...{ version: 2, title: 'Titre secret', language: 'fr', bleed: 0, theme: DEFAULT_THEME },
  ...{ pages: [{ title: 'Page 1', format: 'square', blocks: [] }], files: [] },
  metadata: {
    ...{ author: 'Zoé Exemple', date: '2026-01-15T10:00:00.000Z', revision },
    ...{ sources: [], dataDate: null },
  },
  ...changes,
});
const RESULT: DataResult = {
  ...{ indicator: 'repairs@2', name: 'Réparations', unit: '', decimals: 0, additivity: 'sum' },
  ...{ direction: 'neutral', period: null, grouping: { kind: 'none' }, compare: 'none' },
  ...{ points: [{ key: 'all', label: 'Ensemble', value: 1240 }], total: 1240 },
  source: { label: 'Atelier', updatedAt: null, queriedAt: '2026-01-15T10:00:00.000Z' },
};
const RESULTS = [{ block: 'figure', result: RESULT }];
const WITH_FIGURE: Definition = {
  ...titled('Titre secret'),
  pages: [
    {
      id: 'page-1',
      grid: null,
      blocks: [
        {
          ...{
            id: 'figure',
            type: 'kpi',
            kind: 'figure',
            mode: 'auto',
            alt: null,
            group: null,
            label: null,
            target: null,
          },
          placement: { mode: 'grid', slot: 'hero', order: 0, span: null },
          data: {
            from: 'catalogue',
            request: {
              ...{ indicator: 'repairs@2', groupBy: { kind: 'none' }, compare: 'none', splitBy: null },
              ...{ with: [], reference: null, normaliseBy: null, spread: false, filter: null },
            },
          },
        },
      ],
    },
  ],
};

type Asked = { body: string; signal: AbortSignal };

describeWithDatabase('the frozen editions', () => {
  const context = useDatabase();
  const { database } = context.open();
  const portal = fakePortal();
  const asked: Asked[] = [];
  const fileOf = (body: Buffer | ReadableStream<Buffer>, size = Buffer.isBuffer(body) ? body.length : 0) =>
    new Response(body as BodyInit, { headers: { 'content-length': String(size) } });
  const make = async (_: Asked): Promise<Response> => fileOf(PDF);
  const renderer = { answer: make };
  const fetch = async (url: URL | string, init: RequestInit) => {
    if (!String(url).startsWith('http://render.example')) return portal.fetch(url, init);
    const request = { body: await new Response(init.body).text(), signal: init.signal as AbortSignal };
    asked.push(request);
    return renderer.answer(request);
  };
  const service = startService(database, { fetch });
  const { clock } = service;
  const files = createFiles({ database, now: () => new Date(clock.now), newId: () => randomUUID() });
  afterEach(() => {
    vi.restoreAllMocks();
    renderer.answer = make;
    asked.length = 0;
    // Another minute for the limit of requests.
    clock.now += 60_000;
  });

  const person = async (definition = WITH_FIGURE) => {
    const username = `person-${randomUUID()}`;
    const call = service.as(username);
    const url = await open(call, definition);
    return { username, call, url, id: url.split('/').at(-1) as string };
  };
  const publish = () =>
    database
      .insertInto('catalogue_entries')
      .values({
        ...{ kind: 'indicator', id: 'repairs', version: 2, content: JSON.stringify(INDICATOR) },
        ...{ retired: false, created_at: new Date() },
      })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
  const requestOf = (changes: object = {}) => ({
    ...{ name: 'Janvier secret', document: documentOf(), results: RESULTS },
    ...changes,
  });
  const freeze = async ({ call, url }: Awaited<ReturnType<typeof person>>, changes: object = {}) => {
    await publish();
    return call('POST', `${url}/editions`, requestOf(changes));
  };
  const get = (username: string, url: string) =>
    service.app.inject({
      method: 'GET',
      url,
      headers: { 'x-esri-authorization': `Bearer token-${username}` },
    });
  const left = async (username: string) => ({
    files: await database.selectFrom('files').select('id').where('owner', '=', username).execute(),
    editions: await database.selectFrom('editions').select('id').where('author', '=', username).execute(),
    exports: await database.selectFrom('exports').select('id').where('author', '=', username).execute(),
  });
  const NOTHING = { files: [], editions: [], exports: [] };

  test('frozen during a transfer, its files go to who has the infographic now', async () => {
    const [someone, next] = [await person(), await person()];
    portal.groups.jade = [config.adminGroupId as string];
    const jade = service.as('jade');
    for (const call of [someone.call, next.call]) await call('GET', '/api/settings');
    const names = { from: someone.username, to: next.username };
    renderer.answer = async (request) => {
      const counts = (await jade('GET', `/api/transfer?from=${names.from}`)).body;
      expect((await jade('POST', '/api/transfer', { ...names, counts })).status).toBe(200);
      return make(request);
    };
    const { status, body } = await freeze(someone);
    expect(status).toBe(201);
    expect(body.files).toHaveLength(2);
    for (const { id } of body.files) {
      expect((await get(next.username, `/api/files/${id}`)).statusCode).toBe(200);
      expect((await get(someone.username, `/api/files/${id}`)).statusCode).toBe(404);
    }
  });
  test('keeps the document as it was sent, the accessible PDF, the figures and the layers', async () => {
    const someone = await person();
    const { status, body, headers } = await freeze(someone);
    expect(status).toBe(201);
    expect(headers['cache-control']).toBe('no-store');
    const document = JSON.stringify(documentOf());
    expect(body).toEqual({
      ...{ id: expect.any(String), name: 'Janvier secret', revision: 1, author: someone.username },
      createdAt: new Date(clock.now).toISOString(),
      files: [
        { id: expect.any(String), output: 'document', size: Buffer.byteLength(document) },
        { id: expect.any(String), output: 'pdf-accessible', size: PDF.length },
      ],
    });
    // The very same bytes are drawn and kept.
    expect(asked.map(({ body }) => body)).toEqual([`{"output":"pdf-accessible","document":${document}}`]);
    const [kept, pdf] = await Promise.all(
      body.files.map(({ id }: { id: string }) => get(someone.username, `/api/files/${id}`)),
    );
    expect(kept.payload).toBe(document);
    expect(kept.headers['content-type']).toMatch(/^application\/json/);
    expect(pdf.rawPayload.equals(PDF)).toBe(true);

    expect((await someone.call('GET', `${someone.url}/editions`)).body).toEqual({ items: [body] });
    expect((await someone.call('GET', `/api/editions/${body.id}`)).body).toEqual({
      ...body,
      ...{ definitionId: someone.id, definition: WITH_FIGURE, results: RESULTS },
    });
    const { sources } = await database
      .selectFrom('editions')
      .select('sources')
      .where('id', '=', body.id)
      .executeTakeFirstOrThrow();
    expect(sources).toEqual([LAYER]);
    const trace = await database
      .selectFrom('exports')
      .selectAll()
      .where('author', '=', someone.username)
      .execute();
    expect(trace).toMatchObject([
      {
        ...{ output: 'pdf-accessible', revision: 1, file_id: body.files[1].id },
        sha256: createHash('sha256').update(PDF).digest('hex'),
      },
    ]);
    for (const word of ['secret', 'Zoé', someone.username]) expect(service.log()).not.toContain(word);
  });
  test('finds the document in the request wherever it is, and whatever a text holds', async () => {
    const someone = await person();
    await publish();
    const tricky = JSON.stringify(documentOf(1, { title: 'a "document":{ \\' }));
    const payload = `{ "results" : [] ,"n\\u0061me":"\\"document\\": 1 }", "document" :${tricky}\n}`;
    const response = await service.app.inject({
      ...{ method: 'POST', url: `${someone.url}/editions`, payload },
      headers: {
        'x-esri-authorization': `Bearer token-${someone.username}`,
        'content-type': 'application/json',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().name).toBe('"document": 1 }');
    expect(asked[0]?.body).toBe(`{"output":"pdf-accessible","document":${tricky}}`);
  });
  test('keeps the layers of the zonings too, up to the widest', async () => {
    const { parameters } = WITH_FIGURE;
    const located = { ...WITH_FIGURE, parameters: { ...parameters, entity: { level: 'zone', code: 'Z1' } } };
    const { body } = await freeze(await person(located));
    const { sources } = await database
      .selectFrom('editions')
      .select('sources')
      .where('id', '=', body.id)
      .executeTakeFirstOrThrow();
    expect(sources).toEqual([
      LAYER,
      ...config.deployment.zonings.map(({ source }: { source: { layerUrl: string } }) => source.layerUrl),
    ]);
  });
  test('does not change when the infographic does', async () => {
    const someone = await person();
    const { body } = await freeze(someone);
    const before = await someone.call('GET', `/api/editions/${body.id}`);
    // The lock is that of the tab that opened it.
    expect((await someone.call('PATCH', someone.url, retitle('Autre', 1))).status).toBe(200);
    await database.updateTable('catalogue_entries').set({ retired: true }).execute();
    expect((await someone.call('GET', `/api/editions/${body.id}`)).body).toEqual(before.body);
    const document = await get(someone.username, `/api/files/${body.files[0].id}`);
    expect(document.payload).toBe(JSON.stringify(documentOf()));
  });
  test('asked again with the identifier that its application chose, it is the same one', async () => {
    const [someone, other] = [await person(), await person()];
    const chosen = randomUUID();
    const ask = ({ call, url }: typeof someone, id = chosen) =>
      call('POST', `${url}/editions?id=${id}`, requestOf());
    await publish();
    const made = await ask(someone);
    expect(made).toMatchObject({ status: 201, body: { id: chosen } });
    // Even once the page changed, and with nothing left for today: it is there already.
    expect((await someone.call('PATCH', someone.url, retitle('Autre', 1))).status).toBe(200);
    await sql`insert into audit (at, actor, action, detail)
      select ${new Date(clock.now)}::timestamptz, ${someone.username}, 'export', '{}' from generate_series(1, 60)`.execute(
      database,
    );
    expect(await ask(someone)).toMatchObject({ status: 200, body: made.body });
    expect(asked).toHaveLength(1);
    expect((await left(someone.username)).editions).toEqual([{ id: chosen }]);
    // Nobody else takes it, nor learns anything of it.
    const refused = await ask(other);
    expect(refused).toMatchObject({ status: 400, body: { error: 'invalid' } });
    expect(JSON.stringify(refused.body)).not.toContain('secret');
    expect((await ask(other, 'not-one' as typeof chosen)).status).toBe(400);
    expect(await left(other.username)).toEqual(NOTHING);
  });
  test('never changes, not even in the database', async () => {
    const someone = await person();
    const { body } = await freeze(someone);
    const id = body.id as string;
    const file = body.files[0].id as string;
    await expect(
      sql`update editions set name = 'x' where id = ${id}::uuid`.execute(database),
    ).rejects.toThrow('never changes');
    await expect(
      sql`update files set sha256 = 'x' where id = ${file}::uuid`.execute(database),
    ).rejects.toThrow('never changes');
    await expect(
      sql`delete from definitions where id = ${someone.id}::uuid`.execute(database),
    ).rejects.toThrow('editions');
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const)
      expect((await someone.call(method, `/api/editions/${id}`, { name: 'x' })).status).toBe(404);
    // A transfer changes the person of a file, and nothing else.
    await sql`update files set owner = 'other' where id = ${file}::uuid`.execute(database);
    // Removed for good: the edition first, and all goes.
    await sql`delete from editions where id = ${id}::uuid`.execute(database);
    await sql`delete from definitions where id = ${someone.id}::uuid`.execute(database);
    expect((await left(someone.username)).files).toEqual([]);
  });

  test.each<[string, object, number, string]>([
    ['of an earlier revision', { document: documentOf(1) }, 409, 'conflict'],
    ['of a later revision', { document: documentOf(3) }, 400, 'invalid'],
    ['without a name', { document: documentOf(2), name: ' ' }, 400, 'invalid'],
    [
      'with the result of no block',
      { document: documentOf(2), results: [{ block: 'other', result: RESULT }] },
      400,
      'invalid',
    ],
    [
      'with results above 2 MB',
      {
        document: documentOf(2),
        results: [{ block: 'figure', result: { ...RESULT, name: 'a'.repeat(2 * MB) } }],
      },
      413,
      'too-large',
    ],
    [
      'with a long text that the database cannot store',
      {
        document: documentOf(2),
        results: [{ block: 'figure', result: { ...RESULT, name: '\u0000'.repeat(200_001 / 6 + 1) } }],
      },
      400,
      'invalid',
    ],
  ])('refuses a page %s', async (_label, changes, status, error) => {
    const someone = await person();
    await someone.call('PATCH', someone.url, retitle('Autre', 1));
    expect(await freeze(someone, changes)).toMatchObject({ status, body: { error } });
    expect(asked).toEqual([]);
    expect(await left(someone.username)).toEqual(NOTHING);
  });
  test('refuses a page whose indicator is unknown: its layers could not be told', async () => {
    const definition = structuredClone(WITH_FIGURE);
    const [block] = definition.pages[0]?.blocks ?? [];
    if (block?.type === 'kpi' && block.data.from === 'catalogue') block.data.request.indicator = 'repairs@9';
    const someone = await person(definition);
    expect(await freeze(someone)).toMatchObject({ status: 500, body: { error: 'unreadable' } });
    expect(asked).toEqual([]);
  });
  test('a statistic of its author: refused on a protected layer, else its layer is one of the sources', async () => {
    const pageOn = (source: typeof INDICATOR.source) => {
      const definition = structuredClone(WITH_FIGURE);
      const [block] = definition.pages[0]?.blocks ?? [];
      if (block?.type === 'kpi') block.data = ownData('figure', { source });
      return definition;
    };
    const other = 'https://server.example:6443/arcgis/rest/services/parts/MapServer/0';
    const source = { layerUrl: other, label: 'Pièces' };
    const publishParts = (version: number, disclosureThreshold: number | null) => {
      const content = JSON.stringify({ ...INDICATOR, id: 'parts', version, source, disclosureThreshold });
      const row = { kind: 'indicator' as const, id: 'parts', version, content };
      return database
        .insertInto('catalogue_entries')
        .values({ ...row, retired: false, created_at: new Date() })
        .execute();
    };
    // The catalogue does not offer its layer.
    expect((await freeze(await person(pageOn(source)))).status).toBe(400);
    await publishParts(1, null);
    const author = await person(pageOn(source));
    const { status, body } = await freeze(author);
    expect(status).toBe(201);
    const { sources } = await database
      .selectFrom('editions')
      .select('sources')
      .where('id', '=', body.id)
      .executeTakeFirstOrThrow();
    expect(sources).toEqual([other]);

    asked.length = 0;
    await publishParts(2, 5);
    // Nor a new file of the edition that was frozen before.
    const again = await author.call('POST', `/api/editions/${body.id}/files`, { output: 'png' });
    expect(again).toMatchObject({ status: 400, body: { error: 'invalid' } });
    expect(await freeze(await person(pageOn(source)))).toMatchObject({
      ...{ status: 400, body: { error: 'invalid' } },
    });
    expect(asked).toEqual([]);
  });
  test('the infographic and the editions of another person do not exist, nor do those of the bin', async () => {
    const [someone, other] = [await person(), await person()];
    const { body } = await freeze(someone);
    const addresses = (changes = {}) =>
      [
        ['POST', `${someone.url}/editions`, requestOf(changes)],
        ['GET', `${someone.url}/editions`],
        ['GET', `/api/editions/${body.id}`],
        ['POST', `/api/editions/${body.id}/files`, { output: 'png' }],
        ['GET', `/api/files/${body.files[0].id}`],
      ] as const;
    const missing = { status: 404, body: { error: 'not-found' } };
    asked.length = 0;
    for (const [method, url, payload] of addresses())
      expect(await other.call(method, url, payload)).toMatchObject(missing);
    await someone.call('DELETE', someone.url);
    for (const [method, url, payload] of addresses())
      expect(await someone.call(method, url, payload)).toMatchObject(missing);
    expect(await someone.call('GET', '/api/editions/unknown')).toMatchObject(missing);
    expect(asked).toEqual([]);
  });

  const cut = () =>
    new ReadableStream<Buffer>({
      start: (controller) => controller.enqueue(PDF),
      pull: (controller) => controller.error(new TypeError('secret detail')),
    });
  test.each<[string, number, string, () => Promise<Response>]>([
    ['fails', 503, 'unavailable', async () => new Response(null, { status: 500 })],
    ['takes too long', 504, 'export-timeout', async () => new Response(null, { status: 504 })],
    ['stops midway', 503, 'unavailable', async () => fileOf(cut(), 100)],
    ['gives a file shorter than it says', 503, 'unavailable', async () => fileOf(PDF, 100)],
  ])('a renderer that %s leaves neither edition nor file', async (_label, status, error, answer) => {
    const someone = await person();
    renderer.answer = answer;
    expect(await freeze(someone)).toMatchObject({ status, body: { error } });
    expect(await left(someone.username)).toEqual(NOTHING);
    expect(service.log()).not.toContain('secret detail');
  });
  test('a document lost while the page is drawn leaves nothing that can be seen', async () => {
    const someone = await person();
    renderer.answer = async () => {
      // The document is stored by now.
      expect((await left(someone.username)).files).toHaveLength(1);
      await sql`delete from files where owner = ${someone.username}`.execute(database);
      return fileOf(PDF);
    };
    expect((await freeze(someone)).status).toBe(503);
    expect(await left(someone.username)).toEqual(NOTHING);
  });
  test('is refused without room, before and after the page is drawn', async () => {
    const someone = await person();
    const document = Buffer.byteLength(JSON.stringify(documentOf()));
    const weigh = (size: number) =>
      sql`insert into files (id, owner, output, type, size, sha256, created_at)
        values (${randomUUID()}::uuid, ${someone.username}, 'pdf', 'application/pdf', ${size}, '', now())`.execute(
        database,
      );
    // Room for the document, but not for the PDF beside it.
    await weigh(2 * 1024 * MB - 1);
    expect(await freeze(someone)).toMatchObject({ status: 429, body: { error: 'storage-quota' } });
    expect(asked).toEqual([]);
    await sql`delete from files where owner = ${someone.username}`.execute(database);
    await weigh(2 * 1024 * MB - document - 1);
    expect(await freeze(someone)).toMatchObject({ status: 429, body: { error: 'storage-quota' } });
    expect(asked).toHaveLength(1);
    expect(await left(someone.username)).toMatchObject({ files: [{}], editions: [], exports: [] });
  });
  test('takes one of the places of the exports, and counts in those of the day', async () => {
    const someone = await person();
    const release = Promise.withResolvers<Response>();
    renderer.answer = () => release.promise;
    const first = freeze(someone);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const second = await someone.call('POST', `${someone.url}/exports`, {
      ...{ output: 'pdf', document: documentOf() },
    });
    expect(second).toMatchObject({ status: 503, body: { error: 'busy' } });
    release.resolve(fileOf(PDF));
    expect((await first).status).toBe(201);
    await sql`insert into audit (at, actor, action, detail)
      select ${new Date(clock.now)}::timestamptz, ${someone.username}, 'export', '{}' from generate_series(1, 29)`.execute(
      database,
    );
    expect(await freeze(someone)).toMatchObject({ status: 429, body: { error: 'export-quota' } });
  });

  test('makes another kind of file from the document it kept, once', async () => {
    const someone = await person();
    const { body } = await freeze(someone);
    // More than one piece.
    const PNG = Buffer.alloc(200_000, 'png');
    renderer.answer = async () => fileOf(PNG);
    const url = `/api/editions/${body.id}/files`;
    const made = await someone.call('POST', url, { output: 'png' });
    expect(made).toMatchObject({ status: 201, body: { output: 'png', size: PNG.length } });
    expect(asked[1]?.body).toBe(`{"output":"png","document":${JSON.stringify(documentOf())}}`);
    const file = await get(someone.username, `/api/files/${made.body.id}`);
    expect([file.headers['content-type'], file.rawPayload.equals(PNG)]).toEqual(['image/png', true]);
    // Asked again: the first one stays.
    const again = await someone.call('POST', url, { output: 'png' });
    expect(again).toMatchObject({ status: 200, body: made.body });
    expect(asked).toHaveLength(2);
    const { items } = (await someone.call('GET', `${someone.url}/editions`)).body;
    expect(items[0].files.map(({ output }: { output: string }) => output)).toEqual([
      ...['document', 'pdf-accessible', 'png'],
    ]);
    expect((await left(someone.username)).exports).toHaveLength(2);
    expect((await someone.call('POST', url, { output: 'document' })).status).toBe(400);
    const audited = database.selectFrom('audit').selectAll().where('actor', '=', someone.username);
    expect(await audited.orderBy('id').execute()).toMatchObject([
      { action: 'edition', target: someone.id, detail: { revision: 1 } },
      { action: 'export', target: someone.id, detail: { output: 'png', revision: 1 } },
    ]);
  });
  test('makes another file from a document that version 1 of the application kept', async () => {
    const someone = await person();
    const { body } = await freeze(someone, { document: COMPUTED_1 });
    const url = `/api/editions/${body.id}/files`;
    expect(await someone.call('POST', url, { output: 'png' })).toMatchObject({ status: 201 });
    // Kept as it was written, and read by the renderer.
    const sent = JSON.parse(asked[1]?.body as string);
    expect(sent).toEqual({ output: 'png', document: COMPUTED_1 });
    expect(exportRequestSchema.parse(sent).document).toMatchObject({ version: 2, title: 'Sans titre' });
  });
  test('keeps the figures of every page of the infographic', async () => {
    const [page] = WITH_FIGURE.pages;
    const pages = [{ id: 'page-0', grid: null, blocks: [] }, page] as Definition['pages'];
    expect((await freeze(await person({ ...WITH_FIGURE, pages }))).status).toBe(201);
  });
  test('its files do not expire', async () => {
    const someone = await person();
    const { body } = await freeze(someone);
    clock.now += 10 * 365 * 24 * 3_600_000;
    await files.removeExpired();
    for (const { id } of body.files)
      expect((await get(someone.username, `/api/files/${id}`)).statusCode).toBe(200);
  });
});
