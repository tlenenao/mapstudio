import { randomUUID } from 'node:crypto';
import {
  type Answers,
  type Definition,
  modelListSchema,
  modelOriginSchema,
  modelRecordSchema,
  neutralLayer,
  neutralRequest,
  newMapBlock,
  pageOf,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import { sql } from 'kysely';
import { beforeEach, expect, test } from 'vitest';
import { createAssets } from '../assets/store.ts';
import { purge } from '../bin/purge.ts';
import type { User } from '../identity.ts';
import { createQuotas } from '../quotas/store.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import {
  type Call,
  config,
  open,
  retitle,
  startService,
  titled,
  withImages,
  written,
} from '../testing/service.ts';

const [ONE, TWO] = ['1'.repeat(32), '2'.repeat(32)];
const DAY = 86_400_000;
const idOf = (url: string) => url.split('/').at(-1) as string;
const ANSWERS: Answers = {
  ...{ entity: { level: 'zone', code: 'a' }, period: { kind: 'year', year: 2025 }, layers: {} },
};
const notFound = { status: 404, body: { error: 'not-found' } };
const forbidden = { status: 403, body: { error: 'forbidden' } };

/** With a typed table, a figure and a text written by hand from the data. */
function page(): Definition {
  const definition = written('86421 réparations', 'Comment lire la page');
  definition.parameters.entity = { level: 'zone', code: 'Z-86421' };
  definition.tables = [
    {
      ...{ id: 'typed', name: 'Stock', source: 'Relevé 86421', date: '2024-06-30' },
      columns: [{ name: 'Pièces', kind: 'number' }],
      rows: [[86421]],
    },
  ];
  pageOf(definition).blocks.push({
    ...{
      id: 'kpi',
      type: 'kpi',
      mode: 'auto',
      alt: null,
      group: null,
      kind: 'figure',
      label: null,
      target: null,
    },
    placement: { mode: 'grid', slot: 'hero', order: 0, span: null },
    data: {
      from: 'catalogue',
      request: {
        ...{ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
        ...neutralRequest(),
      },
    },
  } as Definition['pages'][number]['blocks'][number]);
  return definition;
}

describeWithDatabase('the models', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  const { clock } = service;
  const assets = createAssets({
    ...{ database, now: () => new Date(clock.now), newId: randomUUID, quotas: createQuotas(database) },
  });
  const add = async (owner: string, bytes: string) =>
    (
      await assets.add({ username: owner } as User, {
        ...{ type: 'image/png', width: 1, height: 1, bytes: Buffer.from(bytes) },
      })
    ).id;
  Object.assign(service.portal.groups, {
    amber: [ONE],
    jade: [ONE],
    ruby: [TWO],
    boss: [ONE, config.adminGroupId],
  });
  const [amber, jade, ruby, boss] = ['amber', 'jade', 'ruby', 'boss'].map((name) => service.as(name)) as [
    Call,
    Call,
    Call,
    Call,
  ];
  const bodyFor = (url: string, changes: object = {}) => ({
    ...{ definition: idOf(url), revision: 1, name: 'Fiche', description: '', asks: ['entity', 'period'] },
    ...changes,
  });
  async function made(definition = page(), changes: object = {}, call = amber) {
    clock.now += 60_000;
    const source = await open(call, definition);
    const { status, body } = await call('POST', '/api/models', bodyFor(source, changes));
    expect([status, body]).toEqual([201, { id: body.id, version: 1 }]);
    return { source, url: `/api/models/${body.id}`, id: body.id as string };
  }
  const share = (url: string, group = ONE, call = amber) =>
    call('PUT', `${url}/scope`, { scope: 'group', group });
  const promote = (url: string, version = 1, call = boss) =>
    call('PUT', `${url}/scope`, { scope: 'organisation', version });
  const use = (call: Call, url: string, version = 1, answers: Answers = ANSWERS) =>
    call('POST', `${url}/use`, { version, answers });
  const namesFor = async (call: Call) =>
    modelListSchema.parse((await call('GET', '/api/models')).body).items.map(({ name }) => name);
  const audited = async () =>
    (
      await database
        .selectFrom('audit')
        .select(['actor', 'action', 'target', 'detail'])
        .orderBy('id')
        .execute()
    ).map(({ actor, action, target, detail }) => [actor, action, target, detail]);

  beforeEach(async () => {
    await sql`truncate models, definitions, assets, audit, purge_clock cascade`.execute(database);
  });

  test('the service takes the values out, whatever the browser would say', async () => {
    const { url, source } = await made();
    const { rows } = await sql`select definition from model_versions`.execute(database);
    expect(JSON.stringify(rows)).not.toMatch(/86421|Relevé|2024/);
    const { status, body } = await amber('GET', url);
    expect(status).toBe(200);
    expect(modelRecordSchema.parse(body)).toMatchObject({
      ...{ name: 'Fiche', version: 1, owner: 'amber', scope: 'personal', group: null, canEdit: true },
      ...{ asks: ['entity', 'period'], format: 'a4-portrait' },
      definition: { parameters: { entity: null }, tables: [{ rows: [] }] },
    });
    for (const more of [
      { values: [1] },
      { definition: page() },
      { asks: ['entity', 'entity'] },
      { name: ' ' },
    ])
      expect((await amber('POST', '/api/models', bodyFor(source, more))).status).toBe(400);
    expect(await amber('POST', '/api/models', bodyFor(source, { revision: 2 }))).toMatchObject({
      ...{ status: 409, body: { error: 'conflict', revision: 1 } },
    });
  });
  test('only from an infographic that the person reads', async () => {
    const source = await open(amber, page());
    expect(await jade('POST', '/api/models', bodyFor(source))).toMatchObject(notFound);
    await amber('PUT', `${source}/shares`, { shares: [{ group: ONE, canEdit: false }] });
    expect((await jade('POST', '/api/models', bodyFor(source))).status).toBe(201);
    expect(await namesFor(amber)).toEqual([]);
    const { url } = await made();
    const hidden = await open(ruby, page());
    expect(await amber('POST', `${url}/versions`, bodyFor(hidden))).toMatchObject(notFound);
    expect((await amber('GET', url)).body.version).toBe(1);
  });

  test('for its author, then a group of theirs, then everyone', async () => {
    const { url, id } = await made();
    for (const call of [jade, ruby, boss]) {
      expect(await namesFor(call)).toEqual([]);
      expect(await call('GET', url)).toMatchObject(notFound);
      expect(await use(call, url)).toMatchObject(notFound);
      expect(await call('DELETE', url)).toMatchObject(notFound);
      expect(await call('POST', `${url}/versions`, bodyFor(url))).toMatchObject(notFound);
    }
    expect(await promote(url)).toMatchObject(notFound);

    expect(await share(url, TWO)).toMatchObject({
      ...{ status: 400, body: { error: 'invalid', path: '/group' } },
    });
    expect((await share(url)).status).toBe(204);
    expect(await namesFor(jade)).toEqual(['Fiche']);
    expect((await jade('GET', url)).body).toMatchObject({ canEdit: false, group: ONE });
    expect(await ruby('GET', url)).toMatchObject(notFound);

    // Neither its author nor a reader can give it to everyone.
    for (const call of [amber, jade]) expect(await promote(url, 1, call)).toMatchObject(forbidden);
    expect((await promote(url)).status).toBe(204);
    expect(await namesFor(ruby)).toEqual(['Fiche']);
    expect((await ruby('GET', url)).body).toMatchObject({ scope: 'organisation', group: null });
    expect(await audited()).toEqual([
      ['amber', 'model-share', id, { group: ONE }],
      ['boss', 'model-promote', id, { version: 1 }],
    ]);
  });
  test('a reader changes nothing', async () => {
    const { url, source } = await made();
    await share(url);
    await amber('PUT', `${source}/shares`, { shares: [{ group: ONE, canEdit: true }] });
    expect(await jade('POST', `${url}/versions`, bodyFor(source))).toMatchObject(forbidden);
    expect(await jade('PUT', `${url}/scope`, { scope: 'personal' })).toMatchObject(forbidden);
    expect(await share(url, ONE, jade)).toMatchObject(forbidden);
    expect(await jade('DELETE', url)).toMatchObject(forbidden);
  });
  test('that of the organisation is no longer in the hands of its author', async () => {
    const { url, source, id } = await made();
    await share(url);
    await promote(url);
    expect(await amber('POST', `${url}/versions`, bodyFor(source))).toMatchObject(forbidden);
    expect(await amber('PUT', `${url}/scope`, { scope: 'personal' })).toMatchObject(forbidden);
    expect(await amber('DELETE', url)).toMatchObject(forbidden);
    const mine = await open(boss, page());
    expect((await boss('POST', `${url}/versions`, bodyFor(mine))).body).toEqual({ id, version: 2 });
    expect((await boss('DELETE', url)).status).toBe(204);
    expect(await amber('POST', `${url}/restore`)).toMatchObject(notFound);
    expect((await boss('POST', `${url}/restore`)).status).toBe(204);
    expect((await boss('PUT', `${url}/scope`, { scope: 'personal' })).status).toBe(204);
    // Given to everyone, or taken back from them: each time a line, with the version that they had.
    expect((await audited()).slice(1)).toEqual([
      ['boss', 'model-promote', id, { version: 1 }],
      ['boss', 'model-promote', id, { version: 2 }],
      ['boss', 'model-delete', id, { version: 2 }],
      ['boss', 'model-promote', id, { version: 2 }],
      ['boss', 'model-withdraw', id, { version: 2 }],
    ]);
    // That of a person is their own business.
    await amber('DELETE', url);
    expect(await audited()).toHaveLength(6);
  });
  test('only the version that was checked is given to everyone', async () => {
    const { url, source } = await made();
    await share(url);
    await amber('POST', `${url}/versions`, bodyFor(source));
    expect(await promote(url, 1)).toMatchObject({ status: 409, body: { error: 'conflict', revision: 2 } });
    expect((await promote(url, 2)).status).toBe(204);
  });
  test('a group that the person left closes its models', async () => {
    const { url } = await made();
    await share(url);
    const late = startService(database);
    expect((await late.as('jade')('GET', url)).status).toBe(404);
  });

  test('a page made from a model is that of the person, with their answers', async () => {
    const { url, id } = await made();
    await share(url);
    const { status, body } = await use(jade, url);
    expect(status).toBe(201);
    const mine = (await jade('GET', `/api/definitions/${body.id}`)).body;
    expect(mine).toMatchObject({ access: 'own', owner: 'jade', revision: 1, layout: null });
    expect(mine.definition.parameters).toMatchObject({ entity: ANSWERS.entity, period: ANSWERS.period });
    expect(mine.definition.tables[0].rows).toEqual([]);
    expect(await amber('GET', `/api/definitions/${body.id}`)).toMatchObject(notFound);
    const origin = await jade('GET', `/api/definitions/${body.id}/model`);
    expect(modelOriginSchema.parse(origin.body).model).toEqual({
      ...{ id, name: 'Fiche', version: 1, taken: 1, latest: 1, answers: ANSWERS, base: null },
    });
    const own = await open(jade);
    expect((await jade('GET', `${own}/model`)).body).toEqual({ model: null });
  });
  test('what the model does not ask is not taken from the request', async () => {
    const { url } = await made(page(), { asks: ['layers'] });
    const { body } = await use(amber, url, 1, { ...ANSWERS, layers: { 'repairs@1': null } });
    const { definition } = (await amber('GET', `/api/definitions/${body.id}`)).body;
    expect(definition.parameters.entity).toEqual({ level: 'zone', code: 'Z-86421' });
    expect(pageOf(definition).blocks.map(({ id }) => id)).toEqual(['text-0']);
    for (const answers of [{}, { ...ANSWERS, layers: { x: 'y' } }, { ...ANSWERS, more: 1 }])
      expect((await use(amber, url, 1, answers as Answers)).status).toBe(400);
  });

  test('a map of a model passes by the policies as any other', async () => {
    const definition = page();
    const layerUrl = 'https://server.example:6443/arcgis/rest/services/Repairs/FeatureServer/0';
    const place = { mode: 'grid', slot: 'main', order: 5, span: null } as const;
    const layers = [{ ...neutralLayer('one', layerUrl), added: true }];
    pageOf(definition).blocks.push({ ...newMapBlock('map', place), layers });
    const { url } = await made(definition);
    expect((await use(amber, url)).status).toBe(201);
    // Protected since.
    const indicator = {
      ...{ id: 'repairs', version: 1, subject: 'workshop', name: 'Réparations', definition: 'Nombre.' },
      ...{ source: { layerUrl, label: 'Suivi' }, measure: { kind: 'count' }, date: null, entityFields: {} },
      ...{ dimensions: [], unit: '', decimals: 0, additivity: 'sum', direction: 'neutral' },
      disclosureThreshold: 5,
    };
    const published = await boss('POST', '/api/catalogue/indicator', { base: null, content: indicator });
    expect(published.status).toBe(200);
    expect(await use(amber, url)).toMatchObject({
      ...{ status: 422, body: { error: 'style-refused', block: 'map' } },
    });
    await sql`truncate catalogue_entries`.execute(database);
  });

  test('a new version changes no infographic: its author is told, and takes it or not', async () => {
    const { url, source } = await made();
    await share(url);
    const { body } = await use(jade, url);
    const mine = `/api/definitions/${body.id}`;
    const before = (await jade('GET', mine)).body;
    await amber('PATCH', source, retitle('Deux', 1));
    const next = await amber('POST', `${url}/versions`, bodyFor(source, { revision: 2, name: 'Fiche 2' }));
    expect(next.body.version).toBe(2);
    expect((await jade('GET', mine)).body).toEqual(before);
    const origin = async () => (await jade('GET', `${mine}/model`)).body.model;
    expect(await origin()).toMatchObject({ name: 'Fiche 2', version: 1, latest: 2, answers: ANSWERS });
    // The first one is given no more, and stays.
    expect(await use(jade, url, 1)).toMatchObject({ status: 409, body: { error: 'conflict', revision: 2 } });
    expect((await sql`select version from model_versions`.execute(database)).rows).toHaveLength(2);

    const first = (await origin()).base;
    expect(first.title.text).toBe(before.definition.title.text);
    const follow = (call: Call, version: number, taken = version, answers = ANSWERS, at = mine) =>
      call('PUT', `${at}/model`, { version, taken, answers });
    // As any change of the page: not from a tab that another one has replaced, whose versions are old.
    const locked = { status: 423, body: { error: 'locked' } };
    expect(await follow(jade, 2, 1)).toMatchObject(locked);
    await jade('PUT', `${mine}/lock`);
    const other = service.as('jade');
    expect(await follow(other, 2)).toMatchObject(locked);
    expect((await other('PUT', `${mine}/lock`, { takeOver: true })).status).toBe(200);
    expect(await follow(jade, 2, 1)).toMatchObject(locked);
    await jade('PUT', `${mine}/lock`, { takeOver: true });
    expect(await origin()).toMatchObject({ version: 1, taken: 1 });
    const nul = { ...ANSWERS, entity: { level: 'zone', code: 'a\u0000' } };
    expect((await follow(jade, 2, 2, nul)).status).toBe(400);
    expect((await follow(jade, 3)).status).toBe(400);
    expect((await follow(jade, 1, 2)).status).toBe(400);
    expect(await follow(ruby, 2)).toMatchObject(notFound);
    // Left aside: the page still comes from the first one, which the next version is compared with.
    expect((await follow(jade, 2, 1)).status).toBe(204);
    expect(await origin()).toMatchObject({ version: 2, latest: 2, base: null });
    await amber('POST', `${url}/versions`, bodyFor(source, { revision: 2, name: 'Fiche 3' }));
    const aside = await origin();
    expect(aside).toMatchObject({ version: 2, taken: 1, latest: 3, base: first });
    // Taken with other answers, which the next version is compared with.
    const later: Answers = { ...ANSWERS, period: { kind: 'year', year: 2024 } };
    expect((await follow(jade, 2, 2, later)).status).toBe(204);
    expect(await origin()).toMatchObject({ taken: 2, answers: later, base: { title: { text: 'Deux' } } });
    // Undone.
    expect((await follow(jade, 2, 1)).status).toBe(204);
    expect(await origin()).toEqual(aside);
    expect(await follow(jade, 1, 1, ANSWERS, await open(jade))).toMatchObject(notFound);
  });
  test('the origin of an infographic is only told to who may change it, and reaches the model', async () => {
    const { url } = await made();
    const mine = `/api/definitions/${(await use(amber, url)).body.id}`;
    expect(await jade('GET', `${mine}/model`)).toMatchObject(notFound);
    await amber('PUT', `${mine}/shares`, { shares: [{ group: ONE, canEdit: false }] });
    expect(await jade('GET', `${mine}/model`)).toMatchObject(notFound);
    await amber('PUT', `${mine}/shares`, { shares: [{ group: ONE, canEdit: true }] });
    expect((await jade('GET', `${mine}/model`)).body).toEqual({ model: null });
    expect(await jade('PUT', `${mine}/model`, { version: 1, taken: 1, answers: ANSWERS })).toMatchObject(
      notFound,
    );
    await share(url);
    expect((await jade('GET', `${mine}/model`)).body.model).toMatchObject({ version: 1 });
  });

  test('a deleted model goes to the bin for 30 days, and its infographics live', async () => {
    const { url } = await made();
    const mine = `/api/definitions/${(await use(amber, url)).body.id}`;
    const run = () =>
      purge({ database, now: () => new Date(clock.now), log: { info() {}, warn() {}, error() {} } });
    expect((await amber('DELETE', url)).status).toBe(204);
    expect(await amber('GET', url)).toMatchObject(notFound);
    expect(await use(amber, url)).toMatchObject(notFound);
    expect(await namesFor(amber)).toEqual([]);
    expect((await amber('GET', `${mine}/model`)).body).toEqual({ model: null });
    expect((await amber('GET', '/api/models/bin')).body.items).toMatchObject([{ name: 'Fiche' }]);
    expect((await boss('GET', '/api/models/bin')).body.items).toEqual([]);
    expect(await jade('POST', `${url}/restore`)).toMatchObject(notFound);
    expect(await run()).toMatchObject({ models: 0 });
    expect((await amber('POST', `${url}/restore`)).status).toBe(204);
    expect(await namesFor(amber)).toEqual(['Fiche']);
    await amber('DELETE', url);
    for (let day = 0; day < 31; day++) {
      clock.now += DAY;
      await run();
    }
    expect(await amber('POST', `${url}/restore`)).toMatchObject(notFound);
    expect((await sql`select from model_versions`.execute(database)).rows).toEqual([]);
    expect((await amber('GET', mine)).status).toBe(200);
  });

  test('its images are read by those who read it, and copied to those who use it', async () => {
    const photo = await add('amber', 'one');
    const { url, source } = await made(withImages('Un', [photo]));
    const place = `${url}/assets/${photo}`;
    expect((await jade('GET', place)).status).toBe(404);
    await share(url);
    const answer = await service.app.inject({
      ...{ url: place, headers: { 'x-esri-authorization': 'Bearer token-jade' } },
    });
    expect([answer.statusCode, answer.body]).toEqual([200, 'one']);
    expect((await ruby('GET', place)).status).toBe(404);
    // Another image of amber is not that of the model.
    const other = await add('amber', 'three');
    expect((await jade('GET', `${url}/assets/${other}`)).status).toBe(404);

    const { body } = await use(jade, url);
    const { definition } = (await jade('GET', `/api/definitions/${body.id}`)).body;
    const [mine] = pageOf(definition).blocks.map((block) => block.type === 'image' && block.asset);
    expect(mine).not.toBe(photo);
    const { rows } = await sql`select owner from assets where id = ${mine}::uuid`.execute(database);
    expect(rows).toEqual([{ owner: 'jade' }]);
    // Told as the page has it: nobody changed it.
    await amber('POST', `${url}/versions`, bodyFor(source));
    const { base } = (await jade('GET', `/api/definitions/${body.id}/model`)).body.model;
    expect(pageOf(base).blocks[0]).toMatchObject({ type: 'image', asset: mine });
    // The model still needs them when the infographic goes.
    await amber('DELETE', source);
    for (let day = 0; day < 65; day++) {
      clock.now += DAY;
      await purge({ database, now: () => new Date(clock.now), log: { info() {}, warn() {}, error() {} } });
    }
    expect((await sql`select from assets where id = ${photo}::uuid`.execute(database)).rows).toHaveLength(1);
  });

  test('an image that the infographic does not show is refused, even to the one it belongs to', async () => {
    // Named by amber, who never saw it.
    const secret = await add('boss', 'secret');
    const trap = await open(amber, withImages('Un', [secret]));
    await amber('PUT', `${trap}/shares`, { shares: [{ group: ONE, canEdit: false }] });
    for (const call of [amber, boss])
      expect(await call('POST', '/api/models', bodyFor(trap))).toMatchObject({
        ...{ status: 400, body: { error: 'invalid', block: 'photo-0' } },
      });
    expect((await sql`select from models`.execute(database)).rows).toEqual([]);
    // In a page of theirs, it is.
    expect((await made(withImages('Un', [secret]), {}, boss)).id).toBeTruthy();
    // Nor through a copy of theirs: it no longer names the image.
    const { body: copy } = await boss('POST', `${trap}/copy`);
    const { body: model } = await boss('POST', '/api/models', bodyFor(`/api/definitions/${copy.id}`));
    const { definition } = (await boss('GET', `/api/models/${model.id}`)).body;
    expect(pageOf(definition).blocks[0]).toMatchObject({ type: 'image', asset: null });
  });
  test('only the images of the last version are read', async () => {
    const [old, kept] = [await add('amber', 'old'), await add('amber', 'kept')];
    const { url } = await made(withImages('Un', [old, kept]));
    await share(url);
    const read = async (id: string) =>
      (
        await service.app.inject({
          ...{ url: `${url}/assets/${id}`, headers: { 'x-esri-authorization': 'Bearer token-jade' } },
        })
      ).statusCode;
    expect([await read(old), await read(kept)]).toEqual([200, 200]);
    await amber('POST', `${url}/versions`, bodyFor(await open(amber, withImages('Deux', [kept]))));
    expect([await read(old), await read(kept)]).toEqual([404, 200]);
  });

  test('a model written before is read in the form of today, and one of tomorrow is not lost', async () => {
    const { url } = await made();
    const store = (version: number) =>
      sql`update model_versions set definition = jsonb_set(definition, '{schemaVersion}', ${String(version)}::jsonb)`.execute(
        database,
      );
    await store(SCHEMA_VERSION - 1);
    const { status, body } = await amber('GET', url);
    expect([status, body.definition.schemaVersion]).toEqual([200, SCHEMA_VERSION]);
    await sql`update model_versions set definition = definition - 'pages'`.execute(database);
    expect(await amber('GET', url)).toMatchObject({ status: 500, body: { error: 'unreadable' } });
    // The others are still listed.
    expect(await namesFor(amber)).toEqual(['Fiche']);
  });
  test('neither a name nor a value in the logs', async () => {
    const { url } = await made(titled('Secret-title'), { name: 'Secret-name' });
    await use(amber, url, 9);
    expect(service.log()).not.toMatch(/Secret-title|Secret-name/);
  });
});
