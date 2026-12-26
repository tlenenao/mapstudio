import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ComposeRequest, Definition, Indicator, JobPlan } from '@mapstudio/core';
import { drawn, LOCATED, layerAnswer, ZONES } from '@mapstudio/data/testing';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createAssets } from '../assets/store.ts';
import { ApiFailure } from '../failure.ts';
import { JobFailed } from '../jobs/store.ts';
import type { JobRun } from '../jobs/worker.ts';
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
  let render: (title: string) => Response | null;
  let thresholds: { layer: string; threshold: number }[];
  let indicators: Indicator[];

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
    [composed, joined, steps, warned, problems, thresholds] = [[], [], [], [], [], []];
    indicators = [LOCATED];
    render = () => null;
    vi.stubGlobal('fetch', layers.fetch);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await pool.query('truncate definitions, files, file_pieces, exports, audit, quotas, assets cascade');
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
    quotas: { of: async () => 1 } as unknown as AtlasDeps['quotas'],
    log: { warn: (fields: object) => warned.push(fields) } as unknown as AtlasDeps['log'],
    fetch: (async (url: URL, init: RequestInit) => {
      if (url.pathname === '/join') return network(new URL('/join', address), init);
      // A body with files comes piece by piece.
      const sent = JSON.parse(await new Response(init.body, { duplex: 'half' } as ResponseInit).text());
      if (url.pathname === '/render') {
        const { title } = sent.document;
        const file = `[${title}]`;
        return (
          render(title) ?? new Response(file, { headers: { 'content-length': `${Buffer.byteLength(file)}` } })
        );
      }
      composed.push(sent);
      const { definition, metadata, theme } = sent as ComposeRequest;
      const { entity } = definition.parameters;
      return Response.json({
        ...{ definition, layout: { version: 1, paragraphs: [] }, problems, thumbnail: 'AAAA' },
        document: {
          ...{ version: 1, title: entity?.code ?? 'service', language: 'fr', bleed: 0, theme, metadata },
          ...{ files: [], pages: [{ format: 'a4-portrait', blocks: [] }] },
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
  test('refused before any page: a code that is not in the list, another revision, a map, the quota', async () => {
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
    ...{ id, type: 'image', asset, alt: 'Emblème', mode: 'locked', tone: 'original' },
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
  test('more pages than the renderer joins at once: in several times, in order', async () => {
    const zones = Array.from({ length: 40 }, (_, i) => {
      const code = `N${String(i).padStart(2, '0')}`;
      return { OBJECTID: i + 1, code, name: `Zone ${code}`, sector_code: 'S1', residents: 100 };
    });
    vi.stubGlobal('fetch', async (address: string, init: RequestInit) => {
      const url = String(address);
      if (!url.startsWith(ZONES.source.layerUrl)) return layers.fetch(url, init);
      const params = Object.fromEntries(new URLSearchParams(String(init?.body)));
      return Response.json(layerAnswer(drawn(zones), params, url.endsWith('/query')));
    });
    const definition = await stored(model());
    const codes = zones.map(({ code }) => code);
    await atlasKind(deps())(runOf(definition, { codes: codes.toReversed() }));
    // A cover, a summary, 40 entities, an index: 30 pages, then 13, then both files.
    expect(joined.map(({ headers }) => String(headers['x-lengths']).split(',').length)).toEqual([30, 13, 2]);
    const pages = ['service', 'service', ...codes, 'service'];
    expect(joined[2]?.body).toBe(pages.map((name) => `[${name}]`).join(''));
    expect(await count('files')).toBe(1);
  });
});
