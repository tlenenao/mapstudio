import { randomUUID } from 'node:crypto';
import { type ComposeRequest, composeRequestSchema, type Indicator, SKINS } from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiFailure } from '../failure.ts';
import { ADDED, chart, kpi, layersOf, pageWith, ROWS, sixBlocks, ZONINGS } from '../testing/figures.ts';
import { seriesOf } from '../testing/jobs.ts';
import { config } from '../testing/service.ts';
import { askRenderer, type MakeDeps, makePage } from './make.ts';
import { JobFailed } from './store.ts';
import type { JobRun } from './worker.ts';

const TOKEN = 'token-of-the-job';
let layers: ReturnType<typeof layersOf>;
let asked: { url: string; body: string; init: RequestInit }[];
let steps: string[];
let warned: object[];
beforeEach(() => {
  layers = layersOf();
  [asked, steps, warned] = [[], [], []];
  vi.stubGlobal('fetch', layers.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// What the renderer adds to the metadata: the names of the sources, and the oldest date of the data.
const DATA = { sources: ['Suivi des réparations'], dataDate: '2026-01-14T00:00:00.000Z' };
/** The smallest answer that its schema takes. */
const answerTo = ({ definition, metadata, theme }: ComposeRequest) => ({
  ...{ definition, layout: { version: 1, paragraphs: [] }, problems: [], thumbnail: 'AAAA' },
  document: {
    ...{ version: 1, title: 'Titre', language: 'fr', bleed: 0, theme, files: [] },
    metadata: { ...metadata, ...DATA },
    pages: [{ format: 'a4-portrait', blocks: [] }],
  },
});
const run = (changes: Partial<JobRun> = {}): JobRun => ({
  ...{ id: randomUUID(), author: 'amber', plan: seriesOf(randomUUID()), done: 3 },
  signal: new AbortController().signal,
  lease: { freshToken: async () => ({ token: TOKEN }), refresh: async () => ({ token: TOKEN }) },
  step: async (done, step) => {
    steps.push(`${done} ${step}`);
  },
  ...changes,
});
const deps = (
  render: (body: string) => Response | Promise<Response> = (body) =>
    Response.json(answerTo(JSON.parse(body))),
  indicators: Indicator[] = [LOCATED, ADDED],
): MakeDeps => ({
  catalogue: {
    offered: async () => ({ subjects: [], indicators: [], skins: [], policies: [], thresholds: [] }),
    read: async (_kind: unknown, id: string) => {
      const content = indicators.find((one) => one.id === id);
      if (!content) throw new ApiFailure('not-found');
      return { content };
    },
  } as unknown as MakeDeps['catalogue'],
  config: {
    ...config,
    trustedUrls: ['https://portal.example/server'],
    deployment: { ...config.deployment, zonings: ZONINGS },
  },
  fetch: (async (url, init) => {
    asked.push({ url: String(url), body: String(init?.body), init: init ?? {} });
    return render(String(init?.body));
  }) as typeof fetch,
  now: () => new Date('2026-01-15T10:00:00Z'),
  log: { warn: (fields: object) => warned.push(fields) } as unknown as MakeDeps['log'],
  waitMs: 1,
});
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error) => (error instanceof JobFailed ? error.failure : error.message),
  );

test('a page with its figures, its document and its thumbnail', async () => {
  const made = await makePage({ definition: sixBlocks(), layout: null, run: run() }, deps());
  expect(Object.keys(made.results)).toEqual(['total', 'again', 'zones', 'table', 'months', 'parts']);
  expect(made).toMatchObject({ thumbnail: 'AAAA', results: { total: { total: 80 } } });
  const written = { author: 'amber', date: '2026-01-15T10:00:00.000Z', revision: 1 };
  expect(made.document.metadata).toEqual({ ...written, ...DATA });
  // The service does not tell them: they are found again with the figures.
  expect(JSON.parse(asked[0]?.body ?? '').metadata).toEqual(written);
  expect(steps).toEqual(['3 data', '3 page']);
  expect(asked).toMatchObject([{ url: 'http://render.example/compose', init: { redirect: 'error' } }]);
});
test('the skin of the organisation dresses the page, and one that is gone leaves the usual one', async () => {
  const [base] = SKINS;
  if (!base) throw new Error('no skin');
  const skin = { ...base, id: 'skin-workshop', version: 2 };
  const { catalogue, ...others } = deps();
  const read = async (kind: string, id: string, version: number) => {
    if (kind !== 'skin') return catalogue.read('indicator', id, version, others.log);
    if (id !== skin.id || version !== skin.version) throw new ApiFailure('not-found');
    return { content: skin };
  };
  const themes = ['skin-workshop@2', 'skin-workshop@1'];
  for (const theme of themes) {
    const definition = sixBlocks();
    definition.parameters.theme = theme;
    await makePage(
      { definition, layout: null, run: run() },
      { ...others, catalogue: { ...catalogue, read } as unknown as MakeDeps['catalogue'] },
    );
  }
  expect(asked.map(({ body }) => JSON.parse(body).theme.ref)).toEqual(['skin-workshop@2', 'editorial@1']);
});
test('the renderer gets neither the token, nor an address, nor a row', async () => {
  // Words that only a row holds.
  layers = layersOf(ROWS.map((row, i) => ({ ...row, comment: `row-secret-${i}` })));
  vi.stubGlobal('fetch', layers.fetch);
  await makePage({ definition: sixBlocks(), layout: null, run: run() }, deps());
  const [{ body, init } = { body: '', init: {} }] = asked;
  composeRequestSchema.parse(JSON.parse(body));
  expect(body).not.toContain(TOKEN);
  expect(JSON.stringify(init.headers)).not.toContain(TOKEN);
  for (const word of ['row-secret', 'OBJECTID', 'MapServer', 'https://', 'zone_code'])
    expect(body).not.toContain(word);
});
test('a block that fails names itself in the log, and nothing is composed', async () => {
  const job = run();
  const definition = pageWith(kpi('total'), kpi('gone', { indicator: 'gone@1' }));
  expect(await failureOf(makePage({ definition, layout: null, run: job }, deps()))).toBe('source');
  expect(warned).toEqual([{ job: job.id, block: 'gone', reason: 'unknown-indicator' }]);
  expect(asked).toEqual([]);
});
test('the end of the session is said as such, not as a layer that fails', async () => {
  const lease = {
    freshToken: () => Promise.reject(new JobFailed('session')),
    refresh: () => Promise.reject(new JobFailed('session')),
  };
  const definition = pageWith(chart('zones'));
  expect(await failureOf(makePage({ definition, layout: null, run: run({ lease }) }, deps()))).toBe(
    'session',
  );
});
test('waits for a place of the renderer, and gives up on any other answer', async () => {
  const definition = pageWith(kpi('total'));
  const busy = deps((body) =>
    asked.length < 3 ? new Response(null, { status: 503 }) : Response.json(answerTo(JSON.parse(body))),
  );
  await makePage({ definition, layout: null, run: run() }, busy);
  expect(asked).toHaveLength(3);
  for (const answer of [
    new Response(null, { status: 500 }),
    Response.json({ document: 'other' }),
    new Response('{'),
  ])
    expect(
      await failureOf(
        makePage(
          { definition, layout: null, run: run() },
          deps(() => answer),
        ),
      ),
    ).toBe('render');
  const unreachable = deps(() => Promise.reject(new TypeError('fetch failed')));
  expect(await failureOf(makePage({ definition, layout: null, run: run() }, unreachable))).toBe('render');
});
test('a cancellation stops the composition', async () => {
  const stop = new AbortController();
  const waiting = deps(async () => {
    setTimeout(() => stop.abort(new Error('cancelled')), 10);
    // As `fetch` does.
    return new Promise((_, reject) =>
      asked[0]?.init.signal?.addEventListener('abort', () => reject(new Error('x'))),
    );
  });
  const start = performance.now();
  const made = makePage(
    { definition: pageWith(kpi('a')), layout: null, run: run({ signal: stop.signal }) },
    waiting,
  );
  expect(await failureOf(made)).toBe('cancelled');
  expect(performance.now() - start).toBeLessThan(1000);
});
test('the time given to the renderer starts with its turn', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const turn = Promise.withResolvers<void>();
  const answer = askRenderer('/compose', () => ({ body: '{}' }), new AbortController().signal, {
    config: { renderUrl: 'http://renderer.example' },
    fetch: (async () => new Response('made')) as unknown as typeof fetch,
    inTurn: async (ask) => {
      await turn.promise;
      return ask();
    },
  });
  await new Promise((done) => setTimeout(done, 5));
  expect(timeout).not.toHaveBeenCalled();
  turn.resolve();
  expect(await (await answer).text()).toBe('made');
  expect(timeout).toHaveBeenCalledOnce();
  timeout.mockRestore();
});
