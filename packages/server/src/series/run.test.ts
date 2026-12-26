import { randomBytes, randomUUID } from 'node:crypto';
import type { Block, ComposeRequest, Definition, Indicator, JobPlan } from '@mapstudio/core';
import { drawn, LOCATED, layerAnswer, repairsIn, ZONES } from '@mapstudio/data/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { createAssets } from '../assets/store.ts';
import type { User } from '../identity.ts';
import { JobFailed } from '../jobs/store.ts';
import type { JobRun } from '../jobs/worker.ts';
import { createQuotas } from '../quotas/store.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { chart, kpi, pageWith, ZONINGS } from '../testing/figures.ts';
import { config } from '../testing/service.ts';
import { type SeriesDeps, seriesKind } from './run.ts';
import { createSeries } from './store.ts';

const TOKEN = 'token-of-the-job';
const PNG = Buffer.from('a picture').toString('base64');
const NAMES = ['Amber', 'Basil', 'Cobalt', 'Dune', 'Émeraude', 'Fjord', 'Garance', 'Henné', 'Indigo', 'Jade'];
const codeOf = (i: number) => `Z${String(i + 1).padStart(2, '0')}`;
const CODES = Array.from({ length: 20 }, (_, i) => codeOf(i));
const nameOf = (code: string) => {
  const i = CODES.indexOf(code);
  return `${NAMES[i % 10]}${i < 10 ? '' : ' Sud'}`;
};
const zones = drawn(
  CODES.map((code, i) => ({ OBJECTID: i + 1, code, name: nameOf(code), sector_code: 'S1', residents: 1000 })),
);
const EMPTY = 'Z05';
const rows = repairsIn(CODES.filter((code) => code !== EMPTY).map((code, i) => [code, i + 1] as const));

describeWithDatabase('the series of an infographic', () => {
  const context = useDatabase();
  const { pool, database } = context.open();
  let composed: ComposeRequest[];
  let calls: string[];
  let steps: string[];
  let warned: object[];
  let thresholds: { layer: string; threshold: number }[];
  let indicators: Indicator[];
  let compose: (code: string, request: ComposeRequest) => object | Promise<object>;
  let layer: (params: Record<string, string>) => Response | null;

  beforeEach(() => {
    [composed, calls, steps, warned, thresholds, indicators] = [[], [], [], [], [], [LOCATED]];
    compose = () => ({});
    layer = () => null;
    vi.stubGlobal('fetch', async (address: string | URL, init?: RequestInit) => {
      const url = String(address);
      const params = Object.fromEntries(new URLSearchParams(String(init?.body)));
      calls.push(url);
      const isZones = url.startsWith(ZONES.source.layerUrl);
      const other = isZones ? null : layer(params);
      return other ?? Response.json(layerAnswer(isZones ? zones : rows, params, url.endsWith('/query')));
    });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await pool.query('truncate definitions, series, audit, assets, jobs cascade');
  });

  const deps = (): SeriesDeps => ({
    ...{ database, newId: randomUUID, now: () => new Date('2026-01-15T10:00:00Z'), waitMs: 1 },
    catalogue: {
      offered: async () => ({ subjects: [], indicators: [], skins: [], policies: [], thresholds }),
      read: async (_kind: unknown, id: string) => ({ content: indicators.find((one) => one.id === id) }),
    } as unknown as SeriesDeps['catalogue'],
    config: {
      ...config,
      trustedUrls: ['https://portal.example/server'],
      deployment: { ...config.deployment, zonings: ZONINGS },
    },
    quotas: { of: async () => 1000 } as unknown as SeriesDeps['quotas'],
    log: { warn: (fields: object) => warned.push(fields) } as unknown as SeriesDeps['log'],
    fetch: (async (_url: URL, init: RequestInit) => {
      const request: ComposeRequest = JSON.parse(
        await new Response(init.body, { duplex: 'half' } as ResponseInit).text(),
      );
      composed.push(request);
      const { definition, metadata, theme, results } = request;
      // As the page does: a chart without a point, a figure without a value.
      const problems = results
        .filter(({ result }) => !result.total && result.points.length === 0)
        .map(({ block }) => ({ block, kind: 'no-data', detail: '' }));
      const more = await compose(definition.parameters.entity?.code ?? '', request);
      if (more instanceof Response) return more;
      return Response.json({
        ...{ definition, layout: { version: 1, paragraphs: [] }, problems, thumbnail: PNG },
        document: {
          ...{ version: 1, title: 'Titre', language: 'fr', bleed: 0, theme, metadata, files: [] },
          pages: [{ title: 'Page 1', format: 'a4-portrait', blocks: [] }],
        },
        ...more,
      });
    }) as unknown as typeof fetch,
  });
  const model = (...more: Block[]): Definition => {
    const definition = pageWith(kpi('total'), chart('zones'), ...more);
    return { ...definition, title: { mode: 'locked', text: 'Vélos' } };
  };
  async function stored(definition: Definition, owner = 'amber'): Promise<string> {
    const id = randomUUID();
    const at = new Date();
    await database
      .insertInto('definitions')
      .values({
        ...{ id, owner, revision: 1, title: 'Vélos', format: 'a4-portrait', layout: null },
        ...{ definition: JSON.stringify(definition), created_at: at, updated_at: at, deleted_at: null },
      })
      .execute();
    return id;
  }
  const runOf = (definition: string, codes = CODES, changes: Partial<JobRun> = {}): JobRun => ({
    ...{ id: randomUUID(), author: 'amber', done: 0, signal: new AbortController().signal },
    plan: { kind: 'series', definition, revision: 1, level: 'zone', codes } satisfies JobPlan,
    lease: { freshToken: async () => ({ token: TOKEN }), refresh: async () => ({ token: TOKEN }) },
    step: async (done, step) => void steps.push(`${done} ${step}`),
    ...changes,
  });
  /** As the worker does: the job of this run is the one of its author. */
  const play = (own: SeriesDeps) => async (run: JobRun) => {
    const { id, author, plan } = run;
    await pool.query(
      `update jobs set state = 'done', run = null, beat_at = null, ended_at = now()
        where author = $1 and id <> $2 and state = 'running'`,
      [author, id],
    );
    await pool.query(
      `insert into jobs (id, author, kind, title, state, plan, total, run, beat_at, created_at, started_at)
        values ($1, $2, 'series', 'Vélos', 'running', $3, 1, $1, now(), now(), now()) on conflict do nothing`,
      [id, author, JSON.stringify(plan)],
    );
    return seriesKind(own)(run);
  };
  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'no error',
      (error) => (error instanceof JobFailed ? error.failure : error.message),
    );
  const quotas = createQuotas(database);
  const catalogue: SeriesDeps['catalogue'] = {
    offered: (...asked) => deps().catalogue.offered(...asked),
    read: (...asked) => deps().catalogue.read(...asked),
  };
  const { log } = deps();
  const series = createSeries({
    database,
    config,
    quotas,
    catalogue,
    log,
    now: () => new Date('2026-01-15T12:00:00Z'),
  });
  const board = async (id: string, owner = 'amber') => (await series.read(owner, id)).items;
  const statesOf = async (id: string) => (await board(id)).map(({ state }) => state);
  const born = async () =>
    (await pool.query("select * from definitions where title <> 'Vélos' order by title")).rows;

  test('one infographic of its author for each entity, written as its page is composed', async () => {
    const definition = await stored(model());
    const run = runOf(definition);
    expect(await play(deps())(run)).toEqual({});
    const items = await board(run.id);
    // The one without data says why, and stops none of the others.
    expect(items.map(({ name }) => name)).toEqual(CODES.map(nameOf));
    expect(items.filter(({ state }) => state === 'ready')).toHaveLength(19);
    expect(items[4]).toMatchObject({
      ...{ n: 5, state: 'failed', failure: 'no-data', definition: null, hasThumbnail: false },
    });
    expect(items[0]).toMatchObject({ failure: null, problems: [], hasThumbnail: true });
    const made = await born();
    expect(made).toHaveLength(19);
    const first = made.find(({ id }) => id === items[0]?.definition);
    expect(first).toMatchObject({ owner: 'amber', revision: 1, title: 'Vélos — Amber' });
    expect(first.definition.parameters.entity).toEqual({ level: 'zone', code: 'Z01' });
    // The figures are those of each entity.
    const totals = composed.map(({ definition: { parameters }, results }) => [
      parameters.entity?.code,
      results[0]?.result.total,
    ]);
    expect(Object.fromEntries(totals)).toMatchObject({ Z01: 1, Z04: 4, Z06: 5, Z20: 19 });
    // One line for each infographic, and no name in it.
    const { rows: lines } = await pool.query('select actor, action, target, detail from audit');
    expect(lines).toHaveLength(19);
    expect(lines).toContainEqual({
      actor: 'amber',
      action: 'series',
      target: first.id,
      detail: { pages: 1 },
    });
    expect(steps.at(-1)).toBe('20 page');
    // The original is as it was, and no file is made.
    expect((await pool.query('select count(*)::int as n from files')).rows).toEqual([{ n: 0 }]);
    expect(JSON.stringify(warned)).not.toMatch(/Amber|token-of/);
  });
  test('the renderer composes one page at a time, while the data of the next one are read', async () => {
    let [now, most] = [0, 0];
    const seen: number[] = [];
    compose = async () => {
      most = Math.max(most, ++now);
      const before = calls.length;
      // Not longer than what is waited for, whatever else the machine does.
      for (let i = 0; i < 50 && calls.length === before; i++)
        await new Promise((done) => setTimeout(done, 20));
      seen.push(calls.length - before);
      now--;
      return {};
    };
    await play(deps())(runOf(await stored(model()), CODES.slice(0, 4)));
    expect(most).toBe(1);
    expect(Math.max(...seen)).toBeGreaterThan(0);
  });
  test('every page of the original is read', async () => {
    const definition = model();
    definition.pages.push({ id: 'page-2', grid: null, blocks: [chart('second')] });
    const run = runOf(await stored(definition), ['Z01']);
    await play(deps())(run);
    expect(composed[0]?.results.map(({ block }) => block)).toEqual(['total', 'zones', 'second']);
    expect((await born())[0].definition.pages).toHaveLength(2);
    expect((await pool.query('select detail from audit')).rows).toEqual([{ detail: { pages: 2 } }]);
  });
  test('a page to look at again names its problem, and keeps its infographic', async () => {
    const text = (id: string, words: string): Block => ({
      ...{ id, type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
      placement: { mode: 'grid', slot: 'main', order: 1, span: null },
      text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
    });
    const definition = model(text('said', 'À Cobalt, 9 vélos'), text('free', 'Les vélos'));
    definition.parameters.entity = { level: 'zone', code: 'Z03' };
    compose = (code) =>
      code === 'Z02'
        ? { problems: [{ block: 'total', kind: 'overflow', detail: '' }] }
        : { problems: [{ block: 'zones', kind: 'missing-alt', detail: '' }] };
    const run = runOf(await stored(definition), ['Z01', 'Z02', 'Z03']);
    await play(deps())(run);
    const other = { block: 'said', kind: 'other-entity', detail: '' };
    expect(await board(run.id)).toMatchObject([
      { state: 'review', problems: [other] },
      { state: 'review', problems: [{ block: 'total', kind: 'overflow', detail: '' }, other] },
      // The text is right for this one. Its author knows of the missing description.
      { state: 'ready', problems: [] },
    ]);
    expect((await board(run.id)).every(({ definition }) => definition !== null)).toBe(true);
  });
  test('taken again after a crash: twenty infographics, not twenty-one', async () => {
    const definition = await stored(model());
    const run = runOf(definition);
    const stop = new AbortController();
    compose = () => {
      if (composed.length === 9) stop.abort(new Error('dead'));
      return {};
    };
    expect(await failureOf(play(deps())({ ...run, signal: stop.signal }))).toBe('dead');
    const before = await born();
    expect(before.length).toBeGreaterThan(5);
    expect(before.length).toBeLessThan(10);
    compose = () => ({});
    // The original changes meanwhile: the series does not.
    await pool.query('update definitions set revision = 2 where id = $1', [definition]);
    expect(await play(deps())({ ...run, done: 3 })).toEqual({});
    expect(await born()).toHaveLength(19);
    expect((await born()).map(({ id }) => id)).toEqual(expect.arrayContaining(before.map(({ id }) => id)));
    expect(await statesOf(run.id)).not.toContain('waiting');
  });
  test('two runs of one job at the same moment: each page once', async () => {
    const run = runOf(await stored(model()), CODES.slice(0, 4));
    await play(deps())(run);
    await pool.query("delete from definitions where title <> 'Vélos'");
    await pool.query("update series_items set state = 'waiting'");
    await Promise.allSettled([play(deps())(run), play(deps())(run)]);
    expect(await born()).toHaveLength(4);
  });
  test('cancelled at the seventh: what is made stays, and the others are not born', async () => {
    const run = runOf(await stored(model()), CODES.slice(5));
    const stop = new AbortController();
    const step: JobRun['step'] = async (done) => {
      if (done === 7) stop.abort(new Error('cancelled'));
      stop.signal.throwIfAborted();
    };
    expect(await failureOf(play(deps())({ ...run, signal: stop.signal, step }))).toBe('cancelled');
    const states = await statesOf(run.id);
    expect(states.filter((state) => state === 'ready')).toHaveLength(7);
    expect(states.filter((state) => state === 'waiting')).toHaveLength(8);
    expect(await born()).toHaveLength(7);
  });
  test('a page that fails three times leaves its place to the others, then is made again alone', async () => {
    const definition = await stored(model());
    const run = runOf(definition, ['Z01', 'Z02', 'Z03']);
    compose = (code) => (code === 'Z02' ? new Response(null, { status: 500 }) : {});
    await play(deps())(run);
    expect(composed).toHaveLength(5);
    expect(await board(run.id)).toMatchObject([
      { state: 'ready' },
      { state: 'failed', failure: 'render', definition: null },
      { state: 'ready' },
    ]);
    expect(warned).toEqual([{ job: run.id, page: 2, reason: 'render' }]);

    compose = () => ({});
    // The original is gone: the series kept it.
    await pool.query('delete from definitions where id = $1', [definition]);
    const { plan, title } = await series.retry('amber', run.id, 2);
    expect([plan, title]).toEqual([
      {
        ...{ kind: 'series', definition, revision: 1, level: 'zone', codes: ['Z02'] },
        retry: { series: run.id },
      },
      'Vélos',
    ]);
    const again = { ...run, id: randomUUID(), plan };
    expect(await play(deps())(again)).toEqual({});
    expect(await statesOf(run.id)).toEqual(['ready', 'ready', 'ready']);
    // The same job, taken again after its end.
    await play(deps())(again);
    expect(await born()).toHaveLength(3);
    // Never over what is there: its author may have changed it.
    await expect(series.retry('amber', run.id, 2)).rejects.toMatchObject({ code: 'in-use' });
    // That of someone else does not exist.
    await expect(series.retry('basil', run.id, 2)).rejects.toMatchObject({ code: 'not-found' });
    expect(await failureOf(play(deps())({ ...again, id: randomUUID(), author: 'basil' }))).toBe('changed');
  });
  test('data with a threshold: nothing is read, nor made, for the series can give back what a page hides', async () => {
    const definition = await stored(model());
    thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
    expect(await failureOf(play(deps())(runOf(definition)))).toBe('protected');
    thresholds = [];
    indicators = [{ ...LOCATED, disclosureThreshold: 5 }];
    expect(await failureOf(play(deps())(runOf(definition)))).toBe('protected');
    // Also on another page than the first.
    const second = pageWith();
    second.pages.push({ id: 'page-2', grid: null, blocks: [chart('zones')] });
    expect(await failureOf(play(deps())(runOf(await stored(second))))).toBe('protected');
    expect([calls, composed, (await pool.query('select id from series')).rows]).toEqual([[], [], []]);
  });
  test('a statistic that its author wrote is refused before any layer is asked', async () => {
    const definition = await stored(model({ ...kpi('written'), data: ownData('written') } as Block));
    expect(await failureOf(play(deps())(runOf(definition)))).toBe('protected');
    expect([calls, composed, (await pool.query('select id from series')).rows]).toEqual([[], [], []]);
  });
  test('a block that left the grid keeps its place and its size on each page', async () => {
    const placement = {
      ...{ mode: 'free', slot: 'side', density: 'dense', rotation: 0, z: 1 },
      rect: { x: 15, y: 15, width: 80, height: 60 },
    } as const;
    const definition = model({ ...kpi('left'), group: 'g1', placement } as Block);
    await play(deps())(runOf(await stored(definition), ['Z01', 'Z02']));
    for (const { definition } of await born()) {
      expect(definition.schemaVersion).toBe(5);
      expect(definition.pages[0].blocks).toContainEqual(
        expect.objectContaining({ id: 'left', group: 'g1', placement }),
      );
    }
    expect(await born()).toHaveLength(2);
  });
  test('an original of version 4 gives pages of version 5', async () => {
    const older = JSON.parse(JSON.stringify(model()), (key, value) =>
      ['group', 'grid', 'filter', 'axis', 'labels'].includes(key) ? undefined : value,
    );
    const definition = await stored({ ...older, schemaVersion: 4 });
    await play(deps())(runOf(definition, ['Z01']));
    expect((await born())[0].definition).toMatchObject({ schemaVersion: 5, pages: [{ grid: null }] });
  });
  test('a threshold published meanwhile stops the series, and takes its pictures away', async () => {
    const run = runOf(await stored(model()), CODES.slice(5));
    compose = () => {
      if (composed.length === 4) thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
      return {};
    };
    expect(await failureOf(play(deps())(run))).toBe('protected');
    const items = await board(run.id);
    expect(items.filter(({ state }) => state === 'ready').length).toBeLessThan(4);
    expect(items.some(({ hasThumbnail }) => hasThumbnail)).toBe(false);
  });
  test('the end of the session stops the series: what waits may be made again', async () => {
    const run = runOf(await stored(model()), CODES.slice(5, 10));
    let isOver = false;
    compose = () => {
      isOver = composed.length > 1;
      return {};
    };
    const token = async () => {
      if (isOver) throw new JobFailed('session');
      return { token: TOKEN };
    };
    const lease = { freshToken: token, refresh: token };
    expect(await failureOf(play(deps())({ ...run, lease }))).toBe('session');
    expect(await statesOf(run.id)).toContain('waiting');
    expect(await statesOf(run.id)).not.toContain('failed');
  });
  test('refused before any page: another revision, the infographic of someone else, an unknown code', async () => {
    const definition = await stored(model());
    const run = runOf(definition);
    const plan = { ...run.plan, revision: 2 } as JobPlan;
    expect(await failureOf(play(deps())({ ...run, plan }))).toBe('changed');
    expect(await failureOf(play(deps())({ ...run, author: 'basil' }))).toBe('changed');
    expect(await failureOf(play(deps())(runOf(definition, ['Z01', "x' or 1=1"])))).toBe('source');
    expect((await pool.query('select id from series')).rows).toEqual([]);
  });
  test('the images of the original are in each infographic, and stay with it', async () => {
    const own = deps();
    const add = (owner: string) =>
      createAssets(own).add({ username: owner, groups: [] } as unknown as User, {
        ...{ type: 'image/png', width: 1, height: 1, bytes: randomBytes(100) },
      });
    const [mine, theirs] = [await add('amber'), await add('basil')];
    const image = (id: string, asset: string): Block => ({
      ...{ id, type: 'image', asset, alt: 'Emblème', group: null, mode: 'locked', tone: 'original' },
      crop: { x: 0, y: 0, width: 1, height: 1 },
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
    });
    const definition = await stored(model(image('mine', mine.id), image('theirs', theirs.id)));
    // Put there by its owner, who may change this infographic.
    await pool.query('insert into definition_assets values ($1, $2)', [definition, theirs.id]);
    await pool.query('insert into definition_assets values ($1, $2)', [definition, mine.id]);
    // The original may leave meanwhile: the series kept its images.
    compose = async () => {
      await pool.query('update definitions set deleted_at = now() where id = $1', [definition]);
      return {};
    };
    const run = runOf(definition, ['Z01', 'Z02']);
    await play(own)(run);
    expect(await statesOf(run.id)).toEqual(['ready', 'ready']);
    const { rows: assets } = await pool.query('select id, owner from assets');
    const amber = assets.filter(({ owner }) => owner === 'amber').map(({ id }) => id);
    expect(amber).toHaveLength(2);
    for (const { id, definition: page } of await born()) {
      const named = page.pages[0].blocks.flatMap((block: Block) =>
        block.type === 'image' ? [block.asset] : [],
      );
      expect(named.toSorted()).toEqual(amber.toSorted());
      const { rows: given } = await pool.query(
        'select asset_id from definition_assets where definition_id = $1',
        [id],
      );
      expect(given.map(({ asset_id }) => asset_id).toSorted()).toEqual(amber.toSorted());
    }
  });
  test('no room for the images of the original: said as such', async () => {
    const own = { ...deps(), quotas: { of: async () => 0 } as unknown as SeriesDeps['quotas'] };
    const { id: asset } = await createAssets(deps()).add(
      { username: 'basil', groups: [] } as unknown as User,
      {
        ...{ type: 'image/png', width: 1, height: 1, bytes: randomBytes(100) },
      },
    );
    const definition = await stored(
      model({
        ...{
          id: 'theirs',
          type: 'image',
          asset,
          alt: 'Emblème',
          group: null,
          mode: 'locked',
          tone: 'original',
        },
        crop: { x: 0, y: 0, width: 1, height: 1 },
        placement: { mode: 'grid', slot: 'main', order: 0, span: null },
      }),
    );
    await pool.query('insert into definition_assets values ($1, $2)', [definition, asset]);
    expect(await failureOf(play(own)(runOf(definition, ['Z01'])))).toBe('image-quota');
    expect((await pool.query('select id from series')).rows).toEqual([]);
  });
  test('a page that another run has written meanwhile is done, and not made twice', async () => {
    const run = runOf(await stored(model()), ['Z01', 'Z02']);
    compose = async (code) => {
      if (code === 'Z01')
        await pool.query("update series_items set state = 'failed', failure = 'render' where code = 'Z01'");
      return {};
    };
    expect(await play(deps())(run)).toEqual({});
    expect(await statesOf(run.id)).toEqual(['failed', 'ready']);
    expect(await born()).toHaveLength(1);
  });
  test('cancelled, or given away, while a page is composed: this page is not born', async () => {
    const [cancel, give] = [
      `update jobs set state = 'cancelled', run = null, beat_at = null, ended_at = now() where state = 'running'`,
      `update series set owner = 'basil'`,
    ];
    for (const change of [cancel, give]) {
      composed = [];
      const run = runOf(await stored(model()), CODES.slice(5, 11));
      let before = 0;
      compose = async () => {
        if (composed.length === 3) {
          // The two before are written meanwhile.
          await vi.waitFor(async () => expect(await born()).toHaveLength(2));
          before = 2;
          await pool.query(change);
        }
        return {};
      };
      expect(await failureOf(play(deps())(run)), change).not.toBe('no error');
      expect((await born()).length, change).toBe(before);
      const states = (await pool.query('select state from series_items where series_id = $1', [run.id])).rows;
      expect(
        states.filter(({ state }) => state !== 'waiting'),
        change,
      ).toHaveLength(before);
      // It does not try again and again.
      expect(composed.length).toBeLessThan(5);
      await pool.query("delete from definitions where title <> 'Vélos'");
    }
  });
  test('cancelled before its first page: there is no board', async () => {
    const run = runOf(await stored(model()), ['Z01']);
    const step: JobRun['step'] = async () =>
      void (await pool.query(
        "update jobs set state = 'cancelled', run = null, beat_at = null, ended_at = now() where id = $1",
        [run.id],
      ));
    expect(await failureOf(play(deps())({ ...run, step }))).not.toBe('no error');
    expect((await pool.query('select id from series')).rows).toEqual([]);
  });
  test('an image that is lost on the way is told', async () => {
    const own = deps();
    const user = { username: 'amber', groups: [] } as unknown as User;
    const { id: asset } = await createAssets(own).add(user, {
      ...{ type: 'image/png', width: 1, height: 1, bytes: randomBytes(100) },
    });
    const image: Block = {
      ...{
        id: 'emblem',
        type: 'image',
        asset,
        alt: 'Emblème',
        group: null,
        mode: 'locked',
        tone: 'original',
      },
      crop: { x: 0, y: 0, width: 1, height: 1 },
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
    };
    const run = runOf(await stored(model(image)), ['Z01']);
    compose = async () => {
      await pool.query('delete from assets');
      return {};
    };
    await play(own)(run);
    expect(await board(run.id)).toMatchObject([
      { state: 'review', problems: [{ block: 'emblem', kind: 'lost-image', detail: '' }] },
    ]);
  });
  test('all the pages that a job left are made by the next one, and only them', async () => {
    const run = runOf(await stored(model()), ['Z01', 'Z02', 'Z03']);
    compose = async (code) => {
      if (code === 'Z01') return {};
      await vi.waitFor(async () => expect(await born()).toHaveLength(1));
      await pool.query(
        `update jobs set state = 'cancelled', run = null, beat_at = null, ended_at = now() where state = 'running'`,
      );
      return {};
    };
    expect(await failureOf(play(deps())(run))).not.toBe('no error');
    const [first] = await board(run.id);
    expect(await statesOf(run.id)).toEqual(['ready', 'stopped', 'stopped']);
    compose = () => ({});
    const { plan } = await series.retry('amber', run.id, null);
    expect(await play(deps())({ ...run, id: randomUUID(), plan })).toEqual({});
    expect(await statesOf(run.id)).toEqual(['ready', 'ready', 'ready']);
    expect((await board(run.id))[0]).toEqual(first);
    expect(await born()).toHaveLength(3);
  });
  test('a page made again while the first one comes back from the bin: the first one stays', async () => {
    const run = runOf(await stored(model()), ['Z01', 'Z02']);
    await play(deps())(run);
    const [first] = await board(run.id);
    await pool.query('update definitions set deleted_at = now() where id = $1', [first?.definition]);
    const { plan } = await series.retry('amber', run.id, 1);
    await pool.query('update definitions set deleted_at = null where id = $1', [first?.definition]);
    expect(await play(deps())({ ...run, id: randomUUID(), plan })).toEqual({});
    expect(await born()).toHaveLength(2);
    expect((await board(run.id))[0]).toEqual(first);
  });
  test('a name that the database refuses does not stop the series', async () => {
    const row = zones[1] as Record<string, unknown>;
    const before = row.name;
    row.name = 'Bas\u0000il';
    try {
      const run = runOf(await stored(model()), ['Z01', 'Z02', 'Z03']);
      expect(await failureOf(play(deps())(run))).toBe('no error');
      const items = await board(run.id);
      expect(items.map(({ name }) => name)).toEqual(['Amber', 'Basil', 'Cobalt']);
      expect(items.filter(({ state }) => state === 'ready').length).toBeGreaterThanOrEqual(2);
      expect(items.map(({ state }) => state)).not.toContain('waiting');
    } finally {
      row.name = before;
    }
  });
  test('a threshold published after the end closes the pictures', async () => {
    const run = runOf(await stored(model()), ['Z01', 'Z02']);
    await play(deps())(run);
    expect(`${await series.thumbnail('amber', run.id, 1)}`).toBe('a picture');
    // Nothing can be said of them without their indicator: closed, but kept.
    indicators = [];
    await expect(series.thumbnail('amber', run.id, 1)).rejects.toMatchObject({ code: 'not-found' });
    expect((await board(run.id)).some(({ hasThumbnail }) => hasThumbnail)).toBe(false);
    indicators = [LOCATED];
    expect((await board(run.id)).every(({ hasThumbnail }) => hasThumbnail)).toBe(true);

    thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 5 }];
    await expect(series.thumbnail('amber', run.id, 1)).rejects.toMatchObject({ code: 'not-found' });
    expect(await board(run.id)).toMatchObject([
      { state: 'ready', hasThumbnail: false },
      { state: 'ready', hasThumbnail: false },
    ]);
    // For good.
    thresholds = [];
    expect((await board(run.id)).some(({ hasThumbnail }) => hasThumbnail)).toBe(false);
  });
  test('three in one day: the fourth is refused', async () => {
    for (let i = 0; i < 3; i++) {
      await series.requireRoom('amber');
      await play(deps())(runOf(await stored(model()), ['Z01']));
    }
    await expect(series.requireRoom('amber')).rejects.toMatchObject({ code: 'series-quota' });
    await series.requireRoom('basil');
    const tomorrow = createSeries({
      database,
      config,
      quotas,
      catalogue,
      log,
      now: () => new Date('2026-01-16T10:00:00Z'),
    });
    await tomorrow.requireRoom('amber');
  });
});
