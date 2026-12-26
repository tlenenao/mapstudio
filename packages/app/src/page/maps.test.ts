import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  computedDocumentSchema,
  DEFAULT_THEME,
  type Entity,
  type LayerFacts,
  type LayerSetting,
  neutralLayer,
  newMapBlock,
  type Period,
  type Rect,
  type SvgNode,
} from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { definitionOf, freeBlock, textBlock } from '../editor/testing.ts';
import { type ComposeInput, compose } from './compose.ts';
import type { EntityPlace, SeenMap } from './maps.ts';
import { fakeMeasurer } from './testing.ts';

const NORTH = { level: 'zone', code: 'N' };
const mapBlock = (changes: Partial<BlockOf<'map'>> = {}): Block => ({
  ...newMapBlock(
    'm',
    {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 20, y: 40, width: 120, height: 100 },
      rotation: 0,
      z: 1,
    },
    'a'.repeat(32),
  ),
  ...{ alt: 'Ateliers', decor: { legend: 'below', scaleBar: true, north: true, locator: true } },
  ...changes,
});
const symbol = {
  ...{ type: 'esriSFS', style: 'esriSFSSolid', color: [200, 30, 30, 255] },
  outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [0, 0, 0, 255], width: 1 },
};
const layer = (title: string, changes: Partial<LayerFacts> = {}, original: unknown = null) => ({
  facts: {
    ...{ key: title, url: null, title, geometry: 'polygon', fields: [], nameField: null, sublayers: [] },
    ...{ visible: true, opacity: 1, scales: { min: null, max: null }, problem: null },
    ...changes,
  } as LayerFacts,
  original: original ?? { type: 'simple', symbol },
});
const seen = (changes: Partial<SeenMap> = {}): SeenMap => ({
  layers: [layer('Quartiers')],
  ...{ background: [], print: { rotation: 0, layers: [], basemap: { raster: false, grey: false } } },
  attributions: ['Atelier du plan'],
  home: { x: 0, y: 0, wkid: 3857, width: 60_000, height: 10_000, scale: null },
  written: '',
  ...changes,
});
const square = (x: number, size: number): [number, number][] => [
  [x, 0],
  [x, size],
  [x + size, size],
  [x + size, 0],
  [x, 0],
];
const place = (changes = {}): EntityPlace => ({
  ...{ entity: NORTH, status: 'ready', area: { xmin: 0, ymin: 0, xmax: 100_000, ymax: 1000, wkid: 3857 } },
  shapes: {
    zoning: 'zone',
    zones: [
      { code: 'N', name: 'Nord', rings: [square(0, 10)] },
      { code: 'S', name: 'Sud', rings: [square(10, 10)] },
    ],
  },
  ...changes,
});
type Given = {
  maps?: SeenMap | null;
  entity?: EntityPlace | null;
  about?: Entity | null;
  /** Of the other maps, by block. */
  others?: Record<string, SeenMap>;
  period?: Period;
};
async function composed(
  blocks: Block[],
  { maps = seen(), entity = null, about = entity?.entity ?? null, others = {}, period }: Given = {},
  composer = compose,
) {
  const definition = definitionOf(...blocks);
  const input: ComposeInput = {
    definition: {
      ...definition,
      parameters: { ...definition.parameters, entity: about, ...(period && { period }) },
    },
    ...{ theme: DEFAULT_THEME, results: new Map(), timeZone: 'Europe/Berlin' },
    metadata: { author: 'Amber', date: '2026-01-15T09:00:00.000Z', revision: 1 },
    maps: new Map([...(maps ? [['m', maps] as const] : []), ...Object.entries(others)]),
    place: entity,
  };
  const composition = await composer(input, fakeMeasurer().measurer, null);
  computedDocumentSchema.parse(composition.document);
  const shown = composition.document.pages[0]?.blocks as ComputedBlock[];
  const of = (id: string) => shown.find((block) => block.id === id);
  return { ...composition, map: of('m'), decor: of('m-decor'), of };
}
const wordsIn = (node: SvgNode | string): string =>
  typeof node === 'string' ? node : node.children.map(wordsIn).join(' ');
const decorWords = (block: ComputedBlock | undefined) =>
  block?.content.kind === 'drawing' ? wordsIn(block.content.drawing) : null;
const textIn = (block: ComputedBlock | undefined) => {
  const { content } = block ?? {};
  const paragraphs =
    content?.kind === 'text' ? content.paragraphs : content?.kind === 'drawing' ? content.caption : [];
  return paragraphs.map(({ lines }) => lines.flatMap(({ runs }) => runs.map(({ text }) => text)).join(''));
};
const sources = (text: string): Block => {
  const block = textBlock('src', 'side', 0, text);
  return block.type === 'text' ? { ...block, role: 'sources' } : block;
};

test('a map leaves room for its legend, which is drawn in the document', async () => {
  const { map, decor, extents } = await composed([mapBlock(), sources('Relevé')]);
  expect(decorWords(decor)).toMatch(/km.*Quartiers/);
  expect(decor?.rect).toEqual({ x: 20, y: 40, width: 120, height: 100 });
  expect(map?.rect).toMatchObject({ x: 20, y: 40, width: 120 });
  expect(map?.rect.height).toBeLessThan(97);
  expect(map?.rect.height).toBeGreaterThan(60);
  // The legend is read in the alternative, after the words of the author, with the scale that is drawn.
  expect(map?.alt?.replace(/\s/g, ' ')).toMatch(
    /^Ateliers\. Carte\. Échelle : 1:500 000 environ\. .*Quartiers/,
  );
  expect(decor?.alt).toBeNull();
  // That of the web map.
  expect(extents.get('m')).toBeNull();
});
test('turned, the map and its legend turn around the same point', async () => {
  const rect = { x: 20, y: 40, width: 120, height: 100 };
  const { map, decor } = await composed([
    mapBlock({ placement: { mode: 'free', slot: null, density: null, rect, rotation: 180, z: 1 } }),
    sources('Relevé'),
  ]);
  expect(decor?.rotation).toBe(180);
  // Its top is now at the bottom of the block.
  expect((map?.rect.y ?? 0) + (map?.rect.height ?? 0)).toBeCloseTo(140);
});
test('the entity of the page frames the map, and is not written in the definition', async () => {
  const { extents, decor, map, definition } = await composed([mapBlock(), sources('Relevé')], {
    entity: place(),
  });
  // 100 km and 5 %, over 120 mm: 875,000, with two digits.
  expect(extents.get('m')).toEqual({ x: 50_000, y: 500, wkid: 3857, scale: 880_000 });
  expect(definition.pages[0]?.blocks[0]).toMatchObject({ extent: 'auto' });
  expect(map?.alt).toContain('Nord');
  // The locator: the neighbours, then the entity.
  expect(JSON.stringify(decor?.content)).toContain(DEFAULT_THEME.colors.primary);
  const chosen = { x: 1, y: 2, wkid: 3857, scale: 5000 };
  const moved = await composed([mapBlock({ extent: chosen }), sources('Relevé')], { entity: place() });
  expect(moved.map?.alt?.replace(/\s/g, ' ')).toContain('1:5 000 environ');
});
test('turned, the ground of an automatic map is still whole, and what the author framed does not move', async () => {
  const scaleOf = async (changes: Partial<BlockOf<'map'>>, entity?: EntityPlace) => {
    const { extents, map } = await composed([mapBlock(changes), sources('Relevé')], entity ? { entity } : {});
    return { asked: extents.get('m')?.scale, alt: map?.alt?.replace(/\s/g, ' '), rect: map?.rect as Rect };
  };
  // 100 km by 1 km, in 120 mm by less than 97.
  expect((await scaleOf({ rotation: 0 }, place())).asked).toBe(880_000);
  const turned = await scaleOf({ rotation: -90 }, place());
  expect((100_000 / (turned.asked ?? 0)) * 1000).toBeLessThan(turned.rect.height);
  expect((100_000 / (turned.asked ?? 0)) * 1000).toBeGreaterThan(turned.rect.height * 0.85);
  // That of the web map, 60 km by 10 km: the map frames itself, and the page says the same scale.
  const own = await scaleOf({ rotation: 90 });
  expect(own.asked).toBeUndefined();
  expect(own.alt).not.toContain('1:500 000 environ');
  const chosen = { x: 1, y: 2, wkid: 3857, scale: 5000 };
  expect((await scaleOf({ rotation: 90, extent: chosen }, place())).asked).toBe(5000);
});
test('until the place of the entity is known, the map waits; without it, it says so', async () => {
  const blocks = [mapBlock(), sources('Relevé')];
  expect((await composed(blocks, { about: NORTH })).extents.has('m')).toBe(false);
  // That of the entity before.
  const south = { level: 'zone', code: 'S' };
  expect((await composed(blocks, { entity: place(), about: south })).extents.has('m')).toBe(false);
  const failed = await composed(blocks, { entity: { entity: NORTH, status: 'failed' } });
  expect(failed.extents.get('m')).toBeNull();
  expect(failed.problems).toMatchObject([{ block: 'm', kind: 'error' }]);
  const nowhere = await composed(blocks, { entity: place({ area: null, shapes: null }) });
  expect(nowhere.problems).toMatchObject([{ block: 'm', kind: 'annotation' }]);
});
test('the credits of the maps end the sources, once each, whatever the author wrote', async () => {
  const maps = seen({ attributions: ['', 'Atelier du plan', ' Atelier du plan ', 'Relevé B'] });
  const cited = await composed([mapBlock(), sources('À la main')], { maps });
  expect(textIn(cited.of('src'))).toEqual(['À la main', 'Cartes : Atelier du plan ; Relevé B.']);
  expect(textIn(cited.decor)).toEqual([]);
  // The author does not see it as a text of theirs.
  expect(JSON.stringify(cited.definition)).not.toContain('Atelier du plan');
  // Without this block, under the map.
  const alone = await composed([mapBlock()], { maps });
  expect(textIn(alone.decor)).toEqual(['Cartes : Atelier du plan ; Relevé B.']);
  const bottom = (block?: ComputedBlock) => (block ? block.rect.y + block.rect.height : 0);
  expect(bottom(alone.map)).toBeLessThan(bottom(cited.map));
});
test('a layer that is refused, and a legend without room, are told', async () => {
  const layers = [
    layer('Zones', { problem: 'forbidden' }),
    // Not shown on the page.
    layer('Notes', { problem: 'missing', visible: false }),
    // A group, or tiles.
    layer('Fond', { geometry: null }),
  ];
  const refused = await composed([mapBlock(), sources('Relevé')], { maps: seen({ layers }) });
  expect(refused.problems).toMatchObject([
    { block: 'm', kind: 'map-source', detail: 'Vous n’avez pas accès à cette source : Zones.' },
  ]);
  expect(decorWords(refused.decor)).not.toMatch(/Zones|Notes|Fond/);
  const many = Array.from({ length: 60 }, (_, i) => layer(`Couche ${i}`));
  const long = await composed([mapBlock(), sources('Relevé')], { maps: seen({ layers: many }) });
  expect(long.problems).toMatchObject([{ block: 'm', kind: 'map-legend' }]);
});
test('a map that has not been seen yet is only its frame, and other pages do not change', async () => {
  const { map, decor, extents } = await composed([mapBlock(), freeBlock('f', 0, 0, 2)], { maps: null });
  expect(map?.rect).toEqual({ x: 20, y: 40, width: 120, height: 100 });
  expect(decor).toBeUndefined();
  expect(extents.get('m')).toBeNull();
});
test('a range of scales is that of the view, in a web map whose projection is a local one', async () => {
  const y = 6_250_000;
  const area = { xmin: 200_000, ymin: y, xmax: 300_000, ymax: y + 1000, wkid: 3857 };
  const layers = [layer('Près', { scales: { min: null, max: 700_000 } })];
  const home = { x: 650_000, y: 6_860_000, wkid: 2154, width: 60_000, height: 10_000, scale: null };
  const legendIn = async (wkid: number) => {
    const maps = seen({ layers, home: { ...home, wkid } });
    return decorWords(
      (await composed([mapBlock(), sources('Relevé')], { maps, entity: place({ area }) })).decor,
    );
  };
  // 1:880,000 in Web Mercator is 1:580,000 on the ground.
  expect(await legendIn(2154)).toContain('Près');
  expect(await legendIn(102100)).not.toContain('Près');
});
test('without room for the sources, the credits go under the map', async () => {
  const before = Array.from({ length: 15 }, (_, i) => textBlock(`t${i}`, 'side', i, 'x'));
  const last = { ...sources('Relevé'), placement: textBlock('last', 'side', 99, '').placement } as Block;
  const { layout, decor } = await composed([mapBlock(), ...before, last]);
  expect(layout.unplaced).toContain('src');
  expect(textIn(decor)).toEqual(['Cartes : Atelier du plan.']);
});
test('a locator that could not be read is told, wherever the author has put the map', async () => {
  const extent = { x: 1, y: 2, wkid: 3857, scale: 5000 };
  const chosen = [mapBlock({ extent }), sources('Relevé')];
  const told = [{ block: 'm', kind: 'annotation', detail: expect.stringContaining('localisation') }];
  const failed = await composed(chosen, { entity: { entity: NORTH, status: 'failed' } });
  expect(failed.problems).toMatchObject(told);
  // Its place alone was read.
  const alone = await composed([mapBlock(), sources('Relevé')], { entity: place({ shapes: null }) });
  expect(alone.problems).toMatchObject(told);
  // Nothing to read.
  const none = await composed(chosen, { entity: place({ area: null, shapes: null }) });
  expect(none.problems).toEqual([]);
});
test('without the file of the filters or of the locator, the map says so, and its filtered layer stays empty', async () => {
  const missing = () => {
    throw new Error('not loaded');
  };
  vi.resetModules();
  vi.doMock('@mapstudio/map/where', missing);
  vi.doMock('./locator.ts', missing);
  try {
    const { compose: again } = await import('./compose.ts');
    const filters = [{ field: 'CODE', test: { is: 'entity' as const } }];
    const maps = seen({ layers: [layer('Zones', DATED)] });
    const filtered = [mapBlock({ layers: [setting('Zones', { filters })] }), sources('Relevé')];
    const lost = await composed(filtered, { maps, entity: place() }, again);
    expect(lost.wheres.get('m')).toEqual({});
    expect(lost.problems).toMatchObject([
      { block: 'm', kind: 'error', detail: expect.stringContaining('chargées') },
      { block: 'm', kind: 'annotation', detail: expect.stringContaining('localisation') },
    ]);
    expect(decorWords(lost.decor)).toContain('Zones');
    // Neither filters nor locator: nothing is missing.
    const decor = { legend: 'below', scaleBar: true, north: true, locator: false } as const;
    const plain = await composed([mapBlock({ decor }), sources('Relevé')], { maps, entity: place() }, again);
    expect(plain.problems).toEqual([]);
  } finally {
    vi.doUnmock('@mapstudio/map/where');
    vi.doUnmock('./locator.ts');
    vi.resetModules();
  }
});
test('sizes and colours are told in the legend, and without their file the map says so', async () => {
  const stops = [
    { value: 0, color: [255, 255, 255, 255] },
    { value: 80, color: [200, 30, 30, 255] },
  ];
  const renderer = { type: 'simple', symbol, visualVariables: [{ type: 'colorInfo', field: 'rate', stops }] };
  const maps = seen({ layers: [layer('Zones', {}, renderer), layer('Quartiers')] });
  const blocks = [mapBlock(), sources('Relevé')];
  const told = await composed(blocks, { maps, entity: place() });
  expect(told.problems).toEqual([]);
  expect(decorWords(told.decor)).toContain('80 ou plus');
  vi.resetModules();
  vi.doMock('./ramps.ts', () => {
    throw new Error('not loaded');
  });
  try {
    const { compose: again } = await import('./compose.ts');
    const lost = await composed(blocks, { maps, entity: place() }, again);
    expect(lost.problems).toMatchObject([
      { block: 'm', kind: 'error', detail: expect.stringContaining('chargées') },
    ]);
    expect(decorWords(lost.decor)).toMatch(/non repris/);
    // Neither sizes nor colours: nothing is missing.
    expect((await composed(blocks, { entity: place() }, again)).problems).toEqual([]);
  } finally {
    vi.doUnmock('./ramps.ts');
    vi.resetModules();
  }
});
const OLD = { legend: 'none', scaleBar: false, north: false, locator: false } as const;
const EXTENT = { x: 0, y: 0, wkid: 3857, scale: 500_000 };
const ZONES = 'https://maps.example/rest/services/Zones/FeatureServer/0';
const DATED = {
  url: ZONES,
  fields: [
    { name: 'code', alias: 'Code', kind: 'text' },
    { name: 'made', alias: 'Made', kind: 'date' },
  ],
} as unknown as Partial<LayerFacts>;
const setting = (key: string, changes: Partial<LayerSetting> = {}, url: string | null = ZONES) => ({
  ...neutralLayer(key, url),
  ...changes,
});

test('an older map has nothing around it, but its credits, which nobody can take away', async () => {
  const { map, decor } = await composed([mapBlock({ decor: OLD })]);
  expect(textIn(decor)).toEqual(['Cartes : Atelier du plan.']);
  expect(decorWords(decor)).toBe('');
  const dressed = await composed([mapBlock()]);
  expect(map?.rect.height).toBeGreaterThan(dressed.map?.rect.height ?? Infinity);
  const cited = await composed([mapBlock({ decor: OLD }), sources('Relevé')]);
  expect(cited.decor).toBeUndefined();
  expect(textIn(cited.of('src'))).toContain('Cartes : Atelier du plan.');
  // Nothing is said of what was not asked.
  const failed = { entity: NORTH, status: 'failed' } as const;
  const alone = await composed([mapBlock({ decor: OLD, extent: EXTENT })], { entity: failed });
  expect(alone.problems).toEqual([]);
});
test('a map turned on its ground has its north, and says so', async () => {
  const { map, decor } = await composed([mapBlock({ decor: OLD, rotation: 90 }), sources('Relevé')]);
  expect(map?.alt).toContain('Nord à droite');
  expect(decorWords(decor)).toContain('N');
});
test('the settings of the layers make the legend, and say what is missing', async () => {
  const layers = [
    layer('Zones', DATED),
    layer('Points', { url: ZONES, problem: 'missing' }),
    layer('Ailleurs', { url: 'https://maps.example/rest/services/Other/FeatureServer/1' }),
  ];
  const told = await composed(
    [
      mapBlock({
        layers: [
          setting('Zones', { visible: false }),
          setting('Points', { visible: false }),
          // Of another address: it does nothing.
          setting('Ailleurs', { visible: false }),
        ],
      }),
      sources('Relevé'),
    ],
    { maps: seen({ layers }) },
  );
  expect(decorWords(told.decor)).toContain('Ailleurs');
  expect(decorWords(told.decor)).not.toMatch(/Zones|Points/);
  expect(told.problems).toEqual([]);
  // Hidden in the web map, shown by its setting.
  const back = await composed(
    [mapBlock({ layers: [setting('Zones', { visible: true })] }), sources('Relevé')],
    {
      maps: seen({ layers: [layer('Zones', { ...DATED, visible: false })] }),
    },
  );
  expect(decorWords(back.decor)).toContain('Zones');
});

test('a layer whose group is hidden is not in the legend', async () => {
  const layers = [
    layer('Groupe', { geometry: null }),
    layer('Zones', { ...DATED, group: 'Groupe', isOn: true }),
  ];
  const wordsWith = async (visible: boolean | null) =>
    decorWords(
      (
        await composed([mapBlock({ layers: [setting('Groupe', { visible }, null)] }), sources('Relevé')], {
          maps: seen({ layers }),
        })
      ).decor,
    );
  expect(await wordsWith(null)).toContain('Zones');
  expect(await wordsWith(false)).not.toContain('Zones');
});
test('a legend tells what is at the limit of its scales, wherever the map is', async () => {
  const symbol = { type: 'picture', columns: 1, rows: 1, pixels: '/wAA/w==', outline: '' };
  const wrong: unknown[] = [];
  // Not random twice: a failure can be tried again.
  let seed = 7;
  const random = (from: number, to: number) => {
    seed = (seed * 16_807) % 2_147_483_647;
    return from + ((to - from) * seed) / 2_147_483_647;
  };
  for (let i = 0; i < 200; i++) {
    const scale = Math.round(random(500, 2_000_000));
    const extent = { x: 0, y: random(-8e6, 8e6), wkid: 3857, scale };
    for (const [beside, isTold] of [
      [1, true],
      [1.0001, true],
      [0.9999, false],
    ] as const) {
      const [max, min] = [scale * beside, scale / beside];
      for (const scales of [{ max }, { min }]) {
        const own = layer('Zones', {}, { type: 'simple', symbol: { ...symbol, scales } });
        const whole = layer('Zones', { scales: { min: null, max: null, ...scales } });
        for (const one of [own, whole]) {
          const { decor } = await composed([mapBlock({ extent })], { maps: seen({ layers: [one] }) });
          if (Boolean(decorWords(decor)?.includes('Zones')) !== isTold) wrong.push([extent, scales]);
        }
      }
    }
  }
  expect(wrong).toEqual([]);
});
test('a symbol that the SDK drew is a picture in the document', async () => {
  const symbol = { type: 'picture', columns: 1, rows: 1, pixels: '/wAA/w==', outline: '' };
  const maps = seen({ layers: [{ ...layer('Zones'), original: { type: 'simple', symbol } }] });
  const { decor } = await composed([mapBlock({})], { maps });
  expect(JSON.stringify(decor?.content)).toContain('"tag":"image"');
  expect(decorWords(decor)).toContain('Zones');
});
test('the filters follow the page, and one that cannot be written leaves its layer empty, and says so', async () => {
  const filters = [
    { field: 'CODE', test: { is: 'entity' as const } },
    { field: 'made', test: { is: 'period' as const, period: null } },
  ];
  const maps = seen({ layers: [layer('Zones', DATED)] });
  const block = mapBlock({ layers: [setting('Zones', { filters })] });
  const period = { kind: 'between', from: '2025-01-01', to: '2025-12-31' } as const;
  const { wheres, map } = await composed([block, sources('Relevé')], { maps, entity: place(), period });
  expect(wheres.get('m')).toEqual({
    Zones:
      "(code = 'N') AND (made >= TIMESTAMP '2025-01-01 00:00:00' AND made < TIMESTAMP '2026-01-01 00:00:00')",
  });
  expect(map?.alt).toContain('Période : année 2025.');
  const gone = mapBlock({
    layers: [setting('Zones', { filters: [{ ...filters[0], field: 'gone' }] as never })],
  });
  const lost = await composed([gone, sources('Relevé')], { maps, entity: place() });
  expect(lost.wheres.get('m')).toEqual({});
  expect(lost.problems).toMatchObject([
    { block: 'm', kind: 'map-fields', detail: expect.stringContaining('Zones') },
  ]);
  // Not open yet: its fields are not known.
  const early = await composed([gone, sources('Relevé')], { maps: null });
  expect([early.wheres.get('m'), early.problems]).toEqual([{}, []]);
});
test('a linked map takes the extent of the other one, and keeps its filters', async () => {
  const rect = { x: 150, y: 40, width: 60, height: 50 };
  const linked = mapBlock({
    ...{ id: 'n', link: { block: 'm', as: 'same' }, extent: { ...EXTENT, x: 9 } },
    placement: { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 2 },
  });
  const others = { n: seen({ home: null }) };
  // Before the other one in the page, too.
  for (const blocks of [
    [mapBlock(), linked],
    [linked, mapBlock()],
  ]) {
    const { extents } = await composed([...blocks, sources('Relevé')], { others, entity: place() });
    expect(extents.get('n')).toEqual(extents.get('m'));
    expect(extents.get('n')?.scale).toBe(880_000);
    const chosen = blocks.map((block) => (block.id === 'm' ? mapBlock({ extent: EXTENT }) : block));
    expect((await composed([...chosen, sources('Relevé')], { others })).extents.get('n')).toEqual(EXTENT);
  }
  // That of the web map of the other one, as soon as it says it.
  const home = await composed([mapBlock(), linked, sources('Relevé')], { others });
  expect(home.extents.get('n')).toMatchObject({ x: 0, y: 0, wkid: 3857 });
});
test('a linked map that cuts what the other one holds says so, and stays where it is', async () => {
  const told = async (
    changes: { rotation?: number; width?: number },
    main = mapBlock(),
    entity = place(),
  ) => {
    const { rotation = 0, width = 120 } = changes;
    const linked = mapBlock({
      ...{ id: 'n', link: { block: 'm', as: 'same' }, rotation },
      placement: {
        ...{ mode: 'free', slot: null, density: null, rotation: 0, z: 2 },
        rect: { x: 20, y: 150, width, height: 100 },
      },
    });
    const others = { n: seen() };
    const { problems, extents } = await composed([main, linked, sources('Relevé')], { others, entity });
    expect(extents.get('n')).toMatchObject({
      x: expect.any(Number),
      scale: extents.get('m')?.scale ?? 500_000,
    });
    return problems.map(({ block, kind, detail }) => [block, kind, detail]);
  };
  const cut = [['n', 'annotation', expect.stringMatching(/agrandissez.*rotation.*retirez le lien/i)]];
  expect(await told({})).toEqual([]);
  expect(await told({ rotation: 180 })).toEqual([]);
  expect(await told({ rotation: 90 })).toEqual(cut);
  expect(await told({ width: 60 })).toEqual(cut);
  // Both turned: the first one is then drawn from farther.
  expect(await told({ rotation: 90 }, mapBlock({ rotation: 90 }))).toEqual([]);
  // Without an entity, that of the web map: 60 km by 10 km.
  expect(await told({ width: 60 }, mapBlock(), null as never)).toEqual(cut);
  // The author framed the first one: closer than the entity, beside its middle, then around it all.
  const framed = (x: number, scale: number) => mapBlock({ extent: { x, y: 500, wkid: 3857, scale } });
  expect(await told({ width: 60 }, framed(50_000, 100_000))).toEqual([]);
  expect(await told({ width: 100 }, framed(60_000, 1_000_000))).toEqual(cut);
  expect(await told({ width: 100 }, framed(50_000, 1_000_000))).toEqual([]);
});
test('a map shows where its inset is', async () => {
  const inset = mapBlock({
    ...{ id: 'n', link: { block: 'm', as: 'inset' }, decor: OLD, extent: { ...EXTENT, scale: 100_000 } },
    placement: {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 150, y: 40, width: 60, height: 50 },
      rotation: 0,
      z: 2,
    },
  });
  const main = mapBlock({ extent: EXTENT, decor: OLD });
  const { decor, extents } = await composed([main, inset, sources('Relevé')], { others: { n: seen() } });
  expect(JSON.stringify(decor?.content)).toContain(DEFAULT_THEME.colors.accent);
  expect(extents.get('n')?.scale).toBe(100_000);
  expect((await composed([main, sources('Relevé')])).decor).toBeUndefined();
});
test('an inset in another projection has no frame, and the map says so', async () => {
  const inset = (wkid: number) =>
    mapBlock({
      ...{ id: 'n', link: { block: 'm', as: 'inset' }, decor: OLD, extent: { ...EXTENT, wkid } },
      placement: {
        mode: 'free',
        slot: null,
        density: null,
        rect: { x: 150, y: 40, width: 60, height: 50 },
        rotation: 0,
        z: 2,
      },
    });
  const told = async (wkid: number) =>
    (
      await composed([mapBlock({ extent: EXTENT, decor: OLD }), inset(wkid), sources('Relevé')], {
        others: { n: seen() },
      })
    ).problems;
  expect(await told(2154)).toMatchObject([
    { block: 'm', kind: 'annotation', detail: expect.stringContaining('projection') },
  ]);
  // The same one, under its older number.
  expect(await told(102100)).toEqual([]);
});
test('a filter on a layer that cannot be filtered is told as such: the layer is still drawn', async () => {
  const filters = [{ field: 'made', test: { is: 'period' as const, period: null } }];
  const told = async (changes: Partial<LayerFacts>, visible: boolean | null = null) =>
    composed([mapBlock({ layers: [setting('Zones', { filters, visible })] }), sources('Relevé')], {
      maps: seen({ layers: [layer('Zones', { ...DATED, ...changes })] }),
    });
  for (const facts of [{ geometry: null, fields: [] }, { isFiltered: false }]) {
    const { problems, wheres } = await told(facts);
    expect(problems).toMatchObject([
      { block: 'm', kind: 'map-fields', detail: expect.stringContaining('affichée en entier') },
    ]);
    expect(wheres.get('m')).toEqual({});
    expect((await told(facts, false)).problems).toEqual([]);
  }
  expect((await told({ isFiltered: true })).problems).toEqual([]);
});
