import { randomUUID } from 'node:crypto';
import {
  type CatalogueKind,
  catalogueEntrySchema,
  type Indicator,
  indicatorSchema,
  publishResponseSchema,
  SKINS,
  withPageThreshold,
} from '@mapstudio/core';
import { sql } from 'kysely';
import { describe, expect, test } from 'vitest';
import { createCatalogue } from './catalogue/store.ts';
import { loadIndicators } from './config.ts';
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
/** The version `version` of the entry that a publication starts from. */
const from = (id: string, version: number) => ({ id, version });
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
  const insert = (kind: string, id: string, version: number, content: unknown, owner: string | null = null) =>
    sql`insert into catalogue_entries (kind, id, version, content, retired, owner, created_at)
      values (${kind}, ${id}, ${version}, ${JSON.stringify(content)}::jsonb, false, ${owner}, now())`.execute(
      database,
    );
  const count = async () =>
    (await sql<{ count: number }>`select count(*)::int as count from catalogue_entries`.execute(database))
      .rows[0]?.count;

  test('the settings hold the deployment, and the rights of the person', async () => {
    expect(await reader('GET', '/api/settings')).toMatchObject({
      status: 200,
      body: {
        ...{ trustedUrls: config.trustedUrls, publicUrls: config.publicUrls },
        ...{ timeZone: 'Etc/UTC', subjects: [], indicators: [], skins: [] },
        ownSkins: [],
        ...{ ...config.deployment, rights: [] },
      },
    });
    expect((await settings(dataManager)).rights).toEqual(['indicators']);
    expect((await settings(admin)).rights).toEqual(['indicators', 'settings']);
  });
  test('publishing writes a new version and leaves the old one as it was', async () => {
    const first = await publish(dataManager, 'indicator', { base: null, content: REPAIRS });
    expect(first).toMatchObject({ status: 200, body: { version: 1, retired: false } });
    expect(publishResponseSchema.parse(first.body)).toEqual(first.body);
    const renamed = { ...REPAIRS, version: 2, name: 'Réparations terminées' };
    expect(
      await publish(dataManager, 'indicator', { base: from('repairs', 1), content: renamed }),
    ).toMatchObject({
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
    expect(catalogueEntrySchema(indicatorSchema).array().parse(body.items)).toEqual(body.items);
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
  test('the threshold of any version protects its layer, that of a retired indicator too', async () => {
    const at = (name: string) => `https://server.example/arcgis/rest/services/${name}/MapServer/0`;
    const [lowered, gone, old, far] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()].map(at);
    const reading = (layerUrl = '') => ({ source: { layerUrl, label: 'Suivi' } });
    const first = fresh({ ...reading(lowered), disclosureThreshold: 11 });
    await publish(dataManager, 'indicator', { base: null, content: first });
    const second = { ...first, version: 2, disclosureThreshold: null };
    await publish(dataManager, 'indicator', { base: from(first.id, 1), content: second });
    const references = [{ id: 'all', label: 'Tout', level: null, ...reading(far) }];
    const retired = fresh({ ...reading(gone), references, disclosureThreshold: 5 });
    await publish(dataManager, 'indicator', { base: null, content: retired });
    await retire(dataManager, retired.id, 1);
    // Written by another version of the service, and nothing but its threshold can be read.
    await insert('indicator', `i-${randomUUID()}`, 1, { ...reading(old), disclosureThreshold: 7 });
    const { thresholds, protectedLayers } = await settings(reader);
    const found = [lowered, gone, far, old].map(
      (layer) => thresholds.find((one: { layer: string }) => one.layer === layer)?.threshold,
    );
    expect(found).toEqual([11, 5, 5, 7]);
    // For the maps, with the indicator to sign for.
    expect(protectedLayers).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ url: lowered, indicator: first.id, threshold: 11 }),
        expect.objectContaining({ url: gone, indicator: retired.id, threshold: 5 }),
      ]),
    );
  });
  test('a threshold that cannot be read closes its layer, for the figures and for the maps', async () => {
    for (const written of [{ disclosureThreshold: '5' }, {}]) {
      const layerUrl = `https://server.example/arcgis/rest/services/${randomUUID()}/MapServer/0`;
      const id = `i-${randomUUID()}`;
      const { disclosureThreshold: _, ...content } = REPAIRS;
      await insert('indicator', id, 1, { ...content, ...written, id, source: { layerUrl, label: 'Suivi' } });
      const { thresholds, protectedLayers } = await settings(reader);
      const threshold = expect.toSatisfy((found: number) => found > 1e9);
      expect(thresholds).toContainEqual({ layer: layerUrl, threshold });
      expect(protectedLayers).toContainEqual(
        expect.objectContaining({ url: layerUrl, indicator: id, threshold }),
      );
    }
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
    [
      'another next version',
      { base: from('repairs', 2), content: { ...REPAIRS, version: 4 } },
      '/content/version',
    ],
    [
      'the identifier of no entry',
      { base: from('repairs', 2), content: fresh({ version: 3 }) },
      '/content/id',
    ],
    ['a base without its identifier', { base: 2, content: { ...REPAIRS, version: 3 } }, '/base'],
    [
      '101 dimensions',
      {
        base: null,
        content: fresh({
          dimensions: Array.from({ length: 101 }, (_, i) => ({ ...REPAIRS.dimensions[0], id: `d${i}` })),
        }),
      },
      '/content/dimensions',
    ],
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
  test('the identifier of another entry never publishes over that entry', async () => {
    const [mine, other] = [fresh(), fresh()];
    for (const content of [mine, other]) await publish(dataManager, 'indicator', { base: null, content });
    const body = { base: from(mine.id, 1), content: { ...mine, id: other.id, version: 2 } };
    expect(await publish(dataManager, 'indicator', body)).toMatchObject({
      status: 400,
      body: { error: 'invalid', path: '/content/id' },
    });
    expect(await listed(other.id)).toEqual(other);
    const gone = fresh({ version: 2 });
    expect((await publish(dataManager, 'indicator', { base: from(gone.id, 1), content: gone })).status).toBe(
      404,
    );
  });
  test('one identifier in two kinds is two entries', async () => {
    const content = fresh();
    const { id } = content;
    const subject = { ...SUBJECT, id };
    await publish(dataManager, 'subject', { base: null, content: subject });
    expect((await publish(dataManager, 'indicator', { base: null, content })).status).toBe(200);
    expect(
      (await publish(dataManager, 'subject', { base: from(id, 1), content: { ...subject, version: 2 } }))
        .status,
    ).toBe(200);
    expect((await retire(dataManager, id, 1)).status).toBe(200);
    expect((await read(reader, 'subject', id, 2)).retired).toBe(false);
    expect(await listed(id)).toBe(undefined);
  });
  test('the entry of a person is not that of the organisation', async () => {
    const content = fresh();
    await insert('indicator', content.id, 1, content, 'amber');
    expect(await listed(content.id)).toBe(undefined);
    const { body } = await reader('GET', '/api/catalogue/indicator');
    expect(JSON.stringify(body)).not.toContain(content.id);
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
      for (const base of [null, from(content.id, 1)]) {
        const version = (base?.version ?? 0) + 1;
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
    const answer = await retire(dataManager, id, 1);
    expect(answer).toMatchObject({ status: 200, body: { version: 1, retired: true } });
    expect(publishResponseSchema.parse(answer.body)).toEqual(answer.body);
    expect(await listed(id)).toBe(undefined);
    expect(await read(reader, 'indicator', id, 1)).toMatchObject({ retired: true, content });
    const { body } = await reader('GET', '/api/catalogue/indicator');
    expect(body.items).toContainEqual(expect.objectContaining({ id, retired: true }));
    // A new version does not bring it back by itself.
    expect(
      await publish(dataManager, 'indicator', { base: from(id, 1), content: { ...content, version: 2 } }),
    ).toMatchObject({ status: 200, body: { version: 2, retired: true } });
    expect(await listed(id)).toBe(undefined);
    expect(await retire(dataManager, id, 1, false)).toMatchObject({ status: 409, body: { revision: 2 } });
    expect((await retire(dataManager, id, 2, false)).status).toBe(200);
    // Every version, not only the last one.
    expect((await read(reader, 'indicator', id, 1)).retired).toBe(false);
    expect(await listed(id)).toMatchObject({ version: 2 });
    for (const body of [{}, { base: null, retired: true }, { base: 2, retired: 'yes' }])
      expect((await dataManager('POST', `/api/catalogue/indicator/${id}/retire`, body)).status).toBe(400);
  });
  /** The threshold that applies to what an indicator reads. */
  const appliedTo = async ({ source }: Indicator) =>
    (await settings(reader)).thresholds.find((one: { layer: string }) => one.layer === source.layerUrl)
      ?.threshold ?? null;
  const alone = (disclosureThreshold: number | null) =>
    fresh({
      disclosureThreshold,
      source: {
        layerUrl: `https://server.example/arcgis/rest/services/${randomUUID()}/MapServer/0`,
        label: 'Suivi',
      },
    });
  test.each([
    [5, 11, 11],
    [11, 5, 11],
    [null, 5, 5],
    [5, null, 5],
    [null, null, null],
  ])(
    'threshold %s, then %s: %s applies, and each version is given as published',
    async (asked, latest, applied) => {
      const content = alone(asked);
      const { id } = content;
      const next = { ...content, version: 2, name: 'Suite', disclosureThreshold: latest };
      await publish(dataManager, 'indicator', { base: null, content });
      expect(await appliedTo(content)).toBe(asked);
      await publish(dataManager, 'indicator', { base: from(id, 1), content: next });
      expect(await appliedTo(content)).toBe(applied);
      const first = await read(reader, 'indicator', id, 1);
      expect(first).toMatchObject({ content });
      expect(catalogueEntrySchema(indicatorSchema).parse(first)).toEqual(first);
      expect(await read(reader, 'indicator', id, 2)).toMatchObject({ content: next });
      // Retired: the same rule.
      await retire(dataManager, id, 2);
      expect(await read(reader, 'indicator', id, 1)).toMatchObject({ content, retired: true });
      expect(await appliedTo(content)).toBe(applied);
      // Nothing is written again.
      const rows = await sql<{ content: unknown }>`select content from catalogue_entries
      where id = ${id} order by version`.execute(database);
      expect(rows.rows.map((row) => row.content)).toEqual([content, next]);
    },
  );
  test('a last version that cannot be read still raises the threshold that it holds', async () => {
    const content = alone(5);
    const { id, source } = content;
    await insert('indicator', id, 1, content);
    await insert('indicator', id, 2, { source, disclosureThreshold: 11 });
    expect(await appliedTo(content)).toBe(11);
    // One that is no number closes the layer.
    await insert('indicator', id, 3, { source, disclosureThreshold: 'beaucoup' });
    expect(await appliedTo(content)).toBeGreaterThan(1e9);
  });
  test('without its layer, the threshold of a version that cannot be read holds for every layer', async () => {
    const content = alone(5);
    await insert('indicator', content.id, 1, content);
    await insert('indicator', content.id, 2, { disclosureThreshold: 11 });
    const { thresholds } = await settings(reader);
    const [applied] = withPageThreshold([{ indicator: content, spread: false }], thresholds);
    expect(applied?.disclosureThreshold).toBeGreaterThanOrEqual(11);
    await sql`delete from catalogue_entries where id = ${content.id}`.execute(database);
  });
  test('the entry of another kind raises nothing', async () => {
    const content = alone(5);
    await publish(dataManager, 'indicator', { base: null, content });
    await insert('subject', content.id, 9, { source: content.source, disclosureThreshold: 11 });
    expect(await appliedTo(content)).toBe(5);
  });
  test('retiring and publishing at once: neither is lost', async () => {
    for (let i = 0; i < 10; i++) {
      const content = fresh();
      await publish(dataManager, 'indicator', { base: null, content });
      const [published, retired] = await Promise.all([
        publish(dataManager, 'indicator', {
          base: from(content.id, 1),
          content: { ...content, version: 2 },
        }),
        retire(dataManager, content.id, 1),
      ]);
      expect(published.status).toBe(200);
      expect([200, 409]).toContain(retired.status);
      expect((await read(reader, 'indicator', content.id, 2)).retired).toBe(retired.status === 200);
    }
  });

  test('an unreadable row is left out, and named once in the log without its content', async () => {
    const { id } = fresh();
    for (const [kind, content] of [
      ['indicator', { id, name: 'hidden-value' }],
      ['subject', 'hidden-value'],
      ['skin', null],
    ] as const)
      await insert(kind, id, 1, content);
    // A kind of a later version.
    await insert('template', id, 1, {});
    service.lines.length = 0;
    const answer = await reader('GET', '/api/settings');
    expect(answer.status).toBe(200);
    expect(answer.body.indicators.length).toBeGreaterThan(0);
    expect(JSON.stringify(answer.body)).not.toContain(id);
    // Those of the other tests are not counted.
    const named = () => service.lines.map((line) => JSON.parse(line)).filter((line) => line.id === id);
    expect(
      named()
        .map(({ kind, version }) => [kind, version])
        .toSorted(),
    ).toEqual([
      ['indicator', 1],
      ['skin', 1],
      ['subject', 1],
    ]);
    // The screen can show it.
    const { body } = await reader('GET', '/api/catalogue/indicator');
    expect(body.items).toContainEqual({
      ...{ kind: 'indicator', id, version: 1, retired: false },
      ...{ createdAt: expect.any(String), content: null },
    });
    expect(catalogueEntrySchema(indicatorSchema).array().parse(body.items)).toEqual(body.items);
    expect((await reader('GET', `/api/catalogue/indicator/${id}/1`)).status).toBe(503);
    // Lasting: a page does not wait for it.
    expect((await reader('GET', `/api/catalogue/skin/${id}/1`)).body).toEqual({ error: 'unreadable' });
    await reader('GET', '/api/settings');
    expect(named()).toHaveLength(3);
    expect(service.log()).not.toContain('hidden-value');
    // The next version repairs it.
    expect(
      (await publish(dataManager, 'indicator', { base: from(id, 1), content: fresh({ id, version: 2 }) }))
        .status,
    ).toBe(200);
    expect(await listed(id)).toBeDefined();
  });
  test('a content that is not that of its row is unreadable', async () => {
    const [id, version] = [fresh().id, fresh().id];
    await insert('indicator', id, 1, REPAIRS);
    await insert('indicator', version, 2, { ...REPAIRS, id: version });
    expect(await listed(id)).toBe(undefined);
    expect(await listed(version)).toBe(undefined);
    expect((await settings(reader)).indicators.filter((i: Indicator) => i.id === 'repairs')).toHaveLength(1);
    expect((await reader('GET', `/api/catalogue/indicator/${id}/1`)).status).toBe(503);
    expect((await reader('GET', `/api/catalogue/indicator/${version}/2`)).status).toBe(503);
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

  describe('the skins of a person', () => {
    const { base, charter } = SKIN;
    const own = { name: 'Atelier du nord', base, charter };
    const add = (call: Call, body: unknown = own) => call('POST', '/api/skins', body);
    const isRef = /^own-[0-9a-f-]{36}$/;

    test('are offered to that person, and read by everyone without their name', async () => {
      const [amber, bruno] = [service.as('amber'), service.as('bruno')];
      const { status, body: skin } = await add(amber);
      expect(status).toBe(201);
      expect(skin).toEqual({ ...own, id: expect.stringMatching(isRef), version: 1 });
      expect((await settings(amber)).ownSkins).toEqual([skin]);
      for (const call of [bruno, admin]) {
        expect(await settings(call)).toMatchObject({ ownSkins: [] });
        expect(JSON.stringify((await call('GET', '/api/catalogue/skin')).body)).not.toContain(skin.id);
      }
      expect((await settings(amber)).skins).not.toContainEqual(skin);
      expect((await read(amber, 'skin', skin.id, 1)).content).toEqual(skin);
      const shared = await read(bruno, 'skin', skin.id, 1);
      expect(shared.content).toEqual({ ...skin, name: 'Habillage personnel' });
      expect(JSON.stringify(shared)).not.toMatch(/amber|nord/);
    });
    test('hold colours, fonts and a name, and nothing else', async () => {
      const amber = service.as('amber');
      for (const extra of [
        { logo: randomUUID() },
        { id: 'own-1' },
        { title: 'Mon application' },
        { url: 'https://portal.example/' },
      ])
        expect((await add(amber, { ...own, ...extra })).status).toBe(400);
      expect((await add(amber, { ...own, name: ' ' })).status).toBe(400);
    });
    test('are 20 at most, even when they come together', async () => {
      const carla = service.as('carla');
      for (let i = 0; i < 18; i++) expect((await add(carla)).status).toBe(201);
      const answers = await Promise.all([1, 2, 3].map(() => add(carla)));
      expect(answers.filter(({ status }) => status === 201)).toHaveLength(2);
      expect(answers.find(({ status }) => status !== 201)).toMatchObject({
        status: 429,
        body: { error: 'quota' },
      });
      // One taken away leaves its place, and stays readable.
      const [first] = (await settings(carla)).ownSkins;
      expect((await service.as('bruno')('DELETE', `/api/skins/${first.id}`)).status).toBe(404);
      expect((await carla('DELETE', `/api/skins/${first.id}`)).status).toBe(204);
      expect((await settings(carla)).ownSkins).toHaveLength(19);
      expect((await read(carla, 'skin', first.id, 1)).content).toEqual(first);
      expect((await add(carla)).status).toBe(201);
    });
    test('are given to the organisation by the person in charge of the settings only', async () => {
      const amber = service.as('amber');
      const { body: theirs } = await add(amber);
      const promote = (call: Call, id: string) => call('POST', `/api/skins/${id}/promote`, {});
      for (const call of [amber, dataManager])
        expect(await promote(call, theirs.id)).toMatchObject({ status: 403, body: { error: 'forbidden' } });
      const { body: mine } = await add(admin);
      const { status, body: copy } = await promote(admin, mine.id);
      expect(status).toBe(201);
      expect(copy).toEqual({ ...mine, id: mine.id.replace('own-', 'skin-') });
      expect((await settings(reader)).skins).toContainEqual(copy);
      expect((await promote(admin, mine.id)).status).toBe(409);
      // Taken back from everyone, then offered again.
      const retire = { base: 1, retired: true };
      expect((await admin('POST', `/api/catalogue/skin/${copy.id}/retire`, retire)).status).toBe(200);
      expect((await settings(reader)).skins).not.toContainEqual(copy);
      expect((await promote(admin, mine.id)).status).toBe(201);
      expect((await settings(reader)).skins).toContainEqual(copy);
      // The name of someone else stays theirs.
      expect((await promote(admin, theirs.id)).body.name).toBe('Habillage personnel');
      for (const id of ['house', 'own-gone', 'gone']) expect((await promote(admin, id)).status).toBe(404);
    });
    test('are out of reach of the publications', async () => {
      const { body: skin } = await add(service.as('amber'));
      for (const base of [null, from(skin.id, 1)])
        expect(
          await publish(admin, 'skin', { base, content: { ...skin, version: base ? 2 : 1 } }),
        ).toMatchObject({ status: 400, body: { path: '/content/id' } });
      const answer = await admin('POST', `/api/catalogue/skin/${skin.id}/retire`, { base: 1, retired: true });
      expect(answer.status).toBe(404);
      expect((await settings(service.as('amber'))).ownSkins).toContainEqual(skin);
    });
  });
  test('the logo of a skin is an image of who publishes it, and then opens to everyone', async () => {
    const drawing = {
      ...{ tag: 'svg', attributes: { viewBox: '0 0 4 4' } },
      children: [{ tag: 'path', attributes: { d: 'M0 0H4V4Z', fill: '#1f5a96' }, children: [] }],
    };
    const upload = async (call: Call) => (await call('POST', '/api/assets', drawing)).body.id as string;
    const [mine, theirs] = [await upload(admin), await upload(reader)];
    const skin = (logo: string) => ({ base: null, content: { ...SKIN, id: 'with-logo', logo } });
    for (const logo of [theirs, randomUUID()])
      expect(await publish(admin, 'skin', skin(logo))).toMatchObject({
        status: 400,
        body: { error: 'invalid', path: '/content/logo' },
      });
    expect((await reader('GET', `/api/assets/${mine}`)).status).toBe(404);
    expect((await publish(admin, 'skin', skin(mine))).status).toBe(200);
    expect((await reader('GET', `/api/assets/${mine}`)).status).toBe(200);
    expect((await admin('GET', `/api/assets/${theirs}`)).status).toBe(404);
  });
  test('the charter of the deployment is a skin, until a person publishes one', async () => {
    const catalogue = createCatalogue({ database, now: () => new Date() });
    const charterNamed = async () =>
      (await settings(reader)).skins.find(({ id }: { id: string }) => id === 'charter');
    const { charter } = SKIN;
    const other = { ...charter, colors: { ...charter.colors, primary: '#1b7a85' } };
    await Promise.all([catalogue.seedCharter(charter), catalogue.seedCharter(charter)]);
    expect(await charterNamed()).toMatchObject({ version: 1, charter });
    // The infographics made with the first one keep it.
    await catalogue.seedCharter(other);
    expect(await charterNamed()).toMatchObject({ version: 2, charter: other });
    expect((await read(reader, 'skin', 'charter', 1)).content.charter).toEqual(charter);
    const content = { ...SKIN, id: 'charter', version: 3 };
    expect((await publish(admin, 'skin', { base: from('charter', 2), content })).status).toBe(200);
    await catalogue.seedCharter(other);
    expect(await charterNamed()).toEqual(content);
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
    // The message of PostgreSQL could hold a content.
    await expect(seed([REPAIRS, { ...REPAIRS, version: 0 }])).rejects.toThrow(
      /^Filling the catalogue failed: 23514$/,
    );
    expect(await rows()).toEqual([]);
    await seed([REPAIRS, { ...REPAIRS, name: 'Autre' }]);
    expect(await rows()).toMatchObject([{ id: 'repairs', name: 'Réparations' }]);
    await sql`truncate catalogue_entries`.execute(database);
    await seed([]);
    expect(await rows()).toEqual([]);
    // What is wrong with the file is said as it is.
    await expect(
      createCatalogue({ database, now: () => new Date() }).seed(() =>
        loadIndicators({ INDICATORS_FILE: '/nowhere' }),
      ),
    ).rejects.toThrow('INDICATORS_FILE: cannot be read');
  });
  test('of a file with two versions of one identifier, both are kept and the last one is offered', async () => {
    await sql`truncate catalogue_entries`.execute(database);
    const second = { ...REPAIRS, version: 2, name: 'Autre' };
    await createCatalogue({ database, now: () => new Date() }).seed(() => [second, REPAIRS]);
    expect((await settings(reader)).indicators).toEqual([second]);
    expect((await read(reader, 'indicator', 'repairs', 1)).content).toEqual(REPAIRS);
    expect((await read(reader, 'indicator', 'repairs', 2)).content).toEqual(second);
    await sql`truncate catalogue_entries`.execute(database);
  });
  test('an indicator of the first file, without a subject, can be shown but not published as it is', async () => {
    const content = { ...REPAIRS, subject: null };
    await createCatalogue({ database, now: () => new Date() }).seed(() => [content]);
    expect(await listed('repairs')).toEqual(content);
    expect(
      await publish(dataManager, 'indicator', {
        base: from('repairs', 1),
        content: { ...content, version: 2 },
      }),
    ).toMatchObject({ status: 400, body: { path: '/content/subject' } });
  });
});
