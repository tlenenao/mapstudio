import {
  type AppSettings,
  type BlockOf,
  DEFAULT_THEME,
  type LayerFacts,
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
const never = new AbortController().signal;

/** A page of maps, which nobody has ever opened, and what a print of them asks for. */
function pageWith(names: string[], given: Partial<AppSettings> = {}) {
  let blocks = names.map(
    (name) =>
      newMapBlock(
        name,
        { mode: 'free', rect, rotation: 0, z: 1 },
        name.repeat(32).slice(0, 32),
      ) as BlockOf<'map'>,
  );
  const wheres = new Map<string, Record<string, string>>();
  const open = new Set<string>();
  const asked: { name: string; state: MapState; request: PrintRequest }[] = [];
  const world = {
    ...{ asked, open, now: 0, bytes: 10, printed: drawing(), told: facts, url: 'https://print.example' },
    /** Waited for by each print. */
    gate: Promise.resolve() as Promise<unknown>,
    fails: new Set<string>(),
  };
  const states = new WeakMap<OpenMap, { name: string; state: MapState }>();
  const openMap = async (_: unknown, state: MapState): Promise<OpenMap> => {
    const name = String(state.webmap)[0] as string;
    open.add(name);
    const map = {
      update: async (next: MapState) => void states.set(map, { name, state: next }),
      layers: () => [world.told(name)],
      printFacts: () => ({
        ...{ rotation: 0, basemap: { raster: false, grey: false } },
        layers: [world.printed],
      }),
      ...{ background: () => [], attributions: () => [], home: () => null, original: () => null },
      ...{ hasBackground: () => true, isLost: () => false, settle() {}, movable() {} },
      picture: async () => new Blob([name]),
      close: () => void open.delete(name),
    } as unknown as OpenMap;
    states.set(map, { name, state });
    return map;
  };
  const live = createLive({
    maps: { openMap },
    calm: { whenCalm: async () => {}, close() {} },
    composed: async () => {},
  });
  const places = { live: { style: {} }, picture: { style: {} } } as Places;
  const show = () => {
    for (const block of blocks)
      live.show(block.id, places, placeOf(block, null, rect, wheres.get(block.id) ?? {}), 1);
  };
  show();
  const compose = (): Composition => ({
    definition: definitionOf(...blocks),
    document: {
      ...{ version: 1, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
      pages: [
        {
          format: 'a4-portrait',
          blocks: blocks.map(({ id }) => ({
            ...{ id, rect, rotation: 0, alt: null },
            // As the page writes it: the frame of a map that is not printed yet.
            content: { kind: 'shape', shape: 'rectangle', fill: '#eeeeee' },
          })),
        },
      ],
      metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1 },
    },
    ...{ layout: {} as Composition['layout'], problems: [], facts: [], written: new Map(), isWaiting: false },
    ...{ extents: new Map(blocks.map(({ id }) => [id, null])), wheres: new Map(wheres), maps: live.seen() },
  });
  const settings = {
    ...{ policies: [], indicators: [] },
    maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
    ...given,
  };
  const prints = createPrints({
    ...{ live, settings, now: () => world.now, locks: navigator.locks },
    service: async () => world.url,
    printMap: async (map, request, signal) => {
      const { name, state } = states.get(map) as { name: string; state: MapState };
      asked.push({ name, state, request });
      await world.gate;
      signal.throwIfAborted();
      if (world.fails.has(name)) throw Object.assign(new Error(), { code: 'print-failed', layer: 'zones' });
      return new Uint8Array(world.bytes);
    },
  });
  const change = (id: string, changes: Partial<BlockOf<'map'>>, where: Record<string, string> = {}) => {
    blocks = blocks.map((block) => (block.id === id ? { ...block, ...changes } : block));
    wheres.set(id, where);
    show();
  };
  return Object.assign(world, { live, prints, compose, change });
}
const protects = (name: string) =>
  ({
    indicators: [
      {
        id: 'cases',
        name: 'Cas',
        source: { layerUrl: URL_OF(name) },
        references: [],
        disclosureThreshold: 5,
      },
    ],
  }) as unknown as Partial<AppSettings>;
const namesOf = ({ asked }: { asked: { name: string }[] }) => asked.map(({ name }) => name).join('');

test('three maps never chosen are printed once, and no view is left', async () => {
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
  expect(page.asked).toHaveLength(3);
  // A drawing is another file, of the same place.
  await expect(page.prints.print(page.compose(), 'svg', step, never)).resolves.toMatchObject({
    document: { files: [{ type: 'image/svg+xml' }, {}, {}] },
  });
  expect(page.asked[3]).toEqual({
    ...page.asked[0],
    request: { ...page.asked[0]?.request, format: 'svg' },
  });
  expect(page.asked[0]?.request).toEqual({
    ...{ widthMm: 100, heightMm: 60, dpi: 300, format: 'pdf', url: 'https://print.example' },
  });
  page.now = 11 * 60_000;
  await page.prints.print(page.compose(), 'pdf', step, never);
  expect(page.asked).toHaveLength(9);
});
test('one other style is one print, and a filter put back is never an old map', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  await page.prints.print(page.compose(), 'pdf', step, never);
  page.change('a', { layers: [{ ...neutralLayer('zones', URL_OF('a')), opacity: 0.5 }] });
  await settled();
  await page.prints.print(page.compose(), 'pdf', step, never);
  expect(namesOf(page)).toBe('aba');
  page.change('a', {}, { zones: 'n = 1' });
  // Composed before the filter: the page no longer shows that.
  const before = { ...page.compose(), wheres: new Map() };
  await settled();
  await expect(page.prints.print(before, 'pdf', step, never)).resolves.toEqual({ late: true });
  await page.prints.print(page.compose(), 'pdf', step, never);
  expect(page.asked.at(-1)?.state.where).toEqual({ zones: 'n = 1' });
  expect(namesOf(page)).toBe('abaa');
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
test('cancelled during the second map: nothing more is asked, and the first one is kept', async () => {
  const page = pageWith(['a', 'b', 'c']);
  await settled();
  const stop = new AbortController();
  const printing = page.prints.print(page.compose(), 'pdf', (at) => at === 2 && stop.abort(), stop.signal);
  await expect(printing).rejects.toThrow('abort');
  expect(namesOf(page)).toBe('a');
  await page.prints.print(page.compose(), 'pdf', step, never);
  expect(namesOf(page)).toBe('abc');
  expect(page.open.size).toBe(0);
});
test('a failed map is named with its layer, and only it is printed again', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  page.fails.add('b');
  const failed = await page.prints.print(page.compose(), 'pdf', step, never);
  expect(failed).toMatchObject({ failed: { block: 'b', detail: expect.stringContaining('« Zones b »') } });
  page.fails.clear();
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('document');
  expect(namesOf(page)).toBe('abb');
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
  await expect(page.prints.print(page.compose(), 'pdf', step, never)).resolves.toHaveProperty('failed');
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
test('a map that changed in the Portal, or without a service of trust, is not printed', async () => {
  const page = pageWith(['a']);
  await settled();
  page.told = (name) => ({ ...facts(name), title: 'Autre' });
  const print = () => page.prints.print(page.compose(), 'pdf', step, never);
  await expect(print()).resolves.toEqual({ failed: { block: 'a', detail: printTexts.changed } });
  await settled();
  // Opened again, the page shows the new one.
  page.url = null as never;
  await expect(print()).resolves.toEqual({ failed: { block: 'a', detail: printTexts.noService } });
  expect(page.asked).toEqual([]);
  page.url = 'https://print.example';
  await expect(print()).resolves.toHaveProperty('document');
});
test('a block over a map and under a later one is told, and not what is around a map', async () => {
  const page = pageWith(['a', 'b']);
  await settled();
  const composition = page.compose();
  const [sheet] = composition.document.pages;
  const [a, b] = sheet?.blocks ?? [];
  if (!sheet || !a || !b) throw new Error('no block');
  const over = (id: string) => ({
    ...composition.document,
    pages: [{ ...sheet, blocks: [a, { ...a, id }, b] }],
  });
  expect(page.prints.problemsOf({ ...composition, document: over('note') })).toEqual([
    { block: 'note', kind: 'map-overlap', detail: '' },
  ]);
  expect(page.prints.problemsOf({ ...composition, document: over('a-decor') })).toEqual([]);
});
test('maps too heavy together are named before anything is sent', async () => {
  const page = pageWith(['a', 'b']);
  page.bytes = 16 * 1024 * 1024;
  await settled();
  const printed = await page.prints.print(page.compose(), 'pdf', step, never);
  expect(printed).toMatchObject({ failed: { detail: expect.stringMatching(/43 Mo.*21 Mo/) } });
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
test('a preview tells what the print would refuse, and asks for nothing', async () => {
  const page = pageWith(['a'], protects('a'));
  await settled();
  const id = page.compose().document.pages[0]?.blocks[0]?.id ?? '';
  await expect(page.prints.preview(page.compose(), id, never, new Map())).resolves.toHaveProperty('failed.detail');
  expect(page.asked).toEqual([]);
});
