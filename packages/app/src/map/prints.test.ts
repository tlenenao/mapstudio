import {
  type AppSettings,
  type BlockOf,
  DEFAULT_THEME,
  type LayerFacts,
  type MapExtent,
  neutralLayer,
  newMapBlock,
  type PrintFacts,
} from '@mapstudio/core';
import type { MapState, OpenMap, PrintRequest } from '@mapstudio/map';
import { expect, test, vi } from 'vitest';
import { definitionOf } from '../editor/testing.ts';
import type { Composition } from '../page/compose.ts';
import { printTexts } from '../texts/print.ts';
import { placeOf } from './LiveMap.tsx';
import { createLive, type Places } from './live.ts';
import { createPrints } from './prints.ts';

const URL_OF = (name: string) => `https://maps.example/rest/services/${name}/FeatureServer/0`;
const facts = (name: string): LayerFacts => ({
  ...{ key: 'zones', url: URL_OF(name), title: `Zones ${name}`, geometry: 'polygon', fields: [] },
  ...{ nameField: null, sublayers: [], problem: null },
});
const drawing = (changes = {}): PrintFacts['layers'][number] => ({
  ...{ key: 'zones', kind: 'feature', renderer: 'simple', themes: [], blendMode: 'normal', effect: false },
  ...{ reduction: null, pixelFilter: false, tracks: false, turned: false },
  ...changes,
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const rect = { x: 0, y: 0, width: 100, height: 60 };
const step = () => {};
const LOCAL = 2154;
const A = { x: 1, y: 1, wkid: 3857, scale: 1000 };
const B = { ...A, x: 9 };
const never = new AbortController().signal;

/** A page of maps, which nobody has ever opened, and what a print of them asks for. */
function pageWith(names: string[], given: Partial<AppSettings> = {}) {
  let blocks = names.map(
    (name) =>
      newMapBlock(
        name,
        { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 1 },
        name.repeat(32).slice(0, 32),
      ) as BlockOf<'map'>,
  );
  const wheres = new Map<string, Record<string, string>>();
  const open = new Set<string>();
  const asked: { name: string; state: MapState; request: PrintRequest }[] = [];
  const world = {
    ...{
      asked,
      open,
      bytes: 10,
      written: 'one',
      printed: drawing(),
      told: facts,
      url: 'https://print.example',
    },
    /** Waited for by each print. */
    gate: Promise.resolve() as Promise<unknown>,
    /** The pictures of a legend are there. */
    onSymbols: () => {},
    /** Waited for by each opening. */
    openGate: Promise.resolve() as Promise<unknown>,
    /** Waited for by each picture. */
    pictureGate: Promise.resolve() as Promise<unknown>,
    /** The person is still doing something. */
    calmGate: Promise.resolve() as Promise<unknown>,
    fails: new Set<string>(),
    /** Of the web map in the Portal. */
    home: { x: 0, y: 0, wkid: 3857, width: 10, height: 10, scale: 1000 },
    /** What a print is told to show, in place of what it was asked. */
    slips: null as Partial<MapState> | null,
    /** Told of a gesture on the live map. */
    onMove: null as ((extent: MapExtent) => void) | null,
  };
  const states = new WeakMap<OpenMap, { name: string; state: MapState }>();
  const openMap = async (_: unknown, state: MapState): Promise<OpenMap> => {
    const name = String(state.webmap)[0] as string;
    await world.openGate;
    open.add(name);
    const map = {
      update: async (next: MapState) => void states.set(map, { name, state: next }),
      layers: () => [world.told(name)],
      printFacts: () => ({
        ...{ rotation: 0, basemap: { raster: false, grey: false } },
        layers: [world.printed],
      }),
      ...{ background: () => [], attributions: () => [], home: () => world.home, original: () => null },
      ...{ hasBackground: () => true, isLost: () => false, settle() {} },
      written: () => world.written,
      symbols: async () => world.onSymbols(),
      movable: (listener: typeof world.onMove) => {
        world.onMove = listener;
      },
      picture: async () => {
        await world.pictureGate;
        return new Blob([name]);
      },
      close: () => void open.delete(name),
    } as unknown as OpenMap;
    states.set(map, { name, state });
    return map;
  };
  const live = createLive({
    maps: { openMap },
    calm: { whenCalm: async () => void (await world.calmGate), close() {} },
    composed: async () => {},
  });
  const element = () => ({ style: {}, cloneNode: element, after() {}, remove() {} });
  const places = { live: element(), picture: element() } as unknown as Places;
  const show = () => {
    for (const block of blocks)
      live.show(block.id, places, placeOf(block, null, rect, wheres.get(block.id) ?? {}, LOCAL), 1);
  };
  show();
  const compose = (): Composition => ({
    definition: definitionOf(...blocks),
    pages: [],
    document: {
      ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
      pages: [
        {
          ...{ title: 'Titre', format: 'a4-portrait' },
          blocks: blocks.map(({ id }) => ({
            ...{ id, rect, rotation: 0, alt: null },
            // As the page writes it: the frame of a map that is not printed yet.
            content: { kind: 'shape', shape: 'rectangle', fill: '#eeeeee' },
          })),
        },
      ],
      metadata: {
        ...{ author: '', date: '2026-01-15T10:00:00.000Z', revision: 1 },
        ...{ sources: [], dataDate: null },
      },
    },
    ...{
      layout: {} as Composition['layout'],
      layouts: [],
      problems: [],
      facts: [],
      written: new Map(),
      isWaiting: false,
    },
    ...{ extents: new Map(blocks.map(({ id }) => [id, null])), wheres: new Map(wheres), maps: live.seen() },
  });
  const settings = {
    ...{ policies: [], protectedLayers: [], projection: LOCAL },
    maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
    ...given,
  };
  const prints = createPrints({
    ...{ live, settings, locks: navigator.locks },
    service: async () => world.url,
    printMap: async (map, request, signal) => {
      const { name, state: own } = states.get(map) as { name: string; state: MapState };
      const state = { ...own, ...world.slips };
      asked.push({ name, state, request });
      await world.gate;
      signal.throwIfAborted();
      if (world.fails.has(name)) throw Object.assign(new Error(), { code: 'print-failed', layer: 'zones' });
      return { bytes: new Uint8Array(world.bytes), state, template: `{"of":"${name}"}` };
    },
  });
  const change = (id: string, changes: Partial<BlockOf<'map'>>, where: Record<string, string> = {}) => {
    blocks = blocks.map((block) => (block.id === id ? { ...block, ...changes } : block));
    wheres.set(id, where);
    show();
  };
  return Object.assign(world, { live, prints, compose, change, settings });
}
/** By any version of an indicator, even if the last one hides nothing. */
const protects = (name: string): Partial<AppSettings> => ({
  protectedLayers: [{ url: URL_OF(name), indicator: 'cases', name: 'Cas', threshold: 5 }],
});
/** The same blocks, each on its own page. */
const spread = (composition: Composition): Composition => {
  const { definition, document } = composition;
  const [own, sheet] = [definition.pages[0]?.blocks ?? [], document.pages[0]];
  if (!sheet) throw new Error('no page');
  return {
    ...composition,
    definition: {
      ...definition,
      pages: own.map((block, i) => ({ id: `page-${i + 1}`, grid: null, blocks: [block] })),
    },
    document: { ...document, pages: sheet.blocks.map((block) => ({ ...sheet, blocks: [block] })) },
  };
};
const namesOf = ({ asked }: { asked: { name: string }[] }) => asked.map(({ name }) => name).join('');

test('three maps never chosen are printed at each export, and no view is left', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  const steps: string[] = [];
  const say = (at: number, of: number) => steps.push(`${at}/${of}`);
  const first = await page.prints.print(page.compose(), 'pdf', say, never);
  expect([namesOf(page), steps]).toEqual(['abc', ['1/3', '2/3', '3/3']]);
  expect(first).toMatchObject({
    document: {
      files: [{ id: 'map-1', type: 'application/pdf' }, {}, {}],
      pages: [{ blocks: [{ content: { files: { pdf: 'map-1', svg: null } } }, {}, {}] }],
    },
  });
  expect(page.open.size).toBe(0);
  await expect(page.prints.print(page.compose(), 'png', step, never)).resolves.toEqual(first);
  expect(namesOf(page)).toBe('abcabc');
  // A drawing is another file, of the same place.
  await expect(page.prints.print(page.compose(), 'svg', step, never)).resolves.toMatchObject({
    document: { files: [{ type: 'image/svg+xml' }, {}, {}] },
  });
  expect(page.asked[6]).toEqual({
    ...page.asked[0],
    request: { ...page.asked[0]?.request, format: 'svg' },
  });
  expect(page.asked[0]?.request).toEqual({
    ...{ widthMm: 100, heightMm: 60, dpi: 300, format: 'pdf', url: 'https://print.example' },
  });
});
test('the maps of every page are printed, beside the images that are there already', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  const all = spread(page.compose());
  const image = { id: 'photo', type: 'image/png' as const, base64: 'AAAA' };
  all.document.files.push(image);
  const printed = await page.prints.print(all, 'pdf', step, never);
  expect(namesOf(page)).toBe('abc');
  const fileOf = (id: string) => ({ blocks: [{ content: { files: { pdf: id } } }] });
  expect(printed).toMatchObject({
    document: {
      files: [image, { id: 'map-1' }, { id: 'map-2' }, { id: 'map-3' }],
      pages: ['map-1', 'map-2', 'map-3'].map(fileOf),
    },
  });
  await expect(page.prints.preview(all, 'c', never, new Map())).resolves.toHaveProperty('bytes');
});
test('a protected layer, or a block between two maps, is told on any page', async () => {
  const page = pageWith(['a', 'b'], protects('b'));
  await settled();
  const all = spread(page.compose());
  expect(page.prints.problemsOf(all)).toMatchObject([{ block: 'b', kind: 'map-print' }]);
  const [first, second] = all.document.pages;
  const [under] = second?.blocks ?? [];
  if (!first || !second || !under) throw new Error('no block');
  // One over the map of its page, under no other: the map of the other page is not over it.
  second.blocks.push({ ...under, id: 'note' });
  expect(page.prints.problemsOf(all)).toHaveLength(1);
});
test('a map whose page is left is printed once its page, or its export, shows it again', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const all = spread(page.compose());
  page.live.show('b', null);
  await expect(page.prints.print(all, 'pdf', step, never)).resolves.toEqual({ late: true });
  // What it said of before is not trusted until it is open again.
  page.change('b', {});
  expect(page.live.dataOf('b')?.isStale).toBe(true);
  await settled();
  await expect(page.prints.print(spread(page.compose()), 'pdf', step, never)).resolves.toHaveProperty(
    'document.files.length',
    2,
  );
});
test('a map in the local projection is printed in it', async () => {
  const page = pageWith(['a']);
  page.change('a', { projection: 'local' });
  await settled();
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
  expect(page.asked.map(({ state }) => state.wkid)).toEqual([LOCAL]);
});
test('a print waits for the pictures of the legend, or it would find another map', async () => {
  const page = pageWith(['a']);
  await settled();
  // Until they come.
  page.told = (name) => ({ ...facts(name), title: 'half' });
  page.onSymbols = () => {
    page.told = facts;
  };
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
});
test('the turns of one export print again only what changed, and never give an old filter', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const kept = new Map();
  await page.prints.print(page.compose(), 'pdf', step, never, kept);
  page.change('a', {}, { zones: 'n = 1' });
  // Composed before the filter: the page no longer shows that.
  const before = { ...page.compose(), wheres: new Map() };
  await settled();
  await expect(page.prints.print(before, 'pdf', step, never, kept)).resolves.toEqual({ late: true });
  await page.prints.print(page.compose(), 'pdf', step, never, kept);
  expect(page.asked.at(-1)?.state.where).toEqual({ zones: 'n = 1' });
  expect(namesOf(page)).toBe('aba');
  // Without end otherwise.
  page.change('a', {}, { zones: 'n = 2' });
  await settled();
  await expect(page.prints.print(page.compose(), 'pdf', step, never, kept)).resolves.toEqual({
    failed: { block: 'a', detail: printTexts.moving, mayRetry: true },
  });
});
test('a map moved during its print, then put back, is printed where the page shows it', async () => {
  const page = pageWith(['a', 'b']);
  page.change('a', { extent: { ...A, name: '' } as never });
  await settled();
  await page.live.move('a', (extent) => {
    page.change('a', { extent: extent as never });
    return true;
  });
  const gate = Promise.withResolvers<void>();
  page.gate = gate.promise;
  const kept = new Map();
  const printing = page.prints.print(page.compose(), 'pdf', step, never, kept);
  await settled();
  page.onMove?.(B);
  gate.resolve();
  // Not the file of a place that the page no longer shows.
  await expect(printing).resolves.toEqual({ late: true });
  page.change('a', { extent: A as never });
  await settled();
  await expect(page.prints.print(page.compose(), 'pdf', step, never, kept)).resolves.toHaveProperty(
    'document',
  );
  expect(page.asked.map(({ state }) => state.extent)).toEqual([A, null]);
});
test('a style changed then put back while the map opens is printed as it was asked', async () => {
  const page = pageWith(['a']);
  const own = (opacity: number) => ({ layers: [{ ...neutralLayer('zones', URL_OF('a')), opacity }] });
  page.change('a', own(1));
  await settled();
  const gate = Promise.withResolvers<void>();
  page.openGate = gate.promise;
  const printing = page.prints.print(page.compose(), 'pdf', step, never);
  await settled();
  page.change('a', own(0.2));
  await settled();
  page.change('a', own(1));
  gate.resolve();
  await expect(printing).resolves.toHaveProperty('document');
  expect(page.asked.map(({ state }) => state.layers[0]?.opacity)).toEqual([1]);
});
test('a print of another state than the one asked is tried once again, then told', async () => {
  const page = pageWith(['a']);
  await settled();
  const kept = new Map();
  const print = () => page.prints.print(page.compose(), 'pdf', step, never, kept);
  page.slips = { extent: B };
  for (const _ of ['first', 'again']) await expect(print()).resolves.toEqual({ late: true });
  await expect(print()).resolves.toMatchObject({ failed: { detail: printTexts.moving } });
  expect(namesOf(page)).toBe('aa');
});
test('a print holds nothing up: another map becomes live meanwhile, also while it waits its turn', async () => {
  const page = pageWith(['a', 'b']);
  const others = [pageWith(['a']), pageWith(['b'])];
  await settled();
  const gate = Promise.withResolvers<void>();
  for (const one of [page, ...others]) one.gate = gate.promise;
  const all = [...others, page].map((one) => one.prints.print(one.compose(), 'pdf', step, never));
  await settled();
  expect(page.asked).toEqual([]);
  await page.live.activate('b');
  expect(page.live.shownOf('b').isLive).toBe(true);
  gate.resolve();
  await Promise.all(all);
  expect(namesOf(page)).toBe('ab');
});
test('hidden tabs, whose maps never open, hold up no other tab', async () => {
  const hidden = [pageWith(['a']), pageWith(['a'])];
  const seen = pageWith(['a']);
  await settled();
  const gate = Promise.withResolvers<void>();
  for (const tab of hidden) tab.openGate = gate.promise;
  const waits = hidden.map((tab) => tab.prints.print(tab.compose(), 'pdf', step, never));
  await settled();
  await expect(seen.prints.print(seen.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
  gate.resolve();
  await Promise.all(waits);
});
test('a map that has said nothing yet, or changed during its turn, is composed again first', async () => {
  const page = pageWith(['a']);
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toEqual({ late: true });
  await settled();
  const printing = page.prints.print(page.compose(), 'pdf', step, never);
  page.change('a', { rotation: 20 });
  await expect(printing).resolves.toEqual({ late: true });
  expect(page.asked).toEqual([]);
});
test('never more than two prints at once, whatever the tabs', async () => {
  const tabs = [pageWith(['a', 'b']), pageWith(['a', 'b']), pageWith(['a', 'b'])];
  await settled();
  const gate = Promise.withResolvers<void>();
  for (const tab of tabs) tab.gate = gate.promise;
  const all = tabs.map((tab) => tab.prints.print(tab.compose(), 'pdf', step, never));
  await settled();
  expect(tabs.flatMap(({ asked }) => asked)).toHaveLength(2);
  gate.resolve();
  await Promise.all(all);
  expect(tabs.flatMap(({ asked }) => asked)).toHaveLength(6);
});
test('cancelled during the second map: nothing more is asked, and no view is left', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  const stop = new AbortController();
  const printing = page.prints.print(page.compose(), 'pdf', (at) => at === 2 && stop.abort(), stop.signal);
  await expect(printing).rejects.toThrow('abort');
  expect(namesOf(page)).toBe('a');
  await settled();
  expect(page.open.size).toBe(0);
});
test('a failed map is named with its layer, and may be tried again', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  page.fails.add('b');
  const failed = await page.prints.print(page.compose(), 'pdf', step, never);
  expect(failed).toMatchObject({
    failed: { block: 'b', detail: expect.stringContaining('« Zones b »'), mayRetry: true },
  });
  page.fails.clear();
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
  expect(namesOf(page)).toBe('abab');
});
test('a protected layer stops the print, even hidden, in the background, or found at the last moment', async () => {
  const page = pageWith(['a'], protects('a'));
  await settled();
  page.change('a', { layers: [{ ...neutralLayer('zones', URL_OF('a')), visible: false }] });
  await settled();
  const [problem, ...others] = page.prints.problemsOf(page.compose());
  expect([problem, others]).toMatchObject([
    { block: 'a', kind: 'map-print', detail: expect.stringContaining('petits nombres') },
    [],
  ]);
  // Hiding it would not help.
  expect(problem).not.toHaveProperty('layer');
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toMatchObject({
    failed: { mayRetry: false },
  });
  const composition = page.compose();
  const seen = composition.maps?.get('a');
  if (!seen) throw new Error('not seen');
  const maps = new Map([['a', { ...seen, layers: [], background: [facts('a')] }]]);
  expect(page.prints.problemsOf({ ...composition, maps })).toMatchObject([{ kind: 'map-print' }]);
  expect(page.asked).toEqual([]);
});
test('what a print would lose is told with its layer, which can be hidden', async () => {
  const page = pageWith(['a']);
  page.printed = drawing({ blendMode: 'xor' });
  await settled();
  expect(page.prints.problemsOf(page.compose())).toEqual([
    { block: 'a', kind: 'map-print', layer: 'zones', detail: printTexts.lost('Zones a', 'blend-mode') },
  ]);
  page.printed = drawing({ renderer: 'heatmap' });
  await page.live.reopen('a');
  expect(page.prints.problemsOf(page.compose())).toMatchObject([{ kind: 'map-image' }]);
});
test.each<[string, (page: ReturnType<typeof pageWith>) => void]>([
  ['another title', (page) => Object.assign(page, { told: () => ({ ...facts('a'), title: 'Autre' }) })],
  ['another place', (page) => Object.assign(page, { home: { ...page.home, x: 200_000 } })],
  ['another filter of a layer', (page) => Object.assign(page, { written: 'two' })],
])('a map saved in the Portal with %s is not printed: the page shows it first', async (_, save) => {
  const page = pageWith(['a']);
  await settled();
  save(page);
  const print = () => page.prints.print(page.compose(), 'pdf', step, never);
  await expect(print()).resolves.toEqual({
    failed: { block: 'a', detail: printTexts.changed, mayRetry: true },
  });
  expect(page.asked).toEqual([]);
  await settled();
  // Opened again, the page shows the new one.
  await expect(print()).resolves.toHaveProperty('document');
});
test('a map that is being opened again is not compared with what it was', async () => {
  const page = pageWith(['a']);
  await settled();
  const gate = Promise.withResolvers<void>();
  page.openGate = gate.promise;
  page.written = 'two';
  void page.live.reopen('a');
  const print = () => page.prints.print(page.compose(), 'pdf', step, never);
  await expect(print()).resolves.toEqual({ late: true });
  gate.resolve();
  await settled();
  await expect(print()).resolves.toHaveProperty('document');
});
test('without a service of trust, nothing is printed, and another try is not offered', async () => {
  const page = pageWith(['a']);
  await settled();
  page.url = null as never;
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toEqual({
    failed: { block: 'a', detail: printTexts.noService, mayRetry: false },
  });
  expect(page.asked).toEqual([]);
});
test('what the file could not show in its order is told: a block, or what is around a map', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const composition = page.compose();
  const [sheet] = composition.document.pages;
  const [a, b] = sheet?.blocks ?? [];
  if (!sheet || !a || !b) throw new Error('no block');
  const laid = (id: string, box = b.rect) => ({
    ...composition,
    document: {
      ...composition.document,
      pages: [{ ...sheet, blocks: [a, { ...a, id }, { ...b, rect: box }] }],
    },
  });
  expect(page.prints.problemsOf(laid('note'))).toEqual([{ block: 'note', kind: 'map-overlap', detail: '' }]);
  const legend = [{ block: 'a', kind: 'map-overlap', detail: printTexts.around }];
  expect(page.prints.problemsOf(laid('a-decor'))).toEqual(legend);
  // At the bottom of its block: only a map laid there covers it.
  const decors = new Map([['a', [{ x: 0, y: 50, width: 40, height: 10 }]]]);
  const corner = (x: number, y: number) =>
    page.prints.problemsOf({ ...laid('a-decor', { x, y, width: 20, height: 20 }), decors });
  expect(corner(0, 40)).toEqual(legend);
  expect(corner(0, 0)).toEqual([]);
  expect(corner(60, 40)).toEqual([]);
});
test('four maps of 6 MB are sent, and more than 28 MB, or 8 MB for one, are told before', async () => {
  const page = pageWith(['a', 'b', 'c', 'd']);
  await settled();
  const print = (bytes: number) => {
    page.bytes = bytes;
    return page.prints.print(page.compose(), 'pdf', step, never);
  };
  const MB = 1024 * 1024;
  await expect(print(6 * MB)).resolves.toHaveProperty('document.files.length', 4);
  await expect(print(7 * MB)).resolves.toHaveProperty('document.files.length', 4);
  await expect(print(7 * MB + 1)).resolves.toMatchObject({
    failed: { block: 'a', detail: expect.stringMatching(/28,1 Mo.*28 Mo.*7,1 Mo/), mayRetry: false },
  });
  page.asked.length = 0;
  await expect(print(8 * MB + 1)).resolves.toMatchObject({
    failed: { block: 'a', detail: expect.stringMatching(/8,1 Mo.*8 Mo/), mayRetry: false },
  });
  expect(namesOf(page)).toBe('a');
  const one = pageWith(['a']);
  one.bytes = 6 * MB;
  await settled();
  await expect(one.prints.print(one.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
});
vi.setConfig({ testTimeout: 20_000 });
test('a preview is the print of one map for a screen, asked once while it is open', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const kept = new Map();
  const preview = (id: string, own = kept) => page.prints.preview(page.compose(), id, never, own);
  page.bytes = 3 * 1024 * 1024;
  page.fails.add('b');
  // It never goes to the export service: its weight does not matter.
  await expect(preview('a')).resolves.toHaveProperty('bytes.length', page.bytes);
  await expect(preview('b')).resolves.toMatchObject({ failed: { block: 'b' } });
  expect(page.asked[0]?.request).toMatchObject({ dpi: 96, format: 'png', widthMm: 100, heightMm: 60 });
  await preview('a');
  expect(namesOf(page)).toBe('ab');
  // Of the same place, for the paper.
  page.fails.clear();
  page.bytes = 10;
  await page.prints.print(page.compose(), 'pdf', step, never);
  expect(page.asked[2]?.state).toEqual(page.asked[0]?.state);
  await preview('a', new Map());
  expect(namesOf(page)).toBe('ababa');
});
test('a preview under way is kept while its map stays the same, and given up once it changes', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const [kept, closing] = [new Map(), new AbortController()];
  const preview = () => page.prints.preview(page.compose(), 'a', closing.signal, kept);
  const gate = Promise.withResolvers<void>();
  page.gate = gate.promise;
  const first = preview();
  await vi.waitFor(() => expect(namesOf(page)).toBe('a'));
  // The other map changes: the page is composed again.
  page.change('b', { extent: A });
  const second = preview();
  await settled();
  expect(namesOf(page)).toBe('a');
  // Its own place changes: the print of the one before is of no use.
  page.change('a', { extent: A });
  const third = preview();
  await vi.waitFor(() => expect(namesOf(page)).toBe('aa'));
  gate.resolve();
  await expect(first).rejects.toThrow('abort');
  await expect(second).rejects.toThrow('abort');
  await expect(third).resolves.toHaveProperty('bytes');
  expect(page.asked[1]?.state.extent).toEqual(A);
  // Closed, then opened again at once: another print, never the one that was given up.
  const held = Promise.withResolvers<void>();
  page.gate = held.promise;
  const last = page.prints.preview(page.compose(), 'a', closing.signal, new Map());
  await vi.waitFor(() => expect(namesOf(page)).toBe('aaa'));
  closing.abort();
  page.gate = Promise.resolve();
  await expect(page.prints.preview(page.compose(), 'a', never, new Map())).resolves.toHaveProperty('bytes');
  expect(namesOf(page)).toBe('aaaa');
  held.resolve();
  await expect(last).rejects.toThrow('abort');
});
test('a layer that becomes protected stops the preview that is kept, or under way', async () => {
  const page = pageWith(['a']);
  await settled();
  const kept = new Map();
  const preview = () => page.prints.preview(page.compose(), 'a', never, kept);
  const gate = Promise.withResolvers<void>();
  page.gate = gate.promise;
  const first = preview();
  await vi.waitFor(() => expect(namesOf(page)).toBe('a'));
  Object.assign(page.settings, protects('a'));
  await expect(preview()).resolves.toHaveProperty('failed');
  gate.resolve();
  await first;
  await expect(preview()).resolves.toHaveProperty('failed');
  expect(namesOf(page)).toBe('a');
});
test('an export prints a map once, though another one changes meanwhile', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const kept = new Map();
  const print = () => page.prints.print(page.compose(), 'pdf', step, never, kept);
  const gate = Promise.withResolvers<void>();
  page.gate = gate.promise;
  const first = print();
  await vi.waitFor(() => expect(namesOf(page)).toBe('a'));
  page.change('b', { extent: A });
  gate.resolve();
  await expect(first).resolves.toEqual({ late: true });
  await settled();
  await expect(print()).resolves.toHaveProperty('document.files.length', 2);
  expect(namesOf(page)).toBe('ab');
});
test('a preview tells what the print would refuse, and asks for nothing', async () => {
  const page = pageWith(['a'], protects('a'));
  await settled();
  const id = page.compose().document.pages[0]?.blocks[0]?.id ?? '';
  await expect(page.prints.preview(page.compose(), id, never, new Map())).resolves.toHaveProperty(
    'failed.detail',
  );
  expect(page.asked).toEqual([]);
});
test('another background is not taken for a change of the web map while the page still shows the one before', async () => {
  const page = pageWith(['a']);
  await settled();
  page.change('a', { basemap: { source: { from: 'none' }, opacity: 1, grey: false } });
  page.told = (name) => ({ ...facts(name), title: 'drawn again' });
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toEqual({ late: true });
  await settled();
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
});

const { basemap: BASEMAP } = newMapBlock(
  'a',
  { mode: 'free', rect, rotation: 0, z: 1, slot: null, density: null },
  'a'.repeat(32),
);
const NONE = { basemap: { source: { from: 'none' as const }, opacity: 1, grey: false } };
/** Two others are chosen while the person is still busy, and `first` leaves the live maps. */
async function chooseTwoOthers(page: ReturnType<typeof pageWith>, before = () => {}) {
  const busy = Promise.withResolvers<void>();
  page.calmGate = busy.promise;
  before();
  const chosen = [page.live.activate('b'), page.live.activate('c')];
  await settled();
  busy.resolve();
  await Promise.all(chosen);
  await settled();
}
test('a background undone, then two other maps chosen at once: the map is drawn again for its print', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  await page.live.activate('a');
  page.change('a', NONE);
  await settled();
  await chooseTwoOthers(page, () => page.change('a', { basemap: BASEMAP }));
  expect(page.live.dataOf('a')?.isStale).toBe(false);
  expect(page.live.shownOf('a')).toMatchObject({ problem: null, picture: expect.any(String) });
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
  expect(page.asked[0]).toMatchObject({ name: 'a', state: { basemap: BASEMAP } });
});
test('a live map left before the pictures of its legend are there is opened again for them', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  const legend = Promise.withResolvers<void>();
  page.onSymbols = () => legend.promise;
  await page.live.activate('a');
  await chooseTwoOthers(page);
  legend.resolve();
  await settled();
  expect(page.live.dataOf('a')?.isStale).toBe(false);
});
test('a map given up while its picture is taken, then put back as before, is drawn again', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const picture = Promise.withResolvers<void>();
  page.pictureGate = picture.promise;
  page.change('a', NONE);
  await settled();
  page.pictureGate = Promise.resolve();
  const chosen = page.live.activate('b');
  page.change('a', { basemap: BASEMAP });
  picture.resolve();
  await chosen;
  await settled();
  expect(page.live.dataOf('a')?.isStale).toBe(false);
});
test('a map whose picture fails then is not opened without end', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  await page.live.activate('a');
  page.change('a', NONE);
  await settled();
  page.pictureGate = Promise.reject(new Error('lost'));
  page.pictureGate.catch(() => {});
  await chooseTwoOthers(page, () => page.change('a', { basemap: BASEMAP }));
  expect(page.live.shownOf('a').problem).toBe('unreachable');
});
test('the wait for a map that never comes ends, and its next try starts from nothing', async () => {
  const page = pageWith(['a']);
  const drawing = Promise.withResolvers<void>();
  page.pictureGate = drawing.promise;
  vi.useFakeTimers();
  try {
    const wait = page.prints.patience(page.compose());
    let turns = 0;
    let late = null;
    while (!late && ++turns < 5000) {
      const turn = wait();
      await vi.advanceTimersByTimeAsync(100);
      late = await turn;
    }
    expect(turns).toBe(800);
    expect(late).toEqual({ block: 'a', detail: printTexts.late, mayRetry: true });
  } finally {
    vi.useRealTimers();
  }
});
