import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type AtlasPrint,
  type ComposeRequest,
  type ComputedBlock,
  type ComputedDocument,
  type Definition,
  type Indicator,
  type JobPlan,
  type LayerFacts,
  neutralLayer,
  newMapBlock,
  USUAL_BASEMAP,
} from '@mapstudio/core';
import { drawn, LOCATED, layerAnswer, ZONES } from '@mapstudio/data/testing';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { openZip } from '../../../app/src/import/zip.ts';
import { createAssets } from '../assets/store.ts';
import { ApiFailure } from '../failure.ts';
import { JobFailed } from '../jobs/store.ts';
import type { JobRun } from '../jobs/worker.ts';
import { createJudge } from '../maps/judge.ts';
import { webMapOf } from '../maps/web-map.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { chart, kpi, layersOf, pageWith, ZONINGS } from '../testing/figures.ts';
import { config } from '../testing/service.ts';
import { type AtlasDeps, atlasKind } from './job.ts';

const TOKEN = 'token-of-the-job';
const CODES = ['Z06', 'Z05', 'Z03'];

describeWithDatabase('the atlas of a page', () => {
  const context = useDatabase();
  const { pool, database } = context.open();
  let layers: ReturnType<typeof layersOf>;
  let composed: ComposeRequest[];
  let joined: { headers: IncomingHttpHeaders; body: string }[];
  let steps: string[];
  let warned: object[];
  let problems: { block: string; kind: string; detail: string }[];
  let rendered: ComputedDocument[];
  let outputs: string[];
  /** On each page. */
  let blocks: ComputedBlock[];
  let render: (title: string) => Response | null;
  let thresholds: { layer: string; threshold: number }[];
  let indicators: Indicator[];
  /** Those that the page does not read. */
  let hidden: Indicator[];

  // A real one: the size of a body sent as a stream must be told, or the renderer refuses it.
  const joiner = createServer(async (request, response) => {
    const body = Buffer.concat(await Array.fromAsync(request)).toString();
    joined.push({ headers: request.headers, body });
    response.setHeader('content-length', body.length).end(body);
  });
  let address = '';
  beforeAll(async () => {
    joiner.listen(0, '127.0.0.1');
    await once(joiner, 'listening');
    address = `http://127.0.0.1:${(joiner.address() as AddressInfo).port}`;
  });
  afterAll(() => joiner.close());
  const network = globalThis.fetch;
  beforeEach(() => {
    layers = layersOf();
    [composed, joined, steps, warned, problems, thresholds, rendered] = [[], [], [], [], [], [], []];
    [outputs, blocks] = [[], []];
    [indicators, hidden] = [[LOCATED], []];
    render = () => null;
    vi.stubGlobal('fetch', layers.fetch);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await pool.query('truncate definitions, files, file_pieces, exports, audit, quotas, assets cascade');
  });

  const blankMap = ({ block }: { block: string }) => ({
    ...{ id: block, rect: { x: 10, y: 10, width: 100, height: 75 }, rotation: 0, alt: null },
    content: { kind: 'map', files: { pdf: null, svg: null }, background: '#ffffff' },
  });
  const deps = (): AtlasDeps => ({
    ...{ database, newId: randomUUID, now: () => new Date('2026-01-15T10:00:00Z'), waitMs: 1 },
    catalogue: {
      offered: async () => ({ subjects: [], indicators: [], skins: [], policies: [], thresholds }),
      read: async (_kind: unknown, id: string) => {
        const content = indicators.find((one) => one.id === id);
        if (!content) throw new ApiFailure('not-found');
        return { content };
      },
    } as unknown as AtlasDeps['catalogue'],
    config: {
      ...config,
      trustedUrls: ['https://portal.example/server'],
      deployment: { ...config.deployment, zonings: ZONINGS },
    },
    judge: createJudge(
      {
        protection: async () => ({
          ...{
            indicators: [...indicators, ...hidden],
            policies: [],
            isWhole: true,
            offered: indicators,
            used: new Map(),
          },
        }),
      } as unknown as Parameters<typeof createJudge>[0],
      config.deployment,
      () => new Date(),
    ),
    // The background that the Portal gives to all.
    readMap: async () => webMapOf({ operationalLayers: [] }),
    quotas: { of: async () => 1 } as unknown as AtlasDeps['quotas'],
    log: { warn: (fields: object) => warned.push(fields) } as unknown as AtlasDeps['log'],
    fetch: (async (url: URL, init: RequestInit) => {
      if (url.pathname === '/join') return network(new URL('/join', address), init);
      // A body with files comes piece by piece.
      const sent = JSON.parse(await new Response(init.body, { duplex: 'half' } as ResponseInit).text());
      if (url.pathname === '/render') {
        const { title } = sent.document;
        rendered.push(sent.document);
        outputs.push(sent.output);
        const file = `[${title}]`;
        return (
          render(title) ?? new Response(file, { headers: { 'content-length': `${Buffer.byteLength(file)}` } })
        );
      }
      composed.push(sent);
      const { definition, metadata, theme, maps } = sent as ComposeRequest;
      const { entity } = definition.parameters;
      return Response.json({
        ...{ definition, layout: { version: 1, paragraphs: [] }, problems, thumbnail: 'AAAA' },
        ...(maps && {
          maps: maps.seen.map(({ block }) => {
            const { xmin = 0, ymin = 0 } = maps.place.area ?? {};
            const filters = [{ layer: 'zones', sql: `(code = '${entity?.code}')` }];
            return { block, extent: { x: xmin, y: ymin, wkid: 3857, scale: 1000 }, filters };
          }),
        }),
        document: {
          ...{ version: 1, title: entity?.code ?? 'service', language: 'fr', bleed: 0, theme, metadata },
          files: [],
          pages: [
            {
              title: 'Page 1',
              format: 'a4-portrait',
              blocks: [...(maps?.seen ?? []).map(blankMap), ...blocks],
            },
          ],
        },
      });
    }) as unknown as typeof fetch,
  });
  async function stored(definition: Definition, owner = 'amber'): Promise<string> {
    const id = randomUUID();
    const at = new Date();
    await database
      .insertInto('definitions')
      .values({
        ...{ id, owner, revision: 1, title: 'Titre', format: 'a4-portrait', layout: null },
        ...{ definition: JSON.stringify(definition), created_at: at, updated_at: at, deleted_at: null },
      })
      .execute();
    return id;
  }
  const model = () => {
    const definition = pageWith(kpi('total'), chart('zones'));
    return { ...definition, title: { mode: 'locked' as const, text: 'Vélos' } };
  };
  const runOf = (definition: string, changes: object = {}): JobRun => ({
    ...{ id: randomUUID(), author: 'amber', done: 0, signal: new AbortController().signal },
    plan: {
      ...{ kind: 'atlas', definition, revision: 1, level: 'zone', codes: CODES, order: 'name' },
      ...changes,
    } as JobPlan,
    lease: { freshToken: async () => ({ token: TOKEN }), refresh: async () => ({ token: TOKEN }) },
    step: async (done, step) => void steps.push(`${done} ${step}`),
  });
  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'no error',
      (error) => (error instanceof JobFailed ? [error.failure, error.entity] : error),
    );
  const count = async (table: string) =>
    (await pool.query(`select count(*)::int as n from ${table}`)).rows[0].n;

  test('one page for each entity, in one file, with one line in the audit', async () => {
    const definition = await stored(model());
    const run = runOf(definition);
    const { file } = await atlasKind(deps())(run);
    const pages = composed.map((one) => one.definition.parameters.entity?.code ?? one.definition.title.text);
    expect(pages[0]).toBe('Vélos');
    expect(pages.slice(2, 5).toSorted()).toEqual(CODES.toSorted());
    expect(pages).toHaveLength(6);
    // Only the summary and the index are lists: any other page cites its sources.
    expect(composed.map(({ isList }) => isList ?? false)).toEqual([false, true, false, false, false, true]);
    // The figures of the page are those of its entity.
    const totals = composed.flatMap(({ definition: { parameters }, results }) =>
      parameters.entity ? [[parameters.entity.code, results[0]?.result.total]] : [],
    );
    expect(Object.fromEntries(totals)).toEqual({ Z06: 20, Z05: 9, Z03: 40 });

    expect(joined).toHaveLength(1);
    const [{ headers, body } = { headers: {}, body: '' }] = joined;
    expect(body).toBe(pages.map((name) => (CODES.includes(name) ? `[${name}]` : '[service]')).join(''));
    expect(headers['content-length']).toBe(String(body.length));
    expect(Buffer.from(String(headers['x-title']), 'base64url').toString()).toBe('Vélos');
    expect(steps.at(0)).toBe('0 data');
    expect(steps.at(-1)).toBe('3 file');

    // The pages are gone: only the file stays, and its trace.
    const { rows } = await pool.query('select id, owner, job_id, output, size from files');
    expect(rows).toEqual([{ id: file, owner: 'amber', job_id: run.id, output: 'pdf', size: body.length }]);
    expect((await pool.query('select actor, action, target, detail from audit')).rows).toEqual([
      { actor: 'amber', action: 'export', target: definition, detail: { output: 'pdf', revision: 1 } },
    ]);
    expect((await pool.query('select file_id, author from exports')).rows).toEqual([
      { file_id: file, author: 'amber' },
    ]);
    // Taken again after its end: the same file, and nothing more.
    expect(await atlasKind(deps())(run)).toEqual({ file });
    expect([joined.length, await count('exports')]).toEqual([1, 1]);
  });
  test('data with a threshold, on any layer that the page reads: nothing is read, nor made', async () => {
    const definition = await stored(model());
    thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
    expect(await failureOf(atlasKind(deps())(runOf(definition)))).toEqual(['protected', undefined]);
    thresholds = [];
    indicators = [{ ...LOCATED, disclosureThreshold: 5 }];
    expect(await failureOf(atlasKind(deps())(runOf(definition)))).toEqual(['protected', undefined]);
    expect([layers.calls, composed, await count('files')]).toEqual([[], [], 0]);
  });
  test('a threshold published while the pages are made: no file at all', async () => {
    const definition = await stored(model());
    render = () => {
      thresholds = [{ layer: 'https://other.example/arcgis/rest/services/x/MapServer/0', threshold: 5 }];
      if (composed.length === 6) thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
      return null;
    };
    expect(await failureOf(atlasKind(deps())(runOf(definition)))).toEqual(['protected', undefined]);
    expect([joined, await count('exports'), await count('audit')]).toEqual([[], 0, 0]);
  });
  test('a page that is not complete names its entity', async () => {
    const definition = await stored(model());
    problems = [{ block: 'total', kind: 'no-data', detail: '' }];
    render = (title) => (title === 'Z05' ? new Response(null, { status: 500 }) : null);
    expect(await failureOf(atlasKind(deps())(runOf(definition)))).toEqual(['render', 'Z05']);
    // Three times.
    expect(composed.filter((one) => one.definition.parameters.entity?.code === 'Z05')).toHaveLength(3);
    problems = [{ block: 'total', kind: 'missing-source', detail: '' }];
    expect(await failureOf(atlasKind(deps())(runOf(definition)))).toEqual(['page', undefined]);
    expect(warned).toMatchObject([{ block: 'total', reason: 'missing-source' }]);
  });
  test('a layer or a renderer that fails once does not stop the atlas', async () => {
    const definition = await stored(model());
    let failures = 1;
    render = () => (failures-- > 0 ? new Response(null, { status: 500 }) : null);
    expect(await atlasKind(deps())(runOf(definition))).toHaveProperty('file');
    expect(joined[0]?.body.match(/\[/g)).toHaveLength(6);
  });
  test('refused before any page: a model of several pages, none of which is chosen in silence', async () => {
    const definition = model();
    definition.pages.push({ id: 'page-2', grid: null, blocks: [] });
    expect(await failureOf(atlasKind(deps())(runOf(await stored(definition))))).toEqual(['pages', undefined]);
    expect(composed).toEqual([]);
  });
  test('refused before any page: a code that is not in the list, another revision, the quota', async () => {
    const definition = await stored(model());
    const ask = (changes: object, more: object = {}) =>
      failureOf(atlasKind({ ...deps(), ...more })(runOf(definition, changes)));
    expect(await ask({ codes: ['Z06', "x' or 1=1"] })).toEqual(['source', "x' or 1=1"]);
    expect(layers.calls.map(({ params }) => params.where).join()).not.toContain("x'");
    expect(await ask({ level: 'other' })).toEqual(['source', undefined]);
    expect(await ask({ revision: 2 })).toEqual(['changed', undefined]);
    expect(await ask({ definition: await stored(model(), 'basil') })).toEqual(['changed', undefined]);
    expect(await ask({}, { quotas: { of: async () => 0 } })).toEqual(['export-quota', undefined]);
    expect(composed).toEqual([]);
  });
  const image = (id: string, asset: string): Definition['pages'][number]['blocks'][number] => ({
    ...{ id, type: 'image', asset, alt: 'Emblème', group: null, mode: 'locked', tone: 'original' },
    crop: { x: 0, y: 0, width: 1, height: 1 },
    placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  });
  const added = async (bytes: Buffer, type: 'image/png' | 'application/json', owner = 'amber') => {
    const own = { ...deps(), quotas: { of: async () => 1000 } } as unknown as Parameters<
      typeof createAssets
    >[0];
    const user = { username: owner, groups: [] } as unknown as Parameters<
      ReturnType<typeof createAssets>['add']
    >[0];
    return (await createAssets(own).add(user, { type, width: 1, height: 1, bytes })).id;
  };
  test('the images of the page go with each page that names them, once each', async () => {
    const bytes = randomBytes(100_000);
    const drawing = { tag: 'svg', attributes: { viewBox: '0 0 1 1' }, children: [] };
    const [logo, sign] = [
      await added(bytes, 'image/png'),
      await added(Buffer.from(JSON.stringify(drawing)), 'application/json'),
    ];
    const page = model();
    page.pages[0]?.blocks.push(image('one', logo), image('two', logo), image('three', sign));
    await atlasKind(deps())(runOf(await stored(page)));
    const [cover, , entity] = composed;
    expect(entity?.images).toEqual([
      { id: logo, type: 'image/png', base64: bytes.toString('base64') },
      { id: sign, drawing },
    ]);
    // They stay with the page of an entity.
    expect(cover?.images).toBeUndefined();
  });
  test('images too heavy together, or that are not those of the author: nothing is made', async () => {
    const heavy = await Promise.all([1, 2, 3].map(() => added(randomBytes(6 * 1024 * 1024), 'image/png')));
    const page = model();
    page.pages[0]?.blocks.push(...heavy.map((asset, i) => image(`image-${i}`, asset)));
    expect(await failureOf(atlasKind(deps())(runOf(await stored(page))))).toEqual([
      'heavy-images',
      undefined,
    ]);
    const other = model();
    other.pages[0]?.blocks.push(image('one', await added(randomBytes(10), 'image/png', 'basil')));
    expect(await failureOf(atlasKind(deps())(runOf(await stored(other))))).toEqual(['page', undefined]);
    expect(composed).toEqual([]);
    expect(warned).toMatchObject([{ reason: 'HEAVY_IMAGES' }, { reason: 'NO_IMAGE' }]);
  });

  const TASK = 'https://portal.example/server/rest/services/Print/GPServer/Export';
  const FILE = 'https://portal.example/server/rest/directories/output/map.pdf';
  const PDF = Buffer.from('%PDF-1.7 a map %%EOF');
  /** The print service, and the places of the zones. */
  function printing({ file = PDF, area = true }: { file?: Uint8Array; area?: boolean } = {}) {
    const webMaps: ReturnType<typeof JSON.parse>[] = [];
    vi.stubGlobal('fetch', async (address: string | URL, init: RequestInit) => {
      const url = String(address);
      const at = url.replace(/\?.*/, '');
      const params = Object.fromEntries(new URLSearchParams(String(init?.body)));
      if (at.endsWith('/portals/self'))
        return Response.json({ helperServices: { printTask: { url: TASK } } });
      if (at.endsWith('/community/groups') || at.endsWith('/search')) return Response.json({ results: [] });
      if (at === TASK) return Response.json({ executionType: 'esriExecutionTypeSynchronous' });
      if (at === FILE) return new Response(Buffer.from(file));
      if (at === `${TASK}/execute`) {
        webMaps.push(JSON.parse(params.Web_Map_as_JSON as string));
        return Response.json({ results: [{ paramName: 'Output_File', value: { url: FILE } }] });
      }
      const zone = /\(code = 'Z0(\d)'\)/.exec(params.where ?? '');
      if (params.returnExtentOnly && zone) {
        const side = Number(zone[1]) * 1000;
        const extent = { xmin: side, ymin: side, xmax: side + 1, ymax: side + 1 };
        return Response.json({ count: 1, extent: area ? extent : { xmin: 'NaN' } });
      }
      return layers.fetch(url, init);
    });
    return webMaps;
  }
  const ZONES_LAYER = 'https://portal.example/server/rest/services/zones/FeatureServer/0';
  const mapped = () => {
    const page = model();
    const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
    const layers = [{ ...neutralLayer('added', ZONES_LAYER), added: true }];
    page.pages[0]?.blocks.push({ ...newMapBlock('map', placement, null), layers });
    return page;
  };
  const spatialReference = { wkid: 102100, latestWkid: 3857 };
  const template = JSON.stringify({
    mapOptions: { extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1, spatialReference }, scale: 1 },
    operationalLayers: [
      {
        ...{ id: 'zones', url: ZONES_LAYER },
        layerDefinition: { definitionExpression: '(1=0)' },
      },
    ],
  });
  const facts: LayerFacts = {
    ...{ key: 'zones', url: 'https://portal.example/server/x', title: 'Zones', geometry: 'polygon' as const },
    ...{ fields: [], nameField: null, sublayers: ['https://portal.example/server/x'], problem: null },
  };
  const prints = [
    { block: 'map', template, seen: { layers: [{ facts, original: null }], attributions: [], home: null } },
  ] satisfies AtlasPrint[];

  test('each map is printed at the place of its entity, with the token of the job', async () => {
    const webMaps = printing();
    await atlasKind(deps())(runOf(await stored(mapped()), { prints }));
    const places = webMaps.map(({ mapOptions, operationalLayers: [zones] }) => [
      ...[(mapOptions.extent.xmin + mapOptions.extent.xmax) / 2, zones.token],
      zones.layerDefinition.definitionExpression,
    ]);
    expect(places.toSorted()).toEqual([
      [3000, TOKEN, "((code = 'Z03'))"],
      [5000, TOKEN, "((code = 'Z05'))"],
      [6000, TOKEN, "((code = 'Z06'))"],
    ]);
    // The renderer gets the map, and neither the token nor the address of a layer.
    expect(JSON.stringify([composed, rendered])).not.toMatch(
      /token-of-the-job|server\/x|definitionExpression/,
    );
    expect(composed.map(({ maps }) => maps !== undefined)).toEqual([false, false, true, true, true, false]);
    const [, , page] = rendered;
    expect(page?.files).toEqual([
      { id: 'p3-map-1', type: 'application/pdf', base64: PDF.toString('base64') },
    ]);
    expect(page?.pages[0]?.blocks[0]?.content).toMatchObject({ files: { pdf: 'p3-map-1', svg: null } });
    expect(steps).toContain('0 maps');
    expect(warned).toEqual([]);
  });
  test('maps that the author did not agree to: nothing is read', async () => {
    const webMaps = printing();
    const ask = async (page: Definition, changes: object) =>
      failureOf(atlasKind(deps())(runOf(await stored(page), changes)));
    expect(await ask(mapped(), {})).toEqual(['print', undefined]);
    expect(await ask(model(), { prints })).toEqual(['print', undefined]);
    expect(await ask(mapped(), { prints: [{ ...prints[0], template: '{}' }] })).toEqual(['print', undefined]);
    expect([webMaps, composed, layers.calls]).toEqual([[], [], []]);
  });
  test('a map that is too heavy, or that is no clean PDF, stops the atlas at its entity', async () => {
    const definition = await stored(mapped());
    const failure = () => failureOf(atlasKind(deps())(runOf(definition, { prints })));
    printing({ file: Buffer.alloc(8 * 1024 * 1024 + 1) });
    const first = await failure();
    expect(first).toEqual(['heavy-map', expect.stringMatching(/^Z0/)]);
    // A print may go better the next time, but it leaks nothing.
    const webMaps = printing({ file: Buffer.from(`%PDF-1.7 ${TOKEN} %%EOF`) });
    expect(await failure()).toEqual(['print', expect.stringMatching(/^Z0/)]);
    expect(webMaps).toHaveLength(3);
    expect(warned).toMatchObject([{ block: 'map', reason: 'HEAVY_MAP' }, ...Array(3).fill({ block: 'map' })]);
    expect([rendered.flatMap(({ files }) => files), await count('exports')]).toEqual([[], 0]);
    printing();
    render = (title) => (CODES.includes(title) ? new Response(null, { status: 413 }) : null);
    expect(await failure()).toEqual(['heavy-map', expect.stringMatching(/^Z0/)]);
  });
  test('an entity without a place stops the atlas, and is named: its map would show another place', async () => {
    const webMaps = printing({ area: false });
    const failure = await failureOf(atlasKind(deps())(runOf(await stored(mapped()), { prints })));
    expect(failure).toEqual(['no-place', expect.stringMatching(/^Z0/)]);
    // A zoning without any: not even a first page.
    composed = [];
    const own = deps();
    const zonings = ZONINGS.map((zoning) => ({ ...zoning, hasShapes: false }));
    own.config = { ...own.config, deployment: { ...own.config.deployment, zonings } };
    expect(await failureOf(atlasKind(own)(runOf(await stored(mapped()), { prints })))).toEqual([
      'no-place',
      undefined,
    ]);
    expect([composed, webMaps]).toEqual([[], []]);
  });
  test('the maps are judged before the first page and before the file, with the token of the job', async () => {
    printing();
    const definition = mapped();
    const [item, layer] = [
      'a'.repeat(32),
      'https://portal.example/server/rest/services/hidden/FeatureServer/0',
    ];
    const block = definition.pages[0]?.blocks.find(({ id }) => id === 'map');
    Object.assign(block ?? {}, { webmap: item });
    const asked: { token: string; at: number }[] = [];
    let isChanged = false;
    let isRenewed = false;
    const zones = { id: 'zones', url: ZONES_LAYER };
    const own = deps();
    own.readMap = async (_user, token, one) => {
      // The background that the Portal gives to all is apart.
      if (one !== item) return webMapOf({ operationalLayers: [] });
      asked.push({ token, at: rendered.length });
      if (token === TOKEN && isRenewed) return null;
      return webMapOf({ operationalLayers: [zones, ...(isChanged ? [{ id: 'more', url: layer }] : [])] });
    };
    const id = await stored(definition);
    const run = () => {
      const made = runOf(id, { prints });
      return { ...made, lease: { ...made.lease, refresh: async () => ({ token: 'renewed' }) } };
    };
    await atlasKind(own)(run());
    expect(asked).toEqual([
      { token: TOKEN, at: 0 },
      // Before the work of joining the pages, and with the whole file there.
      { token: TOKEN, at: 6 },
      { token: TOKEN, at: 6 },
    ]);
    // Someone changed the web map in the Portal, and the token of the job was renewed.
    await pool.query('truncate exports, audit cascade');
    hidden = [{ ...LOCATED, id: 'hidden', disclosureThreshold: 5, source: { layerUrl: layer, label: '' } }];
    render = () => {
      [isChanged, isRenewed] = [true, true];
      return null;
    };
    joined = [];
    expect(await failureOf(atlasKind(own)(run()))).toEqual(['protected', undefined]);
    expect([joined, await count('exports')]).toEqual([[], 0]);
    // And before the first page.
    [composed, asked.length] = [[], 0];
    expect(await failureOf(atlasKind(own)(run()))).toEqual(['protected', undefined]);
    expect([composed, asked.at(-1)?.token]).toEqual([[], 'renewed']);
  });
  test('a threshold published while the pages are joined, or during the last judgement: no file', async () => {
    printing();
    const definition = mapped();
    const layer = 'https://portal.example/server/rest/services/hidden/FeatureServer/0';
    const block = definition.pages[0]?.blocks.find(({ id }) => id === 'map');
    Object.assign(block ?? {}, { webmap: 'a'.repeat(32) });
    const id = await stored(definition);
    const secret = {
      ...LOCATED,
      id: 'hidden',
      disclosureThreshold: 5,
      source: { layerUrl: layer, label: '' },
    };
    const changes = {
      // On the page, on its map, and in the web map itself.
      page: () => {
        thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
      },
      map: () => {
        hidden = [{ ...secret, source: { layerUrl: ZONES_LAYER, label: '' } }];
      },
      portal: () => {
        hidden = [secret];
        isChanged = true;
      },
    };
    let isChanged = false;
    for (const [what, change] of Object.entries(changes))
      for (const moment of ['join', 'judgement']) {
        // Read by the last judgement already: what the Portal says after it is the instant that is left.
        if (what === 'portal' && moment === 'judgement') continue;
        [thresholds, hidden, joined, isChanged] = [[], [], [], false];
        const own = deps();
        let reads = 0;
        own.readMap = async (_user, _token, item) => {
          if (item === USUAL_BASEMAP) return webMapOf({ operationalLayers: [] });
          const added = isChanged ? [{ id: 'more', url: layer }] : [];
          if (++reads === 3 && moment === 'judgement') change();
          return webMapOf({ operationalLayers: [{ id: 'zones', url: ZONES_LAYER }, ...added] });
        };
        const { fetch } = own;
        own.fetch = (async (url: URL, init: RequestInit) => {
          if (url.pathname === '/join' && moment === 'join') change();
          return fetch(url, init);
        }) as typeof own.fetch;
        const failure = await failureOf(atlasKind(own)(runOf(id, { prints })));
        expect([what, moment, failure]).toEqual([what, moment, ['protected', undefined]]);
        expect(joined).toHaveLength(1);
        for (const table of ['exports', 'audit']) expect(await count(table)).toBe(0);
        // Its 6 pages, that the worker removes with the job: not the file.
        expect(await count('files')).toBe(6);
        await pool.query('truncate files, file_pieces cascade');
      }
  });
  test('a cancellation leaves neither a file nor a trace', async () => {
    const stop = new AbortController();
    const definition = await stored(model());
    render = (title) => {
      if (title === 'Z05') stop.abort(new Error('cancelled'));
      return null;
    };
    const run = { ...runOf(definition), signal: stop.signal };
    expect(await failureOf(atlasKind(deps())(run))).toEqual(new Error('cancelled'));
    expect([joined, await count('exports')]).toEqual([[], 0]);
  });
  /** A zoning of these entities, by code. */
  const zoned = (names: Record<string, string>) =>
    vi.stubGlobal('fetch', async (address: string, init: RequestInit) => {
      const url = String(address);
      if (!url.startsWith(ZONES.source.layerUrl)) return layers.fetch(url, init);
      const rows = Object.entries(names).map(([code, name], i) => ({
        ...{ OBJECTID: i + 1, code, name, sector_code: 'S1', residents: 100 },
      }));
      const params = Object.fromEntries(new URLSearchParams(String(init?.body)));
      return Response.json(layerAnswer(drawn(rows), params, url.endsWith('/query')));
    });
  const ZIP = { output: 'zip' };
  /** The bytes of a file that was kept, as they are sent. */
  const keptBytes = async (id?: string) => {
    const { rows } = await pool.query('select bytes from file_pieces where file_id = $1 order by n', [id]);
    return Buffer.concat(rows.map(({ bytes }) => bytes));
  };
  const namesIn = (zip: Buffer) => zip.toString().match(/\d{3}-[^\0[]*?\.pdf(?=\[)/g);
  const heading = (tag: 'h1' | 'h2', id: string): ComputedBlock => ({
    ...{ id, rect: { x: 10, y: 10, width: 100, height: 20 }, rotation: 0, alt: null },
    content: {
      kind: 'text',
      paragraphs: [
        {
          ...{ tag, y: 0, height: 5, key: 'k' },
          style: { family: 'Source Sans 3', size: 10, lineHeight: 1.4, weight: 400, color: '#112233' },
          lines: [{ runs: [{ text: 'Vélos' }], x: 0, width: 30, baseline: 4, wordSpacing: 0 }],
        },
      ],
    },
  });
  const ACCESSIBLE = { pdf: 'pdf-accessible' };
  const often = (): AtlasDeps => ({
    ...deps(),
    quotas: { of: async () => 9 } as unknown as AtlasDeps['quotas'],
  });
  test('for screen readers: every page is, in one file or in an archive', async () => {
    const definition = await stored(model());
    blocks = [heading('h1', 'title')];
    await atlasKind(often())(runOf(definition, ACCESSIBLE));
    // A cover, a summary, three entities, an index.
    expect(outputs).toEqual(Array.from({ length: 6 }, () => 'pdf-accessible'));
    expect(joined).toHaveLength(1);
    outputs = [];
    await atlasKind(often())(runOf(definition, { ...ACCESSIBLE, ...ZIP }));
    expect(outputs).toEqual(Array.from({ length: 3 }, () => 'pdf-accessible'));
    const traces = [{ output: 'pdf-accessible' }, { output: 'zip' }];
    expect((await pool.query('select output from exports order by output')).rows).toEqual(traces);
    expect((await pool.query('select detail from audit')).rows.map(({ detail }) => detail)).toMatchObject(
      traces,
    );
  });
  test('for screen readers: what they would not be told stops the atlas, with the checks of an export', async () => {
    const definition = await stored(model());
    const failure = (more: object = {}) =>
      failureOf(atlasKind(often())(runOf(definition, { ...ZIP, ...more })));
    for (const [some, reason] of [
      [[], 'nothing-to-read'],
      [[heading('h2', 'early'), heading('h1', 'title')], 'title-order'],
      [
        [heading('h1', 'title'), { ...blankMap({ block: 'image' }), alt: ' ' } as ComputedBlock],
        'missing-alt',
      ],
    ] as const) {
      [blocks, warned] = [[...some], []];
      expect(await failure(ACCESSIBLE)).toEqual(['not-accessible', expect.any(String)]);
      expect(warned).toMatchObject([{ reason }]);
      // Nothing of it stops an ordinary PDF.
      expect(await failure()).toBe('no error');
    }
  });
  const PRINTER = { pdf: 'pdf-printer' };
  const warnedOf = (title: string, warnings: string) =>
    new Response(`[${title}]`, {
      headers: { 'content-length': `${title.length + 2}`, 'x-export-warnings': warnings },
    });
  test('for a printer: every page is, and what changed in its colours is told once, in both files', async () => {
    const definition = await stored(model());
    const changed: Record<string, string> = {
      Z05: 'transparency-shift',
      Z06: 'transparency-shift,gradient-rasterized',
    };
    render = (title) => (changed[title] ? warnedOf(title, changed[title]) : null);
    const warnings = ['gradient-rasterized', 'transparency-shift'];
    const run = runOf(definition, PRINTER);
    // The job is there, and only waits for its end.
    await pool.query(
      `insert into jobs (id, author, kind, title, state, plan, total, run, beat_at, created_at, started_at)
        values ($1, 'amber', 'atlas', '', 'running', '{}', 3, $1, now(), now(), now())`,
      [run.id],
    );
    const { file } = await atlasKind(often())(run);
    expect(outputs).toEqual(Array.from({ length: 6 }, () => 'pdf-printer'));
    // Taken again after its end: they are not forgotten.
    expect(await atlasKind(often())(run)).toEqual({ file, warnings });
    const zip = await atlasKind(often())(runOf(definition, { ...PRINTER, ...ZIP }));
    expect(zip).toEqual({ file: expect.any(String), warnings });
    // Nothing to say: nothing said.
    render = () => null;
    expect(await atlasKind(often())(runOf(definition, PRINTER))).toEqual({ file: expect.any(String) });
  });
  test('for a printer: a conversion that fails is tried again, and the page is only named in the end', async () => {
    const definition = await stored(model());
    const asked = () => rendered.filter(({ title }) => title === 'Z05').length;
    // The renderer answers the same when Ghostscript was killed once.
    render = (title) => (title === 'Z05' && asked() === 1 ? new Response('{}', { status: 422 }) : null);
    expect(await atlasKind(often())(runOf(definition, PRINTER))).toEqual({ file: expect.any(String) });
    expect(asked()).toBe(2);
    rendered.length = 0;
    render = (title) => (title === 'Z05' ? new Response('{}', { status: 422 }) : null);
    expect(await failureOf(atlasKind(often())(runOf(definition, PRINTER)))).toEqual(['not-printable', 'Z05']);
    expect(asked()).toBe(3);
  });
  test('one file for each entity: no other page, one archive, one line in the audit', async () => {
    const definition = await stored(model());
    const run = runOf(definition, ZIP);
    const { file } = await atlasKind(deps())(run);
    // Neither a cover, nor a summary, nor an index.
    const codes = composed.map((one) => one.definition.parameters.entity?.code);
    expect(codes.toSorted()).toEqual(CODES.toSorted());
    expect(joined).toEqual([]);
    expect(steps.at(-1)).toBe('3 file');

    const zip = await keptBytes(file);
    const read = openZip(new Uint8Array(zip));
    const names = namesIn(zip) ?? [];
    expect(names.map((name) => name.slice(0, 4))).toEqual(['001-', '002-', '003-']);
    expect(await Promise.all(names.map(read))).toEqual(codes.map((code) => `[${code}]`));

    const { rows } = await pool.query('select id, owner, job_id, output, type, size from files');
    expect(rows).toEqual([
      {
        ...{ id: file, owner: 'amber', job_id: run.id, output: 'zip', type: 'application/zip' },
        size: zip.length,
      },
    ]);
    expect((await pool.query('select actor, action, target, detail from audit')).rows).toEqual([
      { actor: 'amber', action: 'export', target: definition, detail: { output: 'zip', revision: 1 } },
    ]);
    expect((await pool.query('select file_id, output from exports')).rows).toEqual([
      { file_id: file, output: 'zip' },
    ]);
    // Taken again after its end: the same file, and nothing more.
    expect(await atlasKind(deps())(run)).toEqual({ file });
    expect([composed.length, await count('exports')]).toEqual([3, 1]);
  });
  test('the names of the files: safe, in order, and those of one name told apart by their code', async () => {
    const names = { N1: '../../été', N2: 'CON', N3: 'Saint/Jean', N4: 'Saint/Jean', N5: 'a'.repeat(200) };
    zoned(names);
    const run = runOf(await stored(model()), { ...ZIP, codes: Object.keys(names), order: 'code' });
    const { file } = await atlasKind(deps())(run);
    expect(namesIn(await keptBytes(file))).toEqual([
      ...['001-..-..-été.pdf', '002-CON.pdf', '003-Saint-Jean (N3).pdf', '004-Saint-Jean (N4).pdf'],
      `005-${'a'.repeat(60)}.pdf`,
    ]);
  });
  test('two names that become the same one in a file are told apart too, and none is left empty', async () => {
    const long = '𝐀'.repeat(60);
    const names = {
      ...{ N1: 'Rue A/B', N2: 'Rue A:B', N3: '\u00c9t\u00e9', N4: 'e\u0301te\u0301', N5: 'Saint\u00adJean' },
      ...{ N6: 'SaintJean', N7: '\u200b\u2060', N8: ' \u3164', [`${'N'.repeat(39)}9`]: long, N99: long },
    };
    zoned(names);
    const run = runOf(await stored(model()), { ...ZIP, codes: Object.keys(names), order: 'code' });
    const { file } = await atlasKind(deps())(run);
    const found = (namesIn(await keptBytes(file)) ?? []).map((name) => name.slice(4, -4));
    expect(found.slice(0, 8)).toEqual([
      ...['Rue A-B (N1)', 'Rue A-B (N2)', '\u00c9t\u00e9 (N3)', '\u00e9t\u00e9 (N4)'],
      ...['SaintJean (N5)', 'SaintJean (N6)', 'N7', 'N8'],
    ]);
    // The name gives way, not the code.
    expect(
      found
        .slice(8)
        .map((name) => name.replace(/^𝐀+/u, ''))
        .toSorted(),
    ).toEqual([' (N99)', ` (${'N'.repeat(39)}9)`]);
  });
  test('one file for each entity: refused, stopped and cancelled as one PDF is', async () => {
    const definition = await stored(model());
    const failure = (more: object = {}) =>
      failureOf(atlasKind({ ...deps(), ...more })(runOf(definition, ZIP)));
    thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
    expect([await failure(), layers.calls]).toEqual([['protected', undefined], []]);
    thresholds = [];
    expect(await failure({ quotas: { of: async () => 0 } })).toEqual(['export-quota', undefined]);
    render = (title) => (title === 'Z05' ? new Response(null, { status: 500 }) : null);
    expect(await failure()).toEqual(['render', 'Z05']);
    // Published with one of the pages.
    render = (title) => {
      if (title === 'Z03') thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
      return null;
    };
    expect(await failure()).toEqual(['protected', undefined]);
    thresholds = [];
    const stop = new AbortController();
    render = (title) => {
      if (title === 'Z03') stop.abort(new Error('cancelled'));
      return null;
    };
    const run = { ...runOf(definition, ZIP), signal: stop.signal };
    expect(await failureOf(atlasKind(deps())(run))).toEqual(new Error('cancelled'));
    expect([await count('exports'), await count('audit')]).toEqual([0, 0]);
    expect((await pool.query("select id from files where output = 'zip'")).rows).toEqual([]);
  });
  test('a threshold published while the archive is written: no file', async () => {
    const definition = await stored(model());
    // Three pages, then the archive: begun once all is judged.
    let begun = 0;
    const newId = () => {
      if (++begun === 4) thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
      return randomUUID();
    };
    const failure = await failureOf(atlasKind({ ...deps(), newId })(runOf(definition, ZIP)));
    expect([failure, begun]).toEqual([['protected', undefined], 4]);
    expect([await count('exports'), await count('audit')]).toEqual([0, 0]);
  });
  test('an archive as heavy as what the renderer joins, and no more: stopped at the page too many', async () => {
    const definition = await stored(model());
    const heavy = Buffer.alloc(40 * 1024 * 1024, 'a');
    render = () => new Response(heavy, { headers: { 'content-length': `${heavy.length}` } });
    expect(await failureOf(atlasKind(deps())(runOf(definition, ZIP)))).toEqual(['too-large', undefined]);
    expect(composed).toHaveLength(2);
  }, 60_000);
  test('more pages than the renderer joins at once: in several times, in order', async () => {
    const codes = Array.from({ length: 40 }, (_, i) => `N${String(i).padStart(2, '0')}`);
    zoned(Object.fromEntries(codes.map((code) => [code, `Zone ${code}`])));
    const definition = await stored(model());
    await atlasKind(deps())(runOf(definition, { codes: codes.toReversed() }));
    // A cover, a summary, 40 entities, an index: 30 pages, then 13, then both files.
    expect(joined.map(({ headers }) => String(headers['x-lengths']).split(',').length)).toEqual([30, 13, 2]);
    const pages = ['service', 'service', ...codes, 'service'];
    expect(joined[2]?.body).toBe(pages.map((name) => `[${name}]`).join(''));
    expect(await count('files')).toBe(1);
  });
});
