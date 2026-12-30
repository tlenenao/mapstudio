import { randomUUID } from 'node:crypto';
import {
  DEFAULT_THEME,
  type Definition,
  type LayerPolicy,
  newDefinition,
  newMapBlock,
} from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, expect, test, vi } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakeGrants } from '../testing/jobs.ts';
import { type Call, config, open, retitle, startService, titled } from '../testing/service.ts';

const HOST = 'https://server.example:6443/arcgis/rest/services';
const [REPAIRS, TOOLS] = [`${HOST}/Repairs/FeatureServer/0`, `${HOST}/Tools/FeatureServer/0`];
const [SECRET_MAP, PLAIN_MAP] = ['a'.repeat(32), 'b'.repeat(32)];
const mapOf = (url: string) => ({
  operationalLayers: [{ id: 'one', layerType: 'ArcGISFeatureLayer', title: 'Un', url }],
  baseMap: { title: 'Fond', baseMapLayers: [] },
});
const policy = (layer: string, changes: Partial<LayerPolicy> = {}): LayerPolicy => ({
  ...{ id: `p-${randomUUID()}`, version: 1, layer, types: null, palettes: null, size: null },
  ...{ labelFields: null, filterFields: null, expert: false, showsProtected: [], ...changes },
});
const kpi = (ref: string) => ({
  ...{
    id: 'kpi-1',
    mode: 'auto',
    alt: null,
    group: null,
    type: 'kpi',
    kind: 'figure',
    target: null,
    label: null,
  },
  placement: { mode: 'grid', slot: 'main', order: 1, span: null },
  data: {
    from: 'catalogue',
    request: {
      ...{ indicator: ref, groupBy: { kind: 'none' }, compare: 'none', splitBy: null, with: [] },
      ...{ reference: null, normaliseBy: null, spread: false, filter: null },
    },
  },
});
const indicator = (changes: object = {}) => ({
  ...{ id: 'repairs', version: 1, subject: 'workshop', name: 'Réparations', definition: 'Nombre.' },
  ...{ source: { layerUrl: REPAIRS, label: 'Suivi' }, measure: { kind: 'count' }, date: null },
  ...{ entityFields: {}, dimensions: [], unit: '', decimals: 0, additivity: 'sum', direction: 'neutral' },
  ...{ disclosureThreshold: 5, ...changes },
});
const block = (webmap: string | null) =>
  newMapBlock('map-1', { mode: 'grid', slot: 'main', order: 0, span: null }, webmap);
const withMap = (webmap: string | null): Definition => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', grid: null, blocks: [block(webmap)] }],
});
const addMap = (webmap: string, baseRevision: number) =>
  retitle('', baseRevision, {
    label: 'Ajouter une carte',
    patches: [{ op: 'add', path: '/pages/0/blocks/0', value: block(webmap) }],
  });
const FILE = Buffer.from('%PDF-file');

describeWithDatabase('the policies of the layers', () => {
  const context = useDatabase();
  const { database } = context.open();
  const rendered: string[] = [];
  let whileRendering: () => Promise<unknown> = async () => {};
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('http://render.example')) return service.portal.fetch(url, init);
    rendered.push(await new Response(init?.body ?? null).text());
    await whileRendering();
    return new Response(FILE, { headers: { 'content-length': String(FILE.length) } });
  };
  const service = startService(database, {
    ...{ fetch: ((url, init) => fetch(url, init)) as typeof fetch, grants: fakeGrants() },
    jobKinds: { atlas: () => new Promise<object>(() => {}) },
  });
  const { portal } = service;
  Object.assign(portal.groups, { dana: [config.dataGroupId], ada: [config.adminGroupId] });
  Object.assign(portal.items, { [SECRET_MAP]: mapOf(REPAIRS), [PLAIN_MAP]: mapOf(TOOLS) });
  const [reader, dana, ada] = [service.as('rita'), service.as('dana'), service.as('ada')];
  const usual = portal.item;
  afterEach(async () => {
    portal.item = usual;
    whileRendering = async () => {};
    // What was seen of the maps is forgotten.
    service.clock.now += 10 * 60_000;
    rendered.length = 0;
    await sql`truncate catalogue_entries`.execute(database);
  });
  const publish = (call: Call, content: Pick<LayerPolicy, 'id' | 'version'>, kind = 'layer-policy') =>
    call('POST', `/api/catalogue/${kind}`, {
      base: content.version === 1 ? null : { id: content.id, version: content.version - 1 },
      content,
    });
  const retire = (id: string, base: number, retired: boolean) =>
    ada('POST', `/api/catalogue/layer-policy/${id}/retire`, { base, retired });
  /** Saved before what the catalogue says now, and opened by its owner. */
  async function saved(definition: Definition): Promise<string> {
    const url = await open(reader);
    await sql`update definitions set definition = ${JSON.stringify(definition)}::jsonb
      where id = ${url.split('/').at(-1)}::uuid`.execute(database);
    return url;
  }
  const drawn = {
    ...{ id: 'map-1', rect: { x: 0, y: 0, width: 10, height: 10 }, rotation: 0, alt: null },
    content: { kind: 'map', files: { pdf: null, svg: null }, background: '#ffffff' },
  };
  /** What the SDK writes for the layer of `mapOf`. */
  const printed = (url: string, more: object = {}) => ({
    id: 'one',
    layerType: 'ArcGISFeatureLayer',
    url,
    ...more,
  });
  const printOf = (operationalLayers: object[], more: object = {}) => [
    { block: 'map-1', template: JSON.stringify({ operationalLayers, ...more }) },
  ];
  const exported = (call: Call, url: string, revision = 1, blocks: object[] = [], prints?: object[]) =>
    service.app
      .inject({
        ...{ method: 'POST', url: `${url}/exports` },
        headers: {
          'x-esri-authorization': `Bearer token-${call === reader ? 'rita' : 'ada'}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          ...{ output: 'pdf', prints },
          document: {
            ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
            pages: [{ title: 'Page 1', format: 'square', blocks }],
            metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision, sources: [], dataDate: null },
          },
        }),
      })
      .then((response) => ({
        status: response.statusCode,
        body: response.statusCode === 200 ? null : response.json(),
      }));
  const refused = (more: object) => ({
    status: 422,
    body: { error: 'style-refused', block: 'map-1', path: '/webmap', ...more },
  });

  test('a policy needs the right on the settings, and is offered to everyone', async () => {
    const one = policy(REPAIRS);
    for (const call of [reader, dana])
      expect((await call('POST', '/api/catalogue/layer-policy', { any: 'thing' })).status).toBe(403);
    expect(await publish(ada, one)).toMatchObject({ status: 200, body: { version: 1, retired: false } });
    const { body } = await reader('GET', '/api/settings');
    expect(body.policies).toEqual([one]);
    expect(body.maps).toEqual(config.deployment.maps);
  });
  test('one policy offered for each address, even published at once or brought back', async () => {
    const [one, two] = [policy(REPAIRS), policy(REPAIRS.replace('server.', 'SERVER.'))];
    const answers = await Promise.all([publish(ada, one), publish(ada, two)]);
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 400]);
    const second = { status: 400, body: { error: 'invalid', path: '/content/layer' } };
    expect(answers.find(({ status }) => status === 400)).toMatchObject(second);
    const [won, lost] = answers[0]?.status === 200 ? [one, two] : [two, one];
    // Itself, or the other door of the service, which has its own signatures.
    expect((await publish(ada, { ...won, version: 2 })).status).toBe(200);
    const door = policy(REPAIRS.replace('Feature', 'Map'));
    expect((await publish(ada, door)).status).toBe(200);
    expect(await publish(ada, policy(REPAIRS, { id: door.id, version: 2 }))).toMatchObject(second);
    expect((await retire(won.id, 2, true)).status).toBe(200);
    expect((await publish(ada, lost)).status).toBe(200);
    expect(await retire(won.id, 2, false)).toMatchObject(second);
    expect((await retire(lost.id, 1, true)).status).toBe(200);
    expect((await retire(won.id, 2, false)).status).toBe(200);
  });
  test('the signatures to review after a threshold or a source has changed', async () => {
    const review = (call: Call) => call('GET', '/api/signatures');
    await publish(dana, indicator(), 'indicator');
    const signed = policy(REPAIRS, { showsProtected: [{ indicator: 'repairs', threshold: 5 }] });
    await publish(ada, signed);
    expect(await review(ada)).toMatchObject({ status: 200, body: { items: [] } });
    await publish(dana, indicator({ version: 2, disclosureThreshold: 11 }), 'indicator');
    const item = {
      ...{ policy: signed.id, layer: REPAIRS, indicator: 'repairs', name: 'Réparations' },
      ...{ signed: 5, threshold: 11, reason: 'threshold' },
    };
    expect((await review(ada)).body).toEqual({ items: [item] });
    // Its old versions still hide the small numbers of the first layer.
    const source = { layerUrl: TOOLS, label: 'Suivi' };
    await publish(dana, indicator({ version: 3, source }), 'indicator');
    expect((await review(ada)).body).toEqual({ items: [item] });
    for (const call of [reader, dana]) expect((await review(call)).status).toBe(403);
    await retire(signed.id, 1, true);
    expect((await review(ada)).body).toEqual({ items: [] });
  });

  test('a change that brings a protected layer is refused, and nothing is written', async () => {
    await publish(dana, indicator(), 'indicator');
    const url = await open(reader);
    const before = (await reader('GET', url)).body;
    expect(await reader('PATCH', url, addMap(SECRET_MAP, 1))).toEqual({
      ...refused({ kind: 'protected', layer: 'one' }),
      headers: expect.anything(),
    });
    expect((await reader('GET', url)).body).toEqual(before);
    const changes = sql<{ count: number }>`select count(*)::int as count from definition_changes
      where definition_id = ${url.split('/').at(-1)}::uuid`;
    expect((await changes.execute(database)).rows).toEqual([{ count: 0 }]);
    const plain = addMap(PLAIN_MAP, 1);
    expect((await reader('PATCH', url, plain)).body).toEqual({ revision: 2 });
    // Sent again: its first answer.
    expect((await reader('PATCH', url, plain)).body).toEqual({ revision: 2 });
    expect((await reader('PATCH', url, addMap(PLAIN_MAP, 1))).status).toBe(409);
  });
  test('a new infographic is judged as a change is, and a map already saved is not judged again', async () => {
    const create = (definition: Definition, more: object = {}) =>
      reader('POST', '/api/definitions', { definition, layout: null, ...more });
    const [secret, plain] = [withMap(SECRET_MAP), withMap(PLAIN_MAP)];
    const from = (await create(secret)).body.id;
    await publish(dana, indicator(), 'indicator');
    expect(await create(secret)).toMatchObject(refused({ kind: 'protected', layer: 'one' }));
    expect((await create(plain)).status).toBe(201);
    // What a tab shows after a conflict, kept in a copy: its work must not be lost.
    expect((await create({ ...secret, ...titled('Copie'), pages: secret.pages }, { from })).status).toBe(201);
    expect((await reader('POST', `/api/definitions/${from}/copy`)).status).toBe(201);
    // Only what is there already, and only for whom may read it.
    const other = (await create(plain)).body.id;
    expect((await create(secret, { from: other })).status).toBe(422);
    const others = { definition: secret, layout: null, from };
    expect((await dana('POST', '/api/definitions', others)).status).toBe(422);
    // Not seen, it loses no work: the export judges it.
    service.clock.now += 10 * 60_000;
    portal.item = async () => new Response(null, { status: 503 });
    expect((await create(secret)).status).toBe(201);
  });
  test('a policy that came later stops the export, not the typing', async () => {
    const { body } = await reader('POST', '/api/definitions', {
      definition: withMap(SECRET_MAP),
      layout: null,
    });
    const url = `/api/definitions/${body.id}`;
    await reader('PUT', `${url}/lock`, {});
    expect((await exported(reader, url)).status).toBe(200);
    await publish(dana, indicator(), 'indicator');
    expect((await reader('PATCH', url, retitle('Deux', 1))).body).toEqual({ revision: 2 });
    rendered.length = 0;
    expect(await exported(reader, url, 2)).toEqual(refused({ kind: 'protected', layer: 'one' }));
    expect(rendered).toEqual([]);
    const showsProtected = [{ indicator: 'repairs', threshold: 5 }];
    await publish(ada, policy(REPAIRS, { showsProtected }));
    expect((await exported(reader, url, 2)).status).toBe(200);
  });
  test('a silent Portal loses no save, and stops an export only if something is protected', async () => {
    portal.item = async () => new Response(null, { status: 503 });
    const url = await open(reader);
    expect((await reader('PATCH', url, addMap(SECRET_MAP, 1))).body).toEqual({ revision: 2 });
    expect((await exported(reader, url, 2)).status).toBe(200);
    await publish(dana, indicator(), 'indicator');
    expect(await exported(reader, url, 2)).toEqual(refused({ kind: 'map-not-seen' }));
    expect(service.log()).not.toMatch(/token-rita|secret/);
  });
  test('a version of an indicator protects its layer, whatever came after and whatever the page reads', async () => {
    await publish(dana, indicator(), 'indicator');
    await publish(dana, indicator({ version: 2, disclosureThreshold: null }), 'indicator');
    const made = (ref: string) => {
      const definition = withMap(SECRET_MAP);
      definition.pages[0]?.blocks.push(kpi(ref) as never);
      return saved(definition);
    };
    const protectedOne = refused({ kind: 'protected', layer: 'one' });
    expect(await exported(reader, await made('repairs@2'))).toEqual(protectedOne);
    // Nobody can say what a version that is not there protects.
    expect((await exported(reader, await made('repairs@3'))).status).toBe(503);
    expect(await exported(reader, await made('repairs@1'))).toEqual(protectedOne);
    await publish(ada, policy(REPAIRS, { showsProtected: [{ indicator: 'repairs', threshold: 5 }] }));
    expect((await exported(reader, await made('repairs@2'))).status).toBe(200);
    // Raised since the signature, then retired: a page on a version without a threshold is protected again.
    await publish(dana, indicator({ version: 3, disclosureThreshold: 11 }), 'indicator');
    await dana('POST', '/api/catalogue/indicator/repairs/retire', { base: 3, retired: true });
    expect(await exported(reader, await made('repairs@2'))).toEqual(protectedOne);
  });
  test('an indicator that cannot be read may protect any layer: no export of a map, and no work is lost', async () => {
    await publish(dana, indicator(), 'indicator');
    await sql`update catalogue_entries set content = content || '{"later": 1}'::jsonb`.execute(database);
    const url = await open(reader);
    // Without a map, nothing is to protect.
    expect((await exported(reader, url)).status).toBe(200);
    expect((await reader('PATCH', url, addMap(PLAIN_MAP, 1))).body).toEqual({ revision: 2 });
    expect(await exported(reader, url, 2)).toEqual({ status: 503, body: { error: 'unavailable' } });
    // Retired, it may still protect. To correct.
    await dana('POST', '/api/catalogue/indicator/repairs/retire', { base: 1, retired: true });
    expect((await exported(reader, url, 2)).status).toBe(503);
    await publish(dana, indicator({ version: 2 }), 'indicator');
    expect((await exported(reader, url, 2)).status).toBe(200);
  });
  test('a statistic of its author: no export when its layer is protected, nor with a map that draws it', async () => {
    const pageOn = (layerUrl: string, map: Parameters<typeof withMap>[0] | null) => {
      const definition = withMap(map ?? PLAIN_MAP);
      const [page] = definition.pages;
      if (!page) throw new Error('no page');
      if (!map) page.blocks = [];
      const data = ownData('figure', { source: { layerUrl, label: 'Suivi' } });
      page.blocks.push({ ...kpi('repairs@1'), id: 'figure', data } as never);
      return definition;
    };
    await publish(dana, indicator(), 'indicator');
    const tools = indicator({
      id: 'tools',
      source: { layerUrl: TOOLS, label: 'Outils' },
      disclosureThreshold: null,
    });
    await publish(dana, tools, 'indicator');
    const status = async (definition: ReturnType<typeof pageOn>) =>
      (await exported(reader, await open(reader, definition))).status;
    // Without any map too.
    expect(await status(pageOn(REPAIRS, null))).toBe(400);
    expect(await status(pageOn(TOOLS, null))).toBe(200);
    // Not that of an offered indicator, or another way to the rows of a protected one.
    for (const other of [
      'https://maps.example/rest/services/Other/FeatureServer/0',
      TOOLS.replace('Feature', 'Map'),
      TOOLS.replace(/0$/, '1'),
      REPAIRS.replace('Feature', 'Map').replace(/0$/, '3'),
      REPAIRS.replace('Repairs', 'Repairs_view'),
    ])
      expect(await status(pageOn(other, null)), other).toBe(400);
    // Its small groups are hidden: the map would show their rows.
    expect((await exported(reader, await open(reader, pageOn(TOOLS, PLAIN_MAP)))).body).toMatchObject({
      error: 'style-refused',
      kind: 'protected',
    });
    // Retired: no longer offered.
    await dana('POST', '/api/catalogue/indicator/tools/retire', { base: 1, retired: true });
    expect(await status(pageOn(TOOLS, null))).toBe(400);
  });
  test('a filter or a least value: no export once its service has a threshold, even while it renders', async () => {
    const pageOn = (ref: string, filter: object | null = null): Definition => {
      const [page] = withMap(null).pages;
      const block = structuredClone(kpi(ref));
      Object.assign(block.data.request, { filter });
      return { ...withMap(null), pages: [{ ...page, blocks: [block] }] } as never;
    };
    const status = async (definition: Definition) =>
      (await exported(reader, await open(reader, definition))).status;
    const free = {
      disclosureThreshold: null,
      dimensions: [{ id: 'kind', name: 'Genre', field: 'kind', zoning: null }],
    };
    const least = { kind: 'min', field: 'price' };
    await publish(dana, indicator({ ...free, id: 'plain' }), 'indicator');
    await publish(dana, indicator({ ...free, id: 'least', measure: least }), 'indicator');
    const rate = { kind: 'rate', numerator: least, denominator: { kind: 'count' }, per: 1 };
    await publish(dana, indicator({ ...free, id: 'rate', measure: rate }), 'indicator');
    const conditions = [{ op: 'in', dimension: 'kind', values: ['x'] }];
    const filtered = pageOn('plain@1', { match: 'all', groups: [{ match: 'all', conditions }] });
    const few = [filtered, pageOn('least@1'), pageOn('rate@1')];
    for (const page of few) expect(await status(page)).toBe(200);
    const beside = { id: 'beside', source: { layerUrl: REPAIRS.replace(/0$/, '4'), label: 'Suivi' } };
    whileRendering = () => publish(dana, indicator(beside), 'indicator');
    expect(await status(filtered)).toBe(400);
    whileRendering = async () => {};
    await dana('POST', '/api/catalogue/indicator/beside/retire', { base: 1, retired: true });
    for (const page of few) expect(await status(page)).toBe(400);
    expect(await status(pageOn('plain@1'))).toBe(200);
  });
  test('a layer compared to a protected one is protected too, until it is signed', async () => {
    const url = await open(reader, withMap(PLAIN_MAP));
    await publish(dana, indicator(), 'indicator');
    expect((await exported(reader, url)).status).toBe(200);
    const [source, compared] = [TOOLS, REPAIRS].map((layerUrl) => ({ layerUrl, label: 'Suivi' }));
    const references = [{ id: 'all', label: 'Tout', level: null, source: compared }];
    const tools = indicator({ ...{ id: 'tools', disclosureThreshold: null }, source, references });
    await publish(dana, tools, 'indicator');
    expect(await exported(reader, url)).toEqual(refused({ kind: 'protected', layer: 'one' }));
    await publish(ada, policy(TOOLS, { showsProtected: [{ indicator: 'tools', threshold: 5 }] }));
    expect((await exported(reader, url)).status).toBe(200);
  });
  test('retiring an indicator does not open its layer', async () => {
    await publish(dana, indicator(), 'indicator');
    const url = await saved(withMap(SECRET_MAP));
    await dana('POST', '/api/catalogue/indicator/repairs/retire', { base: 1, retired: true });
    expect(await exported(reader, url)).toEqual(refused({ kind: 'protected', layer: 'one' }));
    // Its signature is still to review.
    await publish(ada, policy(REPAIRS, { showsProtected: [{ indicator: 'repairs', threshold: 5 }] }));
    expect((await exported(reader, url)).status).toBe(200);
    await publish(dana, indicator({ version: 2, disclosureThreshold: 11 }), 'indicator');
    expect((await ada('GET', '/api/signatures')).body.items).toHaveLength(1);
  });
  test('an export reads the web map again: it may have changed since the save', async () => {
    await publish(dana, indicator(), 'indicator');
    const url = await open(reader);
    expect((await reader('PATCH', url, addMap(PLAIN_MAP, 1))).status).toBe(200);
    portal.item = async () => Response.json(mapOf(REPAIRS));
    expect(await exported(reader, url, 2)).toEqual(refused({ kind: 'protected', layer: 'one' }));
  });
  test('a file shows no map that the infographic does not have', async () => {
    const [none, one] = [await open(reader), await open(reader, withMap(PLAIN_MAP))];
    expect(await exported(reader, none, 1, [drawn])).toEqual({ status: 400, body: { error: 'invalid' } });
    const prints = printOf([printed(TOOLS)]);
    expect((await exported(reader, one, 1, [{ ...drawn, id: 'map-2' }], prints)).status).toBe(400);
    // Nor one without what it was printed from.
    expect((await exported(reader, one, 1, [drawn])).status).toBe(400);
    expect((await exported(reader, one, 1, [drawn], [])).status).toBe(400);
    expect((await exported(reader, one, 1, [drawn], [...prints, ...prints])).status).toBe(400);
    rendered.length = 0;
    expect((await exported(reader, one, 1, [drawn], prints)).status).toBe(200);
    // The renderer has nothing to do with it.
    expect(Object.keys(JSON.parse(rendered[0] ?? ''))).toEqual(['output', 'document']);
  });
  test('a file whose maps were printed from something else than the infographic is refused', async () => {
    const url = await open(reader, withMap(PLAIN_MAP));
    const ask = (...prints: Parameters<typeof printOf>) =>
      exported(reader, url, 1, [drawn], printOf(...prints));
    const layer = printed(TOOLS);
    const other = refused({ kind: 'other-layer', layer: 'one' });
    expect(await ask([printed(REPAIRS)])).toEqual(other);
    expect(await ask([printed(REPAIRS, { layerType: 'OpenStreetMap' })])).toEqual(other);
    expect(await ask([printed(TOOLS, { layerType: 'GroupLayer' })])).toMatchObject(
      refused({ kind: 'unknown-source' }),
    );
    const wider = printed(TOOLS, { layerDefinition: { definitionExpression: "name = 'x') OR (1=1" } });
    await publish(ada, policy(TOOLS, { labelFields: ['name'], filterFields: ['name'] }));
    expect(await ask([wider])).toEqual(refused({ kind: 'filter', layer: 'one' }));
    const labelingInfo = [{ labelExpressionInfo: { expression: '$feature.secret' } }];
    const told = printed(TOOLS, { layerDefinition: { drawingInfo: { labelingInfo } } });
    expect(await ask([told])).toEqual(refused({ kind: 'label', layer: 'one' }));
    expect(await ask([{ ...layer, popupInfo: { title: '{secret}' } }])).toEqual(refused({ kind: 'label' }));
    expect(rendered).toEqual([]);
    expect((await ask([layer])).status).toBe(200);
  });
  test('a threshold published while the file is made: nobody has any of it', async () => {
    const url = await open(reader, withMap(SECRET_MAP));
    const prints = printOf([printed(REPAIRS)]);
    whileRendering = () => publish(dana, indicator(), 'indicator');
    const no = refused({ kind: 'protected', layer: 'one' });
    expect(await exported(reader, url, 1, [drawn], prints)).toEqual(no);
    expect(rendered).toHaveLength(1);
    const { rows } =
      await sql`select 1 from exports where definition_id = ${url.split('/').at(-1)}::uuid`.execute(database);
    expect(rows).toEqual([]);
    // The same for an edition, and for a new file of an old one.
    await sql`truncate catalogue_entries`.execute(database);
    expect(await freeze(url, [drawn], prints)).toMatchObject(no);
    expect((await reader('GET', `${url}/editions`)).body.items).toEqual([]);
    await sql`truncate catalogue_entries`.execute(database);
    whileRendering = async () => {};
    const { body } = await freeze(url, [drawn], prints);
    whileRendering = () => publish(dana, indicator(), 'indicator');
    expect(await reader('POST', `/api/editions/${body.id}/files`, { output: 'png' })).toMatchObject(no);
    expect((await reader('GET', `${url}/editions`)).body.items[0].files).toHaveLength(body.files.length);
  });
  test('an old revision is not exported, even with a name: the present one says nothing of it', async () => {
    const url = await open(reader, withMap(SECRET_MAP));
    await reader('POST', `${url}/versions`, { name: 'Avant' });
    const patches = [{ op: 'remove', path: '/pages/0/blocks/0' }];
    expect((await reader('PATCH', url, retitle('', 1, { patches }))).body).toEqual({ revision: 2 });
    expect(await exported(reader, url, 1)).toEqual({ status: 409, body: { error: 'conflict', revision: 2 } });
    expect((await exported(reader, url, 2)).status).toBe(200);
  });
  test('the maps are judged before the body is read: none waits for the Portal', async () => {
    const alloc = vi.spyOn(Buffer, 'allocUnsafeSlow');
    await publish(dana, indicator(), 'indicator');
    const url = await saved(withMap(SECRET_MAP));
    // Not JSON: a service that had read it would say so.
    const { statusCode } = await service.app.inject({
      ...{ method: 'POST', url: `${url}/exports`, payload: 'x'.repeat(100_003) },
      headers: { 'x-esri-authorization': 'Bearer token-rita', 'content-type': 'application/json' },
    });
    expect(statusCode).toBe(422);
    expect(alloc).not.toHaveBeenCalledWith(100_003);
    alloc.mockRestore();
  });
  test('a template of an atlas prints what the map draws, and nothing else', async () => {
    const url = await open(reader, withMap(PLAIN_MAP));
    const layer = { ...{ id: 'one', layerType: 'ArcGISFeatureLayer' }, url: TOOLS };
    const ask = (operationalLayers: object[], more: object = {}) => {
      const template = JSON.stringify({ operationalLayers, ...more });
      const seen = { layers: [], attributions: [], home: null };
      return reader('POST', '/api/jobs', {
        ...{ kind: 'atlas', definition: url.split('/').at(-1), revision: 1, level: 'zone', order: 'name' },
        ...{ codes: ['Z01'], prints: [{ block: 'map-1', template, seen }] },
      });
    };
    const other = refused({ kind: 'other-layer', layer: 'one' });
    expect(await ask([{ ...layer, url: REPAIRS }])).toMatchObject(other);
    expect(await ask([layer], { baseMap: { baseMapLayers: [{ id: 'one', url: REPAIRS }] } })).toMatchObject(
      other,
    );
    await publish(dana, indicator(), 'indicator');
    // Whatever the map is, and even one that the Portal does not show.
    const secret = refused({ kind: 'protected', layer: 'one' });
    expect(await ask([{ ...layer, url: REPAIRS }])).toMatchObject(secret);
    expect(await ask([{ ...layer, title: 'Un', more: { url: REPAIRS } }])).toMatchObject({ status: 422 });
    // Neither the names of the print service, nor the servers that want a token, are other layers.
    const written = { ...layer, url: TOOLS.replace('server.', 'SERVER.') };
    const tiles = { id: 'wms', type: 'wms', url: 'https://maps.example/wms' };
    // That the map does not have, then has.
    expect(await ask([written, tiles])).toMatchObject(refused({ kind: 'other-layer', layer: 'wms' }));
    const { baseMap, operationalLayers } = mapOf(TOOLS);
    const wms = { ...tiles, layerType: 'WMS' };
    portal.item = async () => Response.json({ baseMap, operationalLayers: [...operationalLayers, wms] });
    const additionalTokens = [{ url: `${HOST}/` }];
    expect((await ask([{ ...written, additionalTokens }, tiles])).status).toBe(201);
  });
  test('4 maps in a page: the others are refused, and those that are there can be removed', async () => {
    const maps = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        ...block((from + i + 1).toString(16).padStart(32, '0')),
        id: `map-${from + i}`,
      }));
    const patches = (blocks: object[]) =>
      blocks.map((value) => ({ op: 'add', path: '/pages/0/blocks/0', value }));
    let asked = 0;
    portal.item = async () => {
      asked++;
      return Response.json(mapOf(TOOLS));
    };
    const url = await open(reader);
    expect((await reader('PATCH', url, retitle('', 1, { patches: patches(maps(0, 4)) }))).status).toBe(200);
    const fifth = { error: 'style-refused', kind: 'too-many-maps', path: '/webmap' };
    asked = 0;
    const many = await reader('PATCH', url, retitle('', 2, { patches: patches(maps(4, 100)) }));
    expect(many).toMatchObject({ status: 422, body: fifth });
    expect(asked).toBeLessThanOrEqual(4);
    // A blank one counts too.
    const blank = (from: number, count: number) => maps(from, count).map((one) => ({ ...one, webmap: null }));
    const one = await reader('PATCH', url, retitle('', 2, { patches: patches(blank(4, 1)) }));
    expect(one).toMatchObject({ status: 422, body: fifth });

    // Of a page, not of a document.
    const second = [
      { op: 'add', path: '/pages/1', value: { id: 'page-2', grid: null, blocks: maps(200, 4) } },
    ];
    expect((await reader('PATCH', url, retitle('', 2, { patches: second }))).status).toBe(200);
    const ninth = [{ op: 'add', path: '/pages/1/blocks/4', value: maps(204, 1)[0] }];
    const last = await reader('PATCH', url, retitle('', 3, { patches: ninth }));
    expect(last).toMatchObject({ status: 422, body: { ...fifth, block: 'map-204' } });

    // A new page has the same limit. One written before it is kept.
    const six = { ...newDefinition('page-1'), pages: [{ id: 'page-1', grid: null, blocks: maps(0, 6) }] };
    const made = await reader('POST', '/api/definitions', { definition: six, layout: null });
    expect(made).toMatchObject({ status: 422, body: fifth });
    const old = await saved(six);
    asked = 0;
    expect(await exported(reader, old)).toMatchObject({ status: 422, body: { ...fifth, block: 'map-4' } });
    expect(asked).toBe(0);
    const remove = [{ op: 'remove', path: '/pages/0/blocks/0' }];
    expect((await reader('PATCH', old, retitle('', 1, { patches: remove }))).status).toBe(200);
    const change = [{ op: 'replace', path: '/pages/0/blocks/0/webmap', value: PLAIN_MAP }];
    expect((await reader('PATCH', old, retitle('', 2, { patches: change }))).status).toBe(200);
    expect((await exported(reader, old, 3)).status).toBe(422);
    expect((await reader('PATCH', old, retitle('', 3, { patches: remove }))).status).toBe(200);
    expect((await exported(reader, old, 4)).status).toBe(200);

    // The same with blank ones: it opens, can be changed, and is exported once repaired.
    const five = await saved({
      ...newDefinition('page-1'),
      pages: [{ id: 'page-1', grid: null, blocks: blank(0, 5) }],
    });
    expect((await reader('GET', five)).status).toBe(200);
    expect(await exported(reader, five)).toMatchObject({ status: 422, body: { ...fifth, block: 'map-4' } });
    const turned = [{ op: 'replace', path: '/pages/0/blocks/0/rotation', value: 10 }];
    expect((await reader('PATCH', five, retitle('', 1, { patches: turned }))).status).toBe(200);
    expect((await reader('PATCH', five, retitle('', 2, { patches: remove }))).status).toBe(200);
    expect((await exported(reader, five, 3)).status).toBe(200);
  });
  test('4 maps in each page: another page has its own', async () => {
    portal.item = async () => Response.json(mapOf(TOOLS));
    const maps = (page: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...block(PLAIN_MAP), id: `map-${page}-${i}` }));
    const url = await open(reader, {
      ...newDefinition('page-1'),
      pages: [1, 2, 3, 4].map((page) => ({ id: `page-${page}`, grid: null, blocks: maps(page, 4) })),
    });
    expect((await exported(reader, url)).status).toBe(200);
    const add = [{ op: 'add', path: '/pages/2/blocks/4', value: { ...block(PLAIN_MAP), id: 'fifth' } }];
    const refused = { error: 'style-refused', kind: 'too-many-maps', path: '/webmap' };
    expect(await reader('PATCH', url, retitle('', 1, { patches: add }))).toMatchObject({
      ...{ status: 422, body: { ...refused, block: 'fifth' } },
    });
    // Named by its own place, not by that in the infographic.
    const made = await reader('POST', '/api/definitions', {
      definition: {
        ...newDefinition('page-1'),
        pages: [
          { id: 'page-1', grid: null, blocks: maps(1, 1) },
          { id: 'page-2', grid: null, blocks: maps(2, 5) },
        ],
      },
      layout: null,
    });
    expect(made).toMatchObject({ status: 422, body: { ...refused, block: 'map-2-4' } });
  });
  test('an infographic without a map asks nothing of the Portal', async () => {
    let asked = 0;
    portal.item = async () => {
      asked++;
      return new Response(null, { status: 503 });
    };
    await publish(dana, indicator(), 'indicator');
    const url = await open(reader, titled('Un'));
    await reader('PATCH', url, retitle('Deux', 1));
    expect((await exported(reader, url, 2)).status).toBe(200);
    expect(asked).toBe(0);
  });

  const documentWith = (blocks: object[]) => ({
    ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
    pages: [{ title: 'Page 1', format: 'square', blocks }],
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1, sources: [], dataDate: null },
  });
  const freeze = (url: string, blocks: object[] = [], prints?: object[]) =>
    reader('POST', `${url}/editions`, {
      ...{ name: 'Janvier', results: [], document: documentWith(blocks) },
      ...(prints && { prints }),
    });
  test('an edition does not get round the policies, when it is frozen or later', async () => {
    const url = await open(reader, withMap(SECRET_MAP));
    expect(await freeze(url, [drawn])).toMatchObject({ status: 400, body: { error: 'invalid' } });
    const other = refused({ kind: 'other-layer', layer: 'one' });
    expect(await freeze(url, [drawn], printOf([printed(TOOLS)]))).toMatchObject(other);
    const early = await freeze(url, [drawn], printOf([printed(REPAIRS)]));
    expect(early.status).toBe(201);
    await publish(dana, indicator(), 'indicator');
    rendered.length = 0;
    const no = refused({ kind: 'protected', layer: 'one' });
    expect(await freeze(url, [drawn])).toMatchObject(no);
    // Frozen before: what it holds stays, but nothing new is drawn from it.
    const more = `/api/editions/${early.body.id}/files`;
    expect(await reader('POST', more, { output: 'png' })).toMatchObject(no);
    expect(await reader('POST', more, { output: 'pdf-accessible' })).toMatchObject({ status: 200 });
    expect(rendered).toEqual([]);
    // A decision: its owner already had them.
    for (const { id } of early.body.files) {
      const headers = { 'x-esri-authorization': 'Bearer token-rita' };
      expect((await service.app.inject({ url: `/api/files/${id}`, headers })).statusCode).toBe(200);
    }
    expect((await reader('GET', `${url}/editions`)).body.items).toHaveLength(1);
    // A refusal is no export of the day.
    const { rows } =
      await sql`select 1 from exports where definition_id = ${url.split('/').at(-1)}::uuid`.execute(database);
    expect(rows).toHaveLength(1);
    await publish(ada, policy(REPAIRS, { showsProtected: [{ indicator: 'repairs', threshold: 5 }] }));
    expect((await reader('POST', more, { output: 'png' })).status).toBe(201);
  });
  test('an edition cannot hold a map that the infographic has not', async () => {
    const url = await open(reader);
    expect(await freeze(url, [drawn])).toMatchObject({ status: 400, body: { error: 'invalid' } });
    expect(rendered).toEqual([]);
  });
});
