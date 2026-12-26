import { createServer } from 'node:http';
import {
  type Block,
  type ComputedDocument,
  type Definition,
  FORMATS,
  neutralOptions,
  neutralRequest,
  newDefinition,
} from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { answerQuery } from '../../../data/src/testing/layer.ts';
import { createApiClient } from '../../src/persistence/api.ts';
import type { FakeService } from '../../src/persistence/testing/service.ts';
import { test as served } from '../definitions.ts';
import { expect } from '../fixtures.ts';
import { recordFrames } from '../frames.ts';
import { signIn } from '../portal.ts';
import {
  blankFrames,
  calm,
  isTimed,
  listen,
  longestInteraction,
  measure,
  measureFrames,
  slowDown,
  untilShown,
} from './measure.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const idOf = (i: number) => `00000000-0000-4000-9000-0000000000${i + 10}`;

type Store = {
  getState: () => { change: (label: string, recipe: (draft: Definition) => void) => void };
};
type Held = { store: Store; composition: { document: ComputedDocument } };
type Fiber = { memoizedProps: Partial<Held> | null; child: Fiber | null; sibling: Fiber | null };

// The recordings only hold 2024. Another year: 90 repairs, in three zones.
const REPAIRS_2023 = Array.from({ length: 90 }, (_, i) => ({
  ...{ OBJECTID: i + 1, outcome: 'fixed', repaired_on: Date.UTC(2023, i % 12, 15) },
  ...{ zone_code: `Z0${(i % 3) + 1}`, zone_name: ['Amber', 'Cobalt', 'Slate'][i % 3] as string },
}));
// The page of production, on a clock that runs: a replaced one also replaces the images.
const test = served.extend<{ ready: undefined }>({
  fixedClock: false,
  ready: [
    async ({ context, page, portal: _ }, use) => {
      await context.route('https://portal.example/server/**/query', (route) => {
        const params = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
        if (!params.where?.includes("'2023-")) return route.fallback();
        const headers = { 'access-control-allow-origin': '*' };
        return route.fulfill({ headers, json: answerQuery(REPAIRS_2023, params, { maxRecordCount: 100 }) });
      });
      await listen(page);
      // ponytail: read in the tree of React, for the settings of the page that have no control yet and for the
      // document to export. Goes away with their controls and with the button of the export.
      await page.addInitScript(() => {
        const heldBy = (first: Fiber | null): Held | null => {
          for (let fiber = first; fiber; fiber = fiber.sibling) {
            const { store, composition } = fiber.memoizedProps ?? {};
            if (store && composition) return { store, composition };
            const held = heldBy(fiber.child);
            if (held) return held;
          }
          return null;
        };
        const editor = () => {
          const root = document.getElementById('root') as unknown as Record<string, unknown>;
          const key = Object.keys(root).find((name) => name.startsWith('__reactContainer$')) ?? '';
          const held = heldBy((root[key] as { stateNode: { current: Fiber } }).stateNode.current);
          if (!held) throw new Error('no editor in the page');
          return held;
        };
        Object.assign(window, { editor });
      });
      await use(undefined);
    },
    { auto: true },
  ],
});
test.setTimeout(isTimed ? 120_000 : 30_000);

const base = (id: string) => ({ id, mode: 'locked', alt: null, group: null }) as const;
const total = {
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'none' },
  compare: 'none',
} as const;
const at = (
  slot: 'banner' | 'hero' | 'main' | 'side' | 'footer',
  order: number,
  cols: number,
  rows: number,
) => ({ placement: { mode: 'grid', slot, order, span: { cols, rows } } }) as const;
const text = (id: string, words: string, place: ReturnType<typeof at>): Block => ({
  ...{ ...base(id), ...place, type: 'text', role: 'body' },
  text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
});
const many = (count: number, make: (i: number) => Block) => Array.from({ length: count }, (_, i) => make(i));
const kpi = (id: string, place: ReturnType<typeof at>): Block => ({
  ...{ ...base(id), ...place, type: 'kpi', kind: 'figure', target: null, label: `Atelier ${id}` },
  data: { from: 'catalogue', request: total },
});
// Nearly the whole grid of an A4 page: the side has no room for one more.
const BLOCKS: Block[] = [
  text('title', 'Bilan des ateliers', at('banner', 0, 12, 2)),
  text('sources', 'Source : suivi des ateliers', at('footer', 0, 12, 1)),
  ...many(4, (i) => kpi(`hero-${i}`, at('hero', i, 3, 3))),
  ...many(
    2,
    (i): Block => ({
      ...{ ...base(`chart-${i}`), ...at('main', i, 4, 4), type: 'chart', kind: 'bar', title: 'Réparations' },
      options: neutralOptions(),
      data: {
        from: 'catalogue',
        request: { ...total, groupBy: { kind: 'dimension', dimension: 'zone', limit: 10 } },
      },
    }),
  ),
  ...many(6, (i) => kpi(`side-${i}`, at('side', i, 2, 2))),
  ...many(16, (i) => kpi(`main-${i}`, at('main', i + 2, 2, 2))),
];
// With several `pages`, others of 12 blocks behind the first one, which the editor shows.
const seed = (service: FakeService, count: number, id = ID, title = 'Bilan', pages = 1) => {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: title };
  definition.parameters.period = { kind: 'year', year: 2024 };
  definition.pages = [{ id: 'page-1', grid: null, blocks: BLOCKS.slice(0, count) }];
  for (let i = 2; i <= pages; i++)
    definition.pages.push({
      id: `page-${i}`,
      grid: null,
      blocks: BLOCKS.slice(0, 12).map((block) => ({ ...block, id: `${block.id}-${i}` })),
    });
  service.seed(id, definition);
};
const saved = (service: FakeService, id: string) => {
  const block = service.find(ID).definition.pages[0]?.blocks.find((one) => one.id === id);
  if (block?.placement.mode !== 'grid') throw new Error(`${id} is not in the grid`);
  return block.placement;
};

// The page itself: the thumbnails under it, once there are several, hold blocks too.
const SHEET = 'section[aria-label="Page"]';
/** All these blocks, with the real values of their data. */
const shows = (count: number) =>
  `main ${SHEET}${BLOCKS.slice(0, count)
    .map(({ id, type }) => `:has([data-block="${id}"] ${type === 'text' ? '[data-line]' : '[role="img"]'})`)
    .join('')}`;
const wholePageIn = (year: number, not: number) =>
  `main:has([data-block] [aria-label*="année ${year}."], [data-block] [aria-label*="année ${year},"]):not(:has([aria-label*="année ${not}"]))`;
const block = (page: Page, id: string) => page.locator(`${SHEET} [data-block="${id}"]`);
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const drawings = (page: Page, name: RegExp) => page.locator('[data-block]').getByRole('img', { name });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const isSaved = (page: Page) => expect(page.getByText(/^Enregistré /).first()).toBeVisible();
/** Sends now what waits. */
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));

async function openLibrary(page: Page): Promise<void> {
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
}
async function openEditor(page: Page, count: number): Promise<void> {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await untilShown(page, shows(count));
  await expect(button(page, 'Chiffre clé')).toBeVisible();
  // Of several pages, each one has its number too.
  await expect(page.locator(`${SHEET} [data-block]:not([data-block^="folio-"])`)).toHaveCount(count);
  await isSaved(page);
  await calm(page);
}
/** No control changes the period or the format of a page yet: this is where theirs will write. */
const changePage = (page: Page, parameters: Partial<Definition['parameters']>) =>
  page.evaluate((parameters) => {
    const { store } = (window as unknown as { editor: () => Held }).editor();
    dispatchEvent(new Event('change-asked'));
    store.getState().change('régler la page', (draft) => void Object.assign(draft.parameters, parameters));
  }, parameters);
const pointOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} is not on the screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** The longest of these presses, each to its image. */
async function longestPress(page: Page, keys: readonly string[], changed: string): Promise<number> {
  let longest = 0;
  for (const key of keys) {
    longest = Math.max(longest, await untilShown(page, changed, () => page.keyboard.press(key)));
    await calm(page);
  }
  return longest;
}

test('1 opens the library, 50 infographics', async ({ page, service }) => {
  for (let i = 0; i < 50; i++) seed(service, 2, idOf(i), `Fiche ${i}`);
  await openLibrary(page);
  await measure(page, '1 Open the library, 50 infographics', 2000, async () => {
    await page.goto('/', { waitUntil: 'commit' });
    return untilShown(page, 'ul > li:nth-child(50)');
  });
  await expect(page.getByRole('listitem')).toHaveCount(50);
  for (const i of [0, 49])
    await expect(page.getByRole('link', { name: `Fiche ${i}`, exact: true })).toBeVisible();
});

test('2 creates an A4 infographic', async ({ page, service }) => {
  await openLibrary(page);
  await measure(page, '2 Create an A4 infographic', 2000, () =>
    untilShown(page, 'main:has(section[aria-label="Page"]):has([role="toolbar"][aria-label="Insérer"])', () =>
      button(page, 'Page vide').click(),
    ),
  );
  await expect(button(page, 'Chiffre clé')).toBeVisible();
  const [[id, created] = []] = service.definitions;
  expect(new URL(page.url()).pathname).toBe(`/e/${id}`);
  expect(created?.definition.parameters.format).toBe('a4-portrait');
});

test('3 opens an infographic of 12 blocks', async ({ page, service }) => {
  seed(service, 12);
  await openLibrary(page);
  await measure(page, '3 Open an infographic of 12 blocks', 2000, () =>
    untilShown(page, shows(12), () => page.getByRole('link', { name: 'Bilan' }).click()),
  );
  await expect(page.locator('[data-block]')).toHaveCount(12);
  await expect(drawings(page, /^Atelier .* : 240, année 2024\.$/)).toHaveCount(8);
});

for (const [name, steps, label, value] of [
  ['4 Add a key figure', ['Chiffre clé'], 'Réparations : 240, année 2024.', '240'],
  [
    '5 Add a chart',
    ['Graphique', 'Qui est devant ?'],
    'Graphique en barres. Réparations par zone, année 2024',
    'Indigo',
  ],
] as const)
  test(name, async ({ page, service, portal }) => {
    seed(service, 2);
    await openEditor(page, 2);
    await measure(page, name, 1500, () =>
      untilShown(page, `[data-block] [role="img"][aria-label^="${label}"]`, async () => {
        for (const step of steps) await button(page, step).click();
      }),
    );
    await expect(page.locator('[data-block]').getByText(value, { exact: true })).toBeVisible();
    // The figure came from the server, not from a cache.
    expect(portal.queries.length).toBeGreaterThan(0);
    await online(page);
    // With its sources, which come with the first figure.
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(4);
  });

test('6 changes the period of the whole page', async ({ page, service }) => {
  seed(service, 12);
  await openEditor(page, 12);
  await measure(page, '6 Change the period of the whole page', 1500, () =>
    untilShown(page, wholePageIn(2023, 2024), () =>
      changePage(page, { period: { kind: 'year', year: 2023 } }),
    ),
  );
  await expect(drawings(page, /^Atelier .* : 90, année 2023\.$/)).toHaveCount(8);
  await expect(drawings(page, /^Graphique en barres\. .*année 2023.* Total : 90\.$/)).toHaveCount(2);
});

test('7 goes back to the previous period, without a request', async ({ page, service }) => {
  seed(service, 12);
  await openEditor(page, 12);
  await untilShown(page, wholePageIn(2023, 2024), () =>
    changePage(page, { period: { kind: 'year', year: 2023 } }),
  );
  await calm(page);
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await measure(page, '7 Back to the previous period, cached', 300, () =>
    untilShown(page, wholePageIn(2024, 2023), () => page.keyboard.press('Control+z')),
  );
  await expect(drawings(page, /^Atelier .* : 240, année 2024\.$/)).toHaveCount(8);
  expect(asked).toEqual([]);
});

const transform = (page: Page, id: string) => block(page, id).evaluate(({ style }) => style.transform);
const HANDLE = '[data-frame="chart-0"] [data-handle]';
for (const { name, id, from, to, dx, isDone } of [
  {
    ...{ name: '8 Drag a block, page of 30 blocks', id: 'main-0' },
    ...{ from: '[data-frame="main-0"]', to: '[data-frame="main-5"]', dx: 10 },
    isDone: ({ order }: ReturnType<typeof saved>) => order > 5,
  },
  {
    ...{ name: '9 Resize a block, page of 30 blocks', id: 'chart-0', from: HANDLE, to: HANDLE, dx: -70 },
    isDone: ({ span }: ReturnType<typeof saved>) => span !== null && span.cols < 4,
  },
])
  test(name, async ({ page, service }) => {
    const blank = await blankFrames(page);
    seed(service, 30);
    // The last request of the opening, once the page is idle: it is not one of the gesture.
    const opened = page.waitForRequest('**/api/definitions/*/model');
    await openEditor(page, 30);
    await opened;
    await frame(page, id).click();
    const [start, end] = [await pointOf(page, from), await pointOf(page, to)];
    const before = await transform(page, id);
    const asked: string[] = [];
    page.on('request', (request) => asked.push(request.url()));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await calm(page);
    await measureFrames(page, name, blank, () =>
      page.mouse.move(end.x + dx, end.y, { steps: isTimed ? 90 : 10 }),
    );
    // The block follows the pointer before it is dropped.
    await expect.poll(() => transform(page, id)).not.toBe(before);
    await page.mouse.up();
    expect(asked, 'requests during the gesture').toEqual([]);
    await expect(page.locator('[data-marker]:visible')).toHaveCount(0);
    await online(page);
    await expect.poll(() => isDone(saved(service, id))).toBe(true);
  });

test('10 moves and resizes a block with the keyboard', async ({ page, service }) => {
  seed(service, 30);
  await openEditor(page, 30);
  await frame(page, 'chart-0').click();
  await calm(page);
  const keys = ['ArrowRight', 'ArrowLeft', 'Control+ArrowLeft', 'Control+ArrowRight', 'Control+ArrowUp'];
  await measure(page, '10 Same gestures with the keyboard, longest press', 100, () =>
    longestPress(page, [...keys, 'ArrowRight'], '[data-block="chart-0"]'),
  );
  await expect(frame(page, 'chart-0')).toBeFocused();
  await online(page);
  await expect.poll(() => saved(service, 'chart-0')).toMatchObject({ order: 1, span: { cols: 4, rows: 3 } });
});

// The same budgets, whatever the number of the pages.
for (const pages of [1, 4]) {
  const of = pages > 1 ? `, ${pages} pages` : '';
  test(`11 types 200 characters in a text${of}`, async ({ page, service }) => {
    seed(service, 2, ID, 'Bilan', pages);
    await openEditor(page, 2);
    const words = 'Les ateliers ont rendu les objets en une semaine '.repeat(5).slice(0, 200);
    await button(page, 'Texte').click();
    const box = page.getByRole('textbox', { name: 'Texte', exact: true });
    await expect(box).toBeFocused();
    // ProseMirror puts the cursor back during the 200 ms that follow the focus.
    await page.waitForTimeout(250);
    await measure(page, `11 Type 200 characters in a text, longest interaction${of}`, 200, async () => {
      const count = () => page.evaluate(() => performance.interactionCount);
      const before = await count();
      // As a fast typist.
      await page.keyboard.type(words, { delay: isTimed ? 60 : 0 });
      await calm(page);
      // Otherwise a browser that tells nothing would look fast.
      if (isTimed) expect((await count()) - before).toBeGreaterThanOrEqual(words.length);
      return longestInteraction(page);
    });
    await expect(box).toHaveText(words);
    await online(page);
    await expect.poll(() => JSON.stringify(service.find(ID).definition.pages[0]?.blocks)).toContain(words);
  });

  test(`12 undoes then redoes 20 times${of}`, async ({ page, service }) => {
    // Sixty presses, each followed by up to one second of `calm`.
    test.slow();
    seed(service, 30, ID, 'Bilan', pages);
    await openEditor(page, 30);
    await frame(page, 'chart-0').click();
    const moved = `${SHEET} [data-block="chart-0"]`;
    const place = () => block(page, 'chart-0').getAttribute('style');
    const first = await place();
    // Each step changes the place or the size, so that a press without effect is seen.
    await longestPress(
      page,
      [...Array(19).keys()].map((i) => (i % 2 ? 'ArrowLeft' : 'ArrowRight')),
      moved,
    );
    await longestPress(page, ['Control+ArrowUp'], moved);
    const last = await place();
    expect(last).not.toBe(first);
    await measure(page, `12 Undo then redo 20 times, longest press${of}`, 100, async () => {
      const undo = await longestPress(page, Array(20).fill('Control+z'), moved);
      expect(await place()).toBe(first);
      const redo = await longestPress(page, Array(20).fill('Control+Shift+z'), moved);
      return Math.max(undo, redo);
    });
    expect(await place()).toBe(last);
  });
}

test('13 changes the format, A4 to A3 landscape', async ({ page, service }) => {
  seed(service, 12);
  await openEditor(page, 12);
  // The sheet itself, whose style is its size.
  const sheet = 'div:has(> div > [data-block])';
  await measure(page, '13 Change format, A4 to A3 landscape', 300, () =>
    untilShown(page, sheet, () => changePage(page, { format: 'a3-landscape' })),
  );
  // In millimetres, whatever the zoom.
  const sizeOf = (selector: string) =>
    page.locator(selector).evaluate((element) => {
      const { offsetWidth, offsetHeight } = element as HTMLElement;
      return { width: (offsetWidth * 25.4) / 96, height: (offsetHeight * 25.4) / 96 };
    });
  const { width, height } = await sizeOf(sheet);
  expect(width).toBeCloseTo(FORMATS['a3-landscape'].width, 0);
  expect(height).toBeCloseTo(FORMATS['a3-landscape'].height, 0);
  // The blocks were placed again: on the A4 page, the title spans the whole width and the chart is under it.
  const title = await block(page, 'title').boundingBox();
  const chart = await block(page, 'chart-0').boundingBox();
  if (!title || !chart) throw new Error('not on the screen');
  expect((await sizeOf('[data-block="title"]')).width).toBeLessThan(0.4 * width);
  expect(chart.x).toBeGreaterThan(title.x + title.width);
  expect(chart.y).toBeLessThan(title.y + title.height);
  await expect(page.locator('[data-block]')).toHaveCount(12);
  await expect(drawings(page, /240, année 2024\.$/)).toHaveCount(8);
});

test('14 reopens after a reload during an outage', async ({ page, service }) => {
  seed(service, 12);
  await openEditor(page, 12);
  // The definitions only, as when the database is down. Without the service, the page itself is not served.
  service.fate = () => 503;
  await frame(page, 'hero-3').click();
  await page.keyboard.press('Delete');
  await expect(block(page, 'hero-3')).toHaveCount(0);
  // Written on this device, or the reload could come first.
  await expect(page.getByText(/^Enregistré sur cet appareil/).first()).toBeVisible();
  const kept = shows(12).replace(':has([data-block="hero-3"] [role="img"])', '');
  await measure(page, '14 Reopen after a reload during an outage', 2000, async () => {
    await page.reload({ waitUntil: 'commit' });
    return untilShown(page, kept);
  });
  await expect(page.locator('[data-block]')).toHaveCount(11);
  await expect(page.getByText(/MapStudio ne répond pas/).first()).toBeVisible();
  expect(service.find(ID).definition.pages[0]?.blocks).toHaveLength(12);
  service.fate = () => 'served';
  await online(page);
  // The page that was reloaded could not give its lock back: this one does it, and sends what was kept, by itself.
  await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(11);
  await isSaved(page);
  await expect(button(page, 'Reprendre ici')).toHaveCount(0);
  await expect(page.locator('[data-block]')).toHaveCount(11);
});

// Defined where they can run, and never skipped: a skipped test looks like one that passed.
if (isTimed && !process.env.SERVICE_URL)
  test('the measure sees a page slowed on purpose', async ({ page, service }) => {
    seed(service, 30);
    await openEditor(page, 30);
    const graphics = await page.evaluate(() => {
      const gl = new OffscreenCanvas(1, 1).getContext('webgl');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return info ? String(gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'no WebGL';
    });
    test.info().annotations.push({
      type: 'machine',
      description: `Chromium ${page.context().browser()?.version()}, ${graphics}`,
    });

    // The slowness holds from one document to the next, where scenarios 1 and 14 need it.
    const work = () =>
      page.evaluate(() => {
        const start = performance.now();
        for (let i = 0, x = 1; i < 3e7; i++) x = (x * 48271) % 2147483647;
        return performance.now() - start;
      });
    await work();
    const fast = await work();
    await slowDown(page);
    await page.reload();
    await untilShown(page, shows(30));
    await calm(page);
    await work();
    expect(await work(), 'the page is not slowed after a reload').toBeGreaterThan(2 * fast);

    await page.evaluate(() =>
      addEventListener('pointermove', () => {
        const end = performance.now() + 50;
        while (performance.now() < end);
      }),
    );
    const [start, end] = [
      await pointOf(page, '[data-frame="main-0"]'),
      await pointOf(page, '[data-frame="main-5"]'),
    ];
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const { slowShare } = await recordFrames(page, () => page.mouse.move(end.x, end.y, { steps: 30 }));
    await page.mouse.up();
    console.log(`slowed on purpose: ${(100 * slowShare).toFixed(1)} % of 25 ms or more`);
    expect(slowShare, 'the measure does not see a slow drag: it is worth nothing').toBeGreaterThan(0.2);
  });

// Against the real service and its renderer, started by timings.yml: SERVICE_URL is theirs, and PORTAL_URL an
// address of this machine that they reach. Not covered: the dialog of the export, its button and the download.
// Once the button is there, a click and `page.waitForEvent('download')` replace the client.
if (process.env.SERVICE_URL && process.env.PORTAL_URL) {
  const [origin, portalUrl] = [process.env.SERVICE_URL, new URL(process.env.PORTAL_URL)];
  for (const [format, name, budget] of [
    ['a4-portrait', '15 Export a PDF, A4', 15_000],
    ['a3-landscape', '15 Export a PDF, A3', 60_000],
  ] as const)
    test(name, async ({ page, service }) => {
      const username = `${format}-${Date.now()}`;
      const portal = createServer((_, response) =>
        response.setHeader('content-type', 'application/json').end(JSON.stringify({ username })),
      );
      await new Promise<void>((ready) => portal.listen(Number(portalUrl.port), portalUrl.hostname, ready));
      const freshToken = async () => ({ token: username, username, expiresAt: Date.now() + 3_600_000 });
      const api = createApiClient({
        auth: { freshToken, refresh: freshToken },
        fetch: (path, init) => fetch(`${origin}${path}`, init),
        tab: crypto.randomUUID(),
      });
      seed(service, 30);
      await openEditor(page, 30);
      if (format !== 'a4-portrait') await changePage(page, { format });
      const composed = () =>
        page.evaluate(() => (window as unknown as { editor: () => Held }).editor().composition.document);
      await expect.poll(async () => (await composed()).pages[0]?.format).toBe(format);
      const document = await composed();
      const { id } = await api.create(service.find(ID).definition, null);
      let file = new Blob();
      await measure(page, name, budget, async () => {
        ({ file } = await api.exportFile(id, { output: 'pdf', document }, AbortSignal.timeout(120_000)));
      });
      portal.close();
      // Written in JavaScript, without types.
      const reader = new URL('../../../../scripts/pdf-checks/fidelity.mjs', import.meta.url).href;
      const { readPdf } = await import(reader);
      const pdf = await readPdf(await file.arrayBuffer());
      const { width, height } = FORMATS[format];
      expect(pdf.pages).toBe(1);
      expect(Math.abs(pdf.width - width)).toBeLessThan(0.05);
      expect(Math.abs(pdf.height - height)).toBeLessThan(0.05);
      const written = pdf.parts.map((part: { text: string }) => part.text).join(' ');
      expect(written).toContain('240');
      expect(written).toContain('Indigo');
    });
}
