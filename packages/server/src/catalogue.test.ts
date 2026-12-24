import { randomUUID } from 'node:crypto';
import { type CatalogueKind, type Indicator, SKINS } from '@mapstudio/core';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { createCatalogue } from './catalogue/store.ts';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { type Call, config, startService } from './testing/service.ts';

const REPAIRS: Indicator = {
  id: 'repairs',
  version: 1,
  subject: 'workshop',
  name: 'Réparations',
  definition: 'Nombre de vélos réparés.',
  keywords: [],
  icon: null,
  updateEvery: null,
  source: {
    layerUrl: 'https://server.example:6443/arcgis/rest/services/Repairs/MapServer/0',
    label: 'Suivi',
  },
  measure: { kind: 'count' },
  date: null,
  entityFields: { zone: 'zone_code' },
  dimensions: [{ id: 'zone', name: 'Zone', field: 'zone_code', zoning: 'zone' }],
  references: [{ id: 'sector', label: 'Secteur', level: 'sector', source: null }],
  sentence: null,
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: null,
};
const SUBJECT = { id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null };
const SKIN = { ...(SKINS[0] as (typeof SKINS)[number]), id: 'house' };
const fresh = (changes: object = {}) => ({ ...REPAIRS, id: `i-${randomUUID()}`, ...changes });

describeWithDatabase('the catalogue', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  Object.assign(service.portal.groups, { dana: [config.dataGroupId], ada: [config.adminGroupId] });
  const [reader, dataManager, admin] = ['rita', 'dana', 'ada'].map((name) => service.as(name)) as [
    Call,
    Call,
    Call,
  ];
  const publish = (call: Call, kind: CatalogueKind, body: unknown) =>
    call('POST', `/api/catalogue/${kind}`, body);
  const retire = (call: Call, id: string, base: number, retired = true) =>
    call('POST', `/api/catalogue/indicator/${id}/retire`, { base, retired });
  const read = async (call: Call, kind: CatalogueKind, id: string, version: number) =>
    (await call('GET', `/api/catalogue/${kind}/${id}/${version}`)).body;
  const settings = async (call: Call) => (await call('GET', '/api/settings')).body;
  const listed = async (id: string) =>
    (await settings(reader)).indicators.find((indicator: Indicator) => indicator.id === id);
  const count = async () =>
    (await sql<{ count: number }>`select count(*)::int as count from catalogue_entries`.execute(database))
      .rows[0]?.count;

  test('the settings hold the deployment, and the rights of the person', async () => {
    expect(await reader('GET', '/api/settings')).toMatchObject({
      status: 200,
      body: {
        ...{ trustedUrls: config.trustedUrls, timeZone: 'Etc/UTC', subjects: [], indicators: [], skins: [] },
        ...{ ...config.deployment, rights: [] },
      },
    });
    expect((await settings(dataManager)).rights).toEqual(['indicators']);
    expect((await settings(admin)).rights).toEqual(['indicators', 'settings']);
  });
  test('publishing writes a new version and leaves the old one as it was', async () => {
    expect(await publish(dataManager, 'indicator', { base: null, content: REPAIRS })).toMatchObject({
      status: 200,
      body: { version: 1 },
    });
    const renamed = { ...REPAIRS, version: 2, name: 'Réparations terminées' };
    expect(await publish(dataManager, 'indicator', { base: 1, content: renamed })).toMatchObject({
      status: 200,
      body: { version: 2 },
    });
    const createdAt = new Date(service.clock.now).toISOString();
    expect(await read(reader, 'indicator', 'repairs', 1)).toEqual({
      ...{ kind: 'indicator', id: 'repairs', version: 1, retired: false, createdAt },
      content: REPAIRS,
    });
    expect((await settings(reader)).indicators).toEqual([renamed]);
    const { body } = await reader('GET', '/api/catalogue/indicator');
    expect(body.items).toMatchObject([{ id: 'repairs', version: 2, content: renamed }]);
  });
  test('subjects and skins too, each with its own right', async () => {
    expect((await publish(dataManager, 'subject', { base: null, content: SUBJECT })).status).toBe(200);
    expect((await publish(admin, 'skin', { base: null, content: SKIN })).status).toBe(200);
    expect(await settings(reader)).toMatchObject({ subjects: [SUBJECT], skins: [SKIN] });
  });
  test('without the right, nothing is written', async () => {
    const forbidden = { status: 403, body: { error: 'forbidden' } };
    const before = await count();
    for (const [call, kind, content] of [
      [reader, 'indicator', fresh()],
      [reader, 'subject', { ...SUBJECT, id: 'other' }],
      [reader, 'skin', { ...SKIN, id: 'other' }],
      [dataManager, 'skin', { ...SKIN, id: 'other' }],
      // Refused before its body is looked at.
      [reader, 'indicator', { any: 'thing' }],
    ] as const)
      expect(await publish(call, kind, { base: null, content })).toMatchObject(forbidden);
    expect(await retire(reader, 'repairs', 2)).toMatchObject(forbidden);
    expect(
      await dataManager('POST', '/api/catalogue/skin/house/retire', { base: 1, retired: true }),
    ).toMatchObject(forbidden);
    expect(await count()).toBe(before);
    expect(await listed('repairs')).toBeDefined();
  });
  test('without groups in the settings, nobody has a right', async () => {
    const own = startService(database, { config: { ...config, adminGroupId: null, dataGroupId: null } });
    own.portal.groups.ada = ['', 'null', 'undefined', 'a'.repeat(32)];
    expect((await settings(own.as('ada'))).rights).toEqual([]);
    for (const kind of ['subject', 'indicator', 'skin'] as const)
      expect((await publish(own.as('ada'), kind, { base: null, content: fresh() })).status).toBe(403);
  });
  test('a group left at the Portal takes the right away after 5 minutes', async () => {
    service.portal.groups.lena = [config.dataGroupId as string];
    const lena = service.as('lena');
    expect((await publish(lena, 'indicator', { base: null, content: fresh() })).status).toBe(200);
    service.portal.groups.lena = [];
    service.clock.now += 5 * 60_000;
    expect((await publish(lena, 'indicator', { base: null, content: fresh() })).status).toBe(403);
  });

  const { disclosureThreshold: _, ...undecided } = REPAIRS;
  let deep: unknown = 1;
  for (let i = 0; i < 41; i++) deep = [deep];
  test.each<[string, unknown, string]>([
    [
      'no disclosure threshold',
      { base: null, content: { ...undecided, id: 'x' } },
      '/content/disclosureThreshold',
    ],
    ['no subject', { base: null, content: fresh({ subject: null }) }, '/content/subject'],
    ['another first version', { base: null, content: fresh({ version: 2 }) }, '/content/version'],
    ['another next version', { base: 2, content: { ...REPAIRS, version: 4 } }, '/content/version'],
    ['the identifier of no entry', { base: 2, content: fresh({ version: 3 }) }, '/content/id'],
    [
      'an unknown zoning in a dimension',
      { base: null, content: fresh({ dimensions: [{ ...REPAIRS.dimensions[0], zoning: 'gone' }] }) },
      '/content/dimensions/0/zoning',
    ],
    [
      'an unknown zoning in a reference',
      { base: null, content: fresh({ references: [{ ...REPAIRS.references[0], level: 'gone' }] }) },
      '/content/references/0/level',
    ],
    [
      'an unknown zoning of the entities',
      { base: null, content: fresh({ entityFields: { gone: 'code' } }) },
      '/content/entityFields/gone',
    ],
    [
      '50,001 values',
      { base: null, content: fresh({ keywords: Array.from({ length: 50_001 }, () => 1) }) },
      '/content',
    ],
    ['41 levels', { base: null, content: deep }, '/content'],
    ['a character that PostgreSQL refuses', { base: null, content: fresh({ name: 'a\u0000' }) }, '/content'],
    ['no base', { content: REPAIRS }, '/base'],
    ['no object', [], ''],
  ])('refuses %s, and says where', async (_label, body, path) => {
    const before = await count();
    expect(await publish(dataManager, 'indicator', body)).toMatchObject({
      status: 400,
      body: { error: 'invalid', path },
    });
    expect(await count()).toBe(before);
  });
  test('a skin of the application cannot be replaced', async () => {
    for (const content of SKINS)
      expect(await publish(admin, 'skin', { base: null, content })).toMatchObject({
        status: 400,
        body: { error: 'invalid', path: '/content/id' },
      });
  });
  test('what does not exist is not found', async () => {
    for (const path of [
      'template',
      'indicator/repairs/9',
      'indicator/gone/1',
      'skin/repairs/1',
      'indicator/repairs/01',
      'indicator/%C3%A9/1',
    ])
      expect([path, (await reader('GET', `/api/catalogue/${path}`)).status]).toEqual([path, 404]);
    expect((await publish(admin, '__proto__' as CatalogueKind, { base: null })).status).toBe(404);
    expect((await retire(dataManager, 'gone', 1)).status).toBe(404);
  });

  test('of two publications on the same base, one is refused and none is lost', async () => {
    for (let i = 0; i < 10; i++) {
      const content = fresh();
      for (const base of [null, 1]) {
        const version = (base ?? 0) + 1;
        const names = ['A', 'B', 'C'];
        const answers = await Promise.all(
          names.map((name) =>
            publish(dataManager, 'indicator', { base, content: { ...content, version, name } }),
          ),
        );
        expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409, 409]);
        const won = answers.findIndex(({ status }) => status === 200);
        expect((await read(reader, 'indicator', content.id, version)).content.name).toBe(names[won]);
        const { body } = answers.find(({ status }) => status === 409) as (typeof answers)[number];
        expect(body).toEqual({ error: 'conflict', revision: version });
      }
    }
  });
  test('an indicator retired leaves the settings, not the infographics', async () => {
    const content = fresh();
    const { id } = content;
    await publish(dataManager, 'indicator', { base: null, content });
    expect(await retire(dataManager, id, 1)).toMatchObject({ status: 200, body: { version: 1 } });
    expect(await listed(id)).toBe(undefined);
    expect(await read(reader, 'indicator', id, 1)).toMatchObject({ retired: true, content });
    const { body } = await reader('GET', '/api/catalogue/indicator');
    expect(body.items).toContainEqual(expect.objectContaining({ id, retired: true }));
    // A new version does not bring it back by itself.
    expect(
      (await publish(dataManager, 'indicator', { base: 1, content: { ...content, version: 2 } })).status,
    ).toBe(200);
    expect(await listed(id)).toBe(undefined);
    expect(await retire(dataManager, id, 1, false)).toMatchObject({ status: 409, body: { revision: 2 } });
    expect((await retire(dataManager, id, 2, false)).status).toBe(200);
    expect(await listed(id)).toMatchObject({ version: 2 });
    for (const body of [{}, { base: null, retired: true }, { base: 2, retired: 'yes' }])
      expect((await dataManager('POST', `/api/catalogue/indicator/${id}/retire`, body)).status).toBe(400);
  });
  test('retiring and publishing at once: neither is lost', async () => {
    for (let i = 0; i < 10; i++) {
      const content = fresh();
      await publish(dataManager, 'indicator', { base: null, content });
      const [published, retired] = await Promise.all([
        publish(dataManager, 'indicator', { base: 1, content: { ...content, version: 2 } }),
        retire(dataManager, content.id, 1),
      ]);
      expect(published.status).toBe(200);
      expect([200, 409]).toContain(retired.status);
      expect((await read(reader, 'indicator', content.id, 2)).retired).toBe(retired.status === 200);
    }
  });

  test('an unreadable row is left out, and named in the log without its content', async () => {
    const { id } = fresh();
    for (const [kind, content] of [
      ['indicator', { id, name: 'hidden-value' }],
      ['subject', 'hidden-value'],
      ['skin', null],
    ])
      await sql`insert into catalogue_entries (kind, id, version, content, retired, created_at)
        values (${kind}, ${id}, 1, ${JSON.stringify(content)}::jsonb, false, now())`.execute(database);
    service.lines.length = 0;
    const answer = await reader('GET', '/api/settings');
    expect(answer.status).toBe(200);
    expect(answer.body.indicators.length).toBeGreaterThan(0);
    expect(JSON.stringify(answer.body)).not.toContain(id);
    const lines = service.lines.map((line) => JSON.parse(line)).filter((line) => line.id === id);
    expect(lines.map(({ kind, version }) => [kind, version]).toSorted()).toEqual([
      ['indicator', 1],
      ['skin', 1],
      ['subject', 1],
    ]);
    expect((await reader('GET', '/api/catalogue/indicator')).status).toBe(200);
    expect((await reader('GET', `/api/catalogue/indicator/${id}/1`)).status).toBe(503);
    expect(service.log()).not.toContain('hidden-value');
    // The next version repairs it.
    expect(
      (await publish(dataManager, 'indicator', { base: 1, content: fresh({ id, version: 2 }) })).status,
    ).toBe(200);
    expect(await listed(id)).toBeDefined();
  });
  test('the log of a publication holds neither person, token, group nor content', async () => {
    service.lines.length = 0;
    service.clock.now += 5 * 60_000;
    await publish(dataManager, 'indicator', { base: null, content: fresh({ name: 'hidden-value' }) });
    await publish(dataManager, 'indicator', { base: null, content: { name: 'hidden-value' } });
    await publish(reader, 'indicator', { base: null, content: { name: 'hidden-value' } });
    expect(service.lines.length).toBeGreaterThan(3);
    expect(service.log()).not.toMatch(/hidden-value|token-|dana|rita|a{32}|d{32}/);
  });

  test('two services that start together fill an empty catalogue once', async () => {
    const seed = (indicators: Indicator[], db = database) =>
      createCatalogue({ database: db, now: () => new Date() }).seed(() => indicators);
    const rows = async () =>
      (
        await sql`select id, version, content->>'name' as name, created_by from catalogue_entries order by id, version`.execute(
          database,
        )
      ).rows;
    const both = [REPAIRS, { ...REPAIRS, id: 'stock', version: 3 }];
    const others = [1, 2, 3].map(() => context.open().database);
    for (let i = 0; i < 5; i++) {
      await sql`truncate catalogue_entries`.execute(database);
      await Promise.all(
        others.map((db, rank) => seed([{ ...REPAIRS, name: `N${rank}` }, both[1] as Indicator], db)),
      );
      expect(await rows()).toMatchObject([
        { id: 'repairs', version: 1, created_by: null },
        { id: 'stock', version: 3 },
      ]);
    }
    const before = await rows();
    await createCatalogue({ database, now: () => new Date() }).seed(() => {
      throw new Error('The file is read no more');
    });
    await seed([fresh()]);
    expect(await rows()).toEqual(before);
    // All or nothing. The first of two entries with the same reference counts, as before.
    await sql`truncate catalogue_entries`.execute(database);
    await expect(seed([REPAIRS, { ...REPAIRS, version: 0 }])).rejects.toThrow();
    expect(await rows()).toEqual([]);
    await seed([REPAIRS, { ...REPAIRS, name: 'Autre' }]);
    expect(await rows()).toMatchObject([{ id: 'repairs', name: 'Réparations' }]);
    await sql`truncate catalogue_entries`.execute(database);
    await seed([]);
    expect(await rows()).toEqual([]);
  });
  test('an indicator of the first file, without a subject, can be shown but not published as it is', async () => {
    const content = { ...REPAIRS, subject: null };
    await createCatalogue({ database, now: () => new Date() }).seed(() => [content]);
    expect(await listed('repairs')).toEqual(content);
    expect(
      await publish(dataManager, 'indicator', { base: 1, content: { ...content, version: 2 } }),
    ).toMatchObject({ status: 400, body: { path: '/content/subject' } });
  });
});
