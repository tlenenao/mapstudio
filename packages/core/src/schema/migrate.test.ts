import { expect, test } from 'vitest';
import { neutralLayer, newMapBlock } from '../style/index.ts';
import {
  type Block,
  type BlockOf,
  type DataRequest,
  type Definition,
  type DefinitionError,
  dataPointSchema,
  dataResultSchema,
  type Indicator,
  migrate,
  neutralOptions,
  neutralRequest,
  newDefinition,
  parseDefinition,
  type Renderer,
  rename,
  SCHEMA_VERSION,
  withinLimits,
} from './index.ts';
import { ownData } from './testing/own.ts';
import { TWO_TABLES, VERSION_1, version1 } from './testing/version-1.ts';
import { VERSION_4 } from './testing/version-4.ts';

const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const base = (id: string) => ({ id, mode: 'locked' as const, alt: null, placement });
const now = (id: string) => ({ ...base(id), group: null });
/** What version 5 adds to the options of a chart. */
const OF_5 = { axis: { from: null, to: null, title: null }, labels: 'auto' };
const REPAIRS = { indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' } as const;
const refusal = (input: unknown): string[] => {
  try {
    parseDefinition(input);
  } catch (error) {
    // Anything else, such as a `TypeError` of the migration, would take the page or the service down.
    expect((error as DefinitionError).name).toBe('DefinitionError');
    return (error as DefinitionError).issues.map(({ path }) => path);
  }
  throw new Error('accepted');
};

test('a definition of version 1 becomes the same page in the current version', () => {
  const before = version1(
    {
      ...{ ...base('a'), type: 'chart', kind: 'bar', title: 'Zones' },
      data: { ...REPAIRS, groupBy: { kind: 'dimension', dimension: 'zone', limit: 8 } },
    },
    {
      ...{ ...base('b'), type: 'table', title: 'Prix', columns: [{ name: 'Lot', kind: 'text' }] },
      ...{ rows: [['A']], source: 'Atelier', date: '2026-01-31' },
    },
  );
  const after = parseDefinition(before);
  expect(after.schemaVersion).toBe(5);
  expect(after.pages[0]?.grid).toBeNull();
  expect(after.pages[0]?.blocks[0]).toEqual({
    ...{ ...now('a'), type: 'chart', kind: 'bar', title: 'Zones' },
    data: {
      from: 'catalogue',
      request: {
        ...{ ...REPAIRS, groupBy: { kind: 'dimension', dimension: 'zone', limit: 8 } },
        ...{ splitBy: null, with: [], reference: null, normaliseBy: null, spread: false, filter: null },
      },
    },
    options: { highlight: null, annotations: [], target: null, multiples: false, icon: null, ...OF_5 },
  });
  expect(after.pages[0]?.blocks[1]).toEqual({
    ...{ ...now('b'), type: 'table', title: 'Prix' },
    data: { from: 'table', table: 'b', columns: [0] },
    decor: { bars: false, arrows: false, heat: false, sparkline: false },
  });
  expect(after.tables).toEqual([
    {
      ...{ id: 'b', name: 'Prix', columns: [{ name: 'Lot', kind: 'text' }], rows: [['A']] },
      ...{ source: 'Atelier', date: '2026-01-31' },
    },
  ]);
  expect(after.mentions).toEqual({ licence: 'default', note: null });
});
test('the other blocks of version 1 keep what they said', () => {
  const after = parseDefinition(VERSION_1['every-type']);
  const by = Object.fromEntries((after.pages[0]?.blocks ?? []).map((block) => [block.id, block]));
  expect(by['kpi-1']).toMatchObject({ kind: 'figure', target: null, label: 'Réparations' });
  expect(by['kpi-1']).toMatchObject({
    data: { request: { compare: 'previous-year', period: { kind: 'last-months', count: 12 } } },
  });
  expect(by['pictogram-1']).toMatchObject({ icon: 'wrench', tint: 'text' });
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  expect(by['image-1']).toMatchObject({ asset: 'photo-1', crop: whole, tone: 'original' });
  expect(by['shape-1']).toMatchObject({ shape: 'rectangle', paint: { kind: 'solid', color: '#1f5a96' } });
  expect(by['shape-2']).toMatchObject({ shape: 'line', paint: { kind: 'solid', color: null } });
  const untitled = parseDefinition(VERSION_1.settings);
  expect(untitled.tables.map(({ name }) => name)).toEqual(['Tableau']);
  expect(untitled.pages[0]?.blocks[0]).toMatchObject({ title: null });
});
test('two tables of version 1 stay two, an empty title needs a name, and an icon loses its whole version', () => {
  const after = parseDefinition(TWO_TABLES);
  expect(after.tables).toMatchObject([
    { id: 'prices', name: 'Tableau', columns: [{ name: 'prices' }], rows: [['prices']] },
    { id: 'delays', name: 'Délais', columns: [{ name: 'delays' }], rows: [['delays']] },
  ]);
  expect(after.pages[0]?.blocks).toMatchObject([
    { title: '', data: { table: 'prices' } },
    { title: 'Délais', data: { table: 'delays' } },
    { icon: 'wrench' },
  ]);
});
test.each(Object.entries(VERSION_1))('%s of version 1 loses nothing, and is read once', (_, saved) => {
  const copy = structuredClone(saved);
  const after = parseDefinition(saved);
  expect(saved).toEqual(copy);
  expect(parseDefinition(after)).toEqual(after);
  expect(parseDefinition(JSON.parse(JSON.stringify(after)))).toEqual(after);
  const { pages, schemaVersion: _version, ...rest } = saved;
  expect(after).toMatchObject(rest);
  const own = (block: object) => {
    const { id, type, mode, alt, placement } = block as Block;
    const free = placement.mode === 'free' && { slot: null, density: null };
    return { id, type, mode, alt, placement: { ...free, ...placement } };
  };
  expect(after.pages[0]?.blocks.map(own)).toEqual(pages[0].blocks.map(own));
  const texts = (blocks: readonly object[]) => blocks.filter((block) => own(block).type === 'text');
  expect(texts(after.pages[0]?.blocks ?? [])).toEqual(
    texts(pages[0].blocks).map((block) => ({ ...block, ...own(block), group: null })),
  );
});
test('a malformed definition of version 1 is refused with its place, never with a crash', () => {
  const page = (...blocks: unknown[]) => version1(...(blocks as never[]));
  expect(refusal({ schemaVersion: 1 })).toContain('/pages');
  expect(refusal({ ...VERSION_1.empty, pages: 'x' })).toEqual(['/pages']);
  expect(refusal({ ...VERSION_1.empty, pages: [null] })).toEqual(['/pages/0']);
  expect(refusal({ ...VERSION_1.empty, pages: [{ id: 'p', blocks: null }] })).toEqual(['/pages/0/blocks']);
  expect(refusal(page(null))).toEqual(['/pages/0/blocks/0']);
  expect(refusal(page([], 'x'))).toEqual(['/pages/0/blocks/0', '/pages/0/blocks/1']);
  for (const type of ['kpi', 'chart', 'table', 'pictogram', 'image', 'shape'])
    expect(refusal(page({ ...base('a'), type }))[0], type).toMatch(/^\/(pages\/0\/blocks\/0|tables\/0)\//);
  // What version 1 refused is still refused, not dropped on the way.
  const extra = { ...VERSION_1.editor.pages[0].blocks[2], token: 'x' };
  expect(refusal(page(extra))).toEqual(['/pages/0/blocks/0']);
  const table = { ...VERSION_1.settings.pages[0].blocks[0], token: 'x' };
  expect(refusal(page(table))).toEqual(['/pages/0/blocks/0']);
});
test('a more recent definition is named as such', () => {
  expect(SCHEMA_VERSION).toBe(5);
  expect(() => migrate({ ...VERSION_1.empty, schemaVersion: 6 })).toThrow('definition too-recent');
});

const WEBMAP = '0123456789abcdef0123456789abcdef';
/** As the application of version 2 stored it. */
const version2 = (...blocks: object[]) => ({
  ...(migrate(VERSION_1.empty, undefined, 2) as object),
  pages: [{ id: 'p', blocks }],
});
const oldMap = (changes: object = {}) => ({
  ...{ ...base('m'), type: 'map', webmap: WEBMAP, style: null, extent: 'auto' },
  ...changes,
});
test('a map of version 2 becomes a map of version 3 that shows the same thing', () => {
  const [block] = parseDefinition(version2(oldMap())).pages[0]?.blocks ?? [];
  expect(block).toEqual({
    ...{ ...now('m'), type: 'map', webmap: WEBMAP, extent: 'auto' },
    ...{ rotation: 0, projection: 'web-map', link: null },
    // Version 2 always drew the background of the web map.
    basemap: { source: { from: 'web-map' }, opacity: 1, grey: false },
    layers: [],
    // Nor anything around it, as a new map has.
    decor: { legend: 'none', scaleBar: false, north: false, locator: false },
  });
  expect(newMapBlock('n', placement).decor).toMatchObject({ legend: 'below', scaleBar: true });
});
test('a blank map of version 2 keeps the background of the organisation, and a moved one its place', () => {
  const extent = { x: 1.5, y: -2, wkid: 3857, scale: 25_000 };
  const maps = version2(oldMap({ webmap: null }), oldMap({ id: 'n', style: 'plain@1', extent }));
  const [blank, moved] = parseDefinition(maps).pages[0]?.blocks ?? [];
  expect(blank).toMatchObject({ webmap: null, basemap: { source: { from: 'default' } } });
  expect(moved).toMatchObject({ webmap: WEBMAP, extent });
  expect(moved).not.toHaveProperty('style');
});
test.each(Object.entries(VERSION_1))('%s, once in version 2, changes only its maps', (_, saved) => {
  const before = migrate(saved, undefined, 2) as Definition;
  const copy = structuredClone(before);
  const after = parseDefinition(before);
  expect(before).toEqual(copy);
  const others = ({ pages, ...rest }: Definition) => ({
    ...{ ...rest, schemaVersion: 5 },
    blocks: pages[0]?.blocks.filter(({ type }) => type !== 'map'),
  });
  expect(others(after)).toMatchObject(others(before));
  expect(after.pages[0]?.blocks.map(({ id }) => id)).toEqual(before.pages[0]?.blocks.map(({ id }) => id));
  expect(parseDefinition(after)).toEqual(after);
});
test.each(Object.entries(VERSION_1))('%s, once in version 3, changes only its number', (_, saved) => {
  const before = migrate(saved, undefined, 3) as Definition;
  expect(migrate(before, undefined, 4)).toEqual({ ...before, schemaVersion: 4 });
});
test('a definition of version 4 gains neutral values, and nothing else', () => {
  const copy = structuredClone(VERSION_4);
  const after = parseDefinition(VERSION_4);
  expect(VERSION_4).toEqual(copy);
  expect(after).toMatchObject({ ...VERSION_4, schemaVersion: 5 });
  // Taken away one by one, what was added leaves the old definition.
  const taken = structuredClone(after) as unknown as {
    schemaVersion: number;
    pages: { grid?: unknown; blocks: Record<string, unknown>[] }[];
  };
  taken.schemaVersion = 4;
  for (const page of taken.pages) {
    expect(page.grid).toBeNull();
    delete page.grid;
    for (const block of page.blocks) {
      expect(block.group).toBeNull();
      delete block.group;
      const place = block.placement as Record<string, unknown>;
      if (place.mode === 'free') {
        const { slot, density, ...older } = place;
        expect({ slot, density }).toEqual({ slot: null, density: null });
        block.placement = older;
      }
      const { request } = (block.data ?? {}) as { request?: { filter?: unknown } };
      if (request) {
        expect(request.filter).toBeNull();
        delete request.filter;
      }
      if (block.type !== 'chart') continue;
      const { axis, labels, ...options } = block.options as Record<string, unknown>;
      expect({ axis, labels }).toEqual(OF_5);
      block.options = options;
    }
  }
  expect(taken).toEqual(VERSION_4);
});
test('a definition of version 4 with what it could not say loses none of it', () => {
  const [{ blocks }] = VERSION_4.pages as [(typeof VERSION_4.pages)[number]];
  const having = (more: object) => ({
    ...VERSION_4,
    pages: [{ id: 'p', blocks: [{ ...blocks[0], ...more }] }],
  });
  expect(parseDefinition(having({ group: 'g' })).pages[0]?.blocks[0]?.group).toBe('g');
  const free = { mode: 'free', rect: { x: 1, y: 2, width: 3, height: 4 }, rotation: 0, z: 0, slot: 'hero' };
  expect(parseDefinition(having({ placement: free })).pages[0]?.blocks[0]?.placement).toEqual({
    ...{ ...free, density: null },
  });
  expect(refusal(having({ placement: { ...free, slot: 'top' } }))).toEqual([
    '/pages/0/blocks/0/placement/slot',
  ]);
  expect(refusal(having({ token: 'x' }))).toEqual(['/pages/0/blocks/0']);
});
test('a malformed definition of version 4 is refused with its place, never with a crash', () => {
  const page = (...blocks: unknown[]) => ({ ...VERSION_4, pages: [{ id: 'p', blocks }] });
  expect(refusal({ schemaVersion: 4 })).toContain('/pages');
  expect(refusal({ ...VERSION_4, pages: [null] })).toEqual(['/pages/0']);
  expect(refusal(page(null, []))).toEqual(['/pages/0/blocks/0', '/pages/0/blocks/1']);
  const broken = { ...base('a'), type: 'chart', kind: 'bar', title: null };
  expect(refusal(page({ ...broken, data: null, options: 5 }))).toEqual(
    expect.arrayContaining(['/pages/0/blocks/0/data', '/pages/0/blocks/0/options']),
  );
  expect(refusal(page({ ...broken, data: { from: 'catalogue', request: 'x' }, options: {} }))).toContain(
    '/pages/0/blocks/0/data/request',
  );
});
test('a malformed map of version 2 is refused with its place, never with a crash', () => {
  expect(refusal({ schemaVersion: 2 })).toContain('/pages');
  expect(refusal(version2(oldMap({ webmap: 5 })))).toEqual(['/pages/0/blocks/0/webmap']);
  expect(refusal(version2(oldMap({ extent: undefined })))).toEqual(['/pages/0/blocks/0/extent']);
  expect(refusal(version2(oldMap({ token: 'x' })))).toEqual(['/pages/0/blocks/0']);
});

const chart = (data: BlockOf<'chart'>['data']): BlockOf<'chart'> => ({
  ...{ ...now('c'), type: 'chart', kind: 'bar', title: null },
  ...{ data, options: neutralOptions() },
});
const asked = (changes: Partial<DataRequest>) =>
  chart({ from: 'catalogue', request: { ...neutralRequest(), ...REPAIRS, ...changes } });
type Table = Definition['tables'][number];
const table = (id: string, changes: Partial<Table> = {}): Table => ({
  ...{ id, name: 'Prix', rows: [], source: 'Atelier', date: '2026-01-31' },
  columns: ['Lot', 'Prix', 'Avant'].map((name, i) => ({ name, kind: i ? 'number' : 'text' })),
  ...changes,
});
const holding = (tables: Table[], ...blocks: Block[]) => ({
  ...{ ...newDefinition('p'), tables },
  pages: [{ id: 'p', grid: null, blocks }],
});
const typed = { from: 'table', table: 't', label: 0, value: 1, previous: null, with: [] } as const;

test('a second grouping needs a first one, and no spread', () => {
  const splitBy = { kind: 'time', unit: 'year' } as const;
  const groupBy = { kind: 'dimension', dimension: 'zone', limit: 8 } as const;
  expect(() => parseDefinition(holding([], asked({ groupBy, splitBy })))).not.toThrow();
  const at = ['/pages/0/blocks/0/data/request'];
  expect(refusal(holding([], asked({ splitBy })))).toEqual(at);
  expect(refusal(holding([], asked({ groupBy, splitBy, spread: true })))).toEqual(at);
});
const map = (id: string, changes: Partial<BlockOf<'map'>> = {}): BlockOf<'map'> => ({
  ...newMapBlock(id, placement),
  ...changes,
});
test('a new map is one, and no two share a part', () => {
  const [a, b] = [map('a'), map('b')];
  expect(parseDefinition(holding([], a, b)).pages[0]?.blocks).toEqual([a, b]);
  expect(a.basemap.source).not.toBe(b.basemap.source);
});
test('a map is linked to another map of the page, that is linked to none', () => {
  const to = (block: string) => ({ link: { block, as: 'same' as const } });
  const linked = (...blocks: Block[]) => holding([], ...blocks);
  expect(() => parseDefinition(linked(map('a', to('b')), map('b'), map('c', to('b'))))).not.toThrow();
  const at = ['/pages/0/blocks/0/link/block'];
  expect(refusal(linked(map('a', to('gone'))))).toEqual(at);
  expect(refusal(linked(map('a', to('a')), map('b')))).toEqual(at);
  expect(refusal(linked(map('a', to('q')), { ...now('q'), type: 'qr', url: 'https://a.example' }))).toEqual(
    at,
  );
  expect(refusal(linked(map('a', to('b')), map('b', to('c')), map('c')))).toEqual(at);
  expect(refusal(linked(map('a', to('b')), map('b', to('a'))))).toEqual([
    ...at,
    '/pages/0/blocks/1/link/block',
  ]);
});
test('an extent of version 2 that no map can show becomes automatic, and the map still opens', () => {
  const at = (x: number, y: number) => ({ x, y, wkid: 3857, scale: 25_000 });
  const extents = [at(2e9, 0), at(0, -2e9), at(1e9, -1e9)];
  const maps = extents.map((extent, i) => oldMap({ id: `m${i}`, extent }));
  const blocks = parseDefinition(version2(...maps)).pages[0]?.blocks as BlockOf<'map'>[];
  expect(blocks.map(({ extent }) => extent)).toEqual(['auto', 'auto', extents[2]]);
});
test('what an older version held within its limits still opens, and is still read once migrated', () => {
  const maps = Array.from({ length: 200 }, (_, i) => oldMap({ id: `m${i}` }));
  const old = version2(...maps);
  const columns = Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, kind: 'number' }));
  const rows = (count: number) => Array.from({ length: count }, () => Array(20).fill(1));
  const tables = (last: number) =>
    [500, 500, 500, 500, last].map((count, i) => ({
      ...{ id: `t${i}`, name: 'T', source: 's', date: '2026-01-31' },
      ...{ columns, rows: rows(count) },
    }));
  let last = 500;
  while (last > 0 && !withinLimits({ ...old, tables: tables(last) })) last--;
  const full = { ...old, tables: tables(last) };
  // Not one row more: it is at the limit.
  expect(last).toBeGreaterThan(0);
  expect(withinLimits({ ...old, tables: tables(last + 1) })).toBe(false);
  const after = parseDefinition(full);
  expect(withinLimits(after)).toBe(false);
  expect(parseDefinition(after)).toEqual(after);
});
test('the largest definition of version 4 still opens in the next one', () => {
  const chart = VERSION_4.pages[0]?.blocks.find(({ type }) => type === 'chart');
  const blocks = Array.from({ length: 200 }, (_, i) => ({ ...chart, id: `c${i}` }));
  const columns = Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, kind: 'number' }));
  const holding = (last: number) => ({
    ...VERSION_4,
    pages: [{ id: 'p', blocks }],
    tables: [500, 500, 500, 500, last].map((count, i) => ({
      ...{ id: `t${i}`, name: 'T', source: 's', date: '2026-01-31', columns },
      rows: Array.from({ length: count }, () => Array(20).fill(1)),
    })),
  });
  // The limit of version 4.
  let last = 500;
  while (last > 0 && !withinLimits(holding(last), 55_000)) last--;
  expect(last).toBeGreaterThan(0);
  const after = parseDefinition(holding(last));
  expect(parseDefinition(after)).toEqual(after);
});
test('an infographic of version 2 with more maps than the editor allows is still read', () => {
  const maps = Array.from({ length: 6 }, (_, i) => oldMap({ id: `m${i}` }));
  expect(parseDefinition(version2(...maps)).pages[0]?.blocks).toHaveLength(6);
});
test('a layer of a map: one for each key, and an address without a secret', () => {
  const layer = (key: string, url = 'https://maps.example/rest/services/Zones/FeatureServer/0') =>
    neutralLayer(key, url);
  const at = '/pages/0/blocks/0/layers';
  const having = (...layers: BlockOf<'map'>['layers']) => holding([], map('a', { layers }));
  expect(() => parseDefinition(having(layer('a'), layer('b')))).not.toThrow();
  expect(refusal(having(layer('a'), layer('a')))).toEqual([`${at}/1/key`]);
  for (const url of [
    'http://maps.example/rest/services/Zones/FeatureServer/0',
    'https://maps.example/rest/services/Zones/FeatureServer/0?token=x',
    'https://user:secret@maps.example/rest/services/Zones/FeatureServer/0',
  ])
    expect(refusal(having(layer('a', url))), url).toEqual([`${at}/0/url`]);
});
test('the drawings of the layers are not too long together, and the first one too many is named', () => {
  const renderer = (): Renderer => ({
    ...{ type: 'uniqueValue', field1: 'kind' },
    uniqueValueInfos: Array.from({ length: 50 }, (_, i) => ({
      ...{ value: `${i}`.padEnd(500, 'a'), label: 'b'.repeat(200), description: 'c'.repeat(1000) },
      symbol: { type: 'esriSMS', style: 'esriSMSCircle', color: null, size: 4 },
    })),
  });
  const layers = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...neutralLayer(`l${i}`, `https://maps.example/rest/services/Zones/FeatureServer/${i}`),
      style: { from: null, spec: null, renderer: renderer(), edited: false },
    }));
  expect(() => parseDefinition(holding([], map('a', { layers: layers(2) })))).not.toThrow();
  expect(refusal(holding([], map('a', { layers: layers(2) }), map('b', { layers: layers(1) })))).toEqual([
    '/pages/0/blocks/1/layers/0/style/renderer',
  ]);
});
test('typed tables: ten, 300,000 characters, one identifier each', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, i) => table(`t${i}`));
  expect(() => parseDefinition(holding(ids(10)))).not.toThrow();
  expect(refusal(holding(ids(11)))).toEqual(['/tables']);
  expect(refusal(holding([table('t'), table('t')]))).toEqual(['/tables/1/id']);
  const columns = [{ name: 'Lot', kind: 'text' as const }];
  const cells = (count: number) => Array.from({ length: count }, () => ['a'.repeat(500)]);
  const half = table('a', { columns, rows: cells(300) });
  expect(() => parseDefinition(holding([half, { ...half, id: 'b' }]))).not.toThrow();
  const more = [half, { ...half, id: 'b' }, table('c', { columns, rows: [['a']] })];
  expect(refusal(holding(more))).toEqual(['/tables']);
});
test('a block names a typed table that exists, and columns that it has', () => {
  const at = '/pages/0/blocks/0/data';
  const has = [table('t')];
  expect(() => parseDefinition(holding(has, chart({ ...typed, previous: 2, with: [1] })))).not.toThrow();
  expect(refusal(holding([], chart({ ...typed, with: [] })))).toEqual([`${at}/table`]);
  expect(refusal(holding(has, chart({ ...typed, value: 19, with: [] })))).toEqual([`${at}/value`]);
  expect(refusal(holding(has, chart({ ...typed, value: 20, with: [] })))).toEqual([`${at}/value`]);
  expect(refusal(holding(has, chart({ ...typed, label: 3, with: [] })))).toEqual([`${at}/label`]);
  expect(refusal(holding(has, chart({ ...typed, previous: 3, with: [] })))).toEqual([`${at}/previous`]);
  expect(refusal(holding(has, chart({ ...typed, with: [1, 3] })))).toEqual([`${at}/with/1`]);
  const shown = (columns: number[], id = 't'): Block => ({
    ...{ ...now('b'), type: 'table', title: null, data: { from: 'table', table: id, columns } },
    decor: { bars: false, arrows: false, heat: false, sparkline: false },
  });
  expect(() => parseDefinition(holding(has, shown([2, 0])))).not.toThrow();
  expect(refusal(holding(has, shown([0, 3])))).toEqual([`${at}/columns/1`]);
  expect(refusal(holding(has, shown([0], 'gone')))).toEqual([`${at}/table`]);
  // Twice the same column says nothing more.
  expect(refusal(holding(has, shown([2, 0, 2])))).toEqual([`${at}/columns/2`]);
  expect(refusal(holding(has, chart({ ...typed, with: [2, 2] })))).toEqual([`${at}/with/1`]);
});
test.each([
  ['https://workshop.example/bilan?annee=2025#prix', true],
  ['http://workshop.example', true],
  [`https://workshop.example/${'a'.repeat(475)}`, true],
  [`https://workshop.example/${'a'.repeat(476)}`, false],
  ['javascript:alert(1)', false],
  ['JavaScript:alert(1)', false],
  ['data:text/html,x', false],
  ['https://user:secret@workshop.example/', false],
  ['https://user@workshop.example/', false],
  ['https:///user:secret@workshop.example', false],
  ['https:\\\\user:secret@workshop.example', false],
  ['https://:secret@workshop.example', false],
  ['https://workshop.example/@amber?to=a@b.example', true],
  ['workshop.example', false],
  // Of two bytes each: no QR code holds them, and the editor refuses them. A page that has them still opens.
  [`https://workshop.example/${'é'.repeat(450)}`, true],
  ['', false],
])('address of a QR code %s: %s', (url, accepted) => {
  const definition = holding([], { ...now('q'), type: 'qr', url });
  if (accepted) expect(parseDefinition(definition)).toEqual(definition);
  else expect(refusal(definition)).toEqual(['/pages/0/blocks/0/url']);
});

test('a crop stays inside its image', () => {
  const image = (x: number, y: number, width: number, height: number) =>
    holding([], {
      ...{ ...now('i'), type: 'image', asset: 'photo-1', tone: 'original' },
      crop: { x, y, width, height },
    });
  expect(() => parseDefinition(image(0.25, 0, 0.75, 1))).not.toThrow();
  // 1.0000000000000002, once added.
  expect(() => parseDefinition(image(0.7 + 0.1, 0, 0.1 + 0.1 + 1e-16, 1))).not.toThrow();
  expect(refusal(image(0.5, 0, 0.6, 1))).toEqual(['/pages/0/blocks/0/crop']);
  expect(refusal(image(0, 0.5, 1, 0.6))).toEqual(['/pages/0/blocks/0/crop']);
});
test('a band goes from the lowest to the highest', () => {
  const band = (from: number, to: number) => {
    const block = asked({});
    block.options.annotations = [{ kind: 'band', at: { from, to }, label: '' }];
    return holding([], block);
  };
  expect(() => parseDefinition(band(-3, 2))).not.toThrow();
  expect(() => parseDefinition(band(2, 2))).not.toThrow();
  expect(refusal(band(3, 2))).toEqual(['/pages/0/blocks/0/options/annotations/0/at']);
});

test('a spread goes from the lowest to the highest, or is refused', () => {
  const point = { key: 'a', label: 'A', value: 3 };
  const accepts = (more: object) => dataPointSchema.safeParse({ ...point, ...more }).success;
  const spread = { low: 1, q1: 2, median: 3, q3: 4, high: 5 };
  expect(accepts({ spread })).toBe(true);
  expect(accepts({ spread: { ...spread, q1: 6 } })).toBe(false);
});
test('the series of a result have the same keys as its points', () => {
  const points = ['a', 'b'].map((key) => ({ key, label: key, value: 1 }));
  const result = {
    ...{ indicator: 'typed@1', name: 'Prix', unit: '', decimals: 0, additivity: 'sum', direction: 'neutral' },
    ...{ period: null, grouping: { kind: 'dimension', dimension: 'zone', name: 'Zone' }, compare: 'none' },
    ...{ points, total: 2, typed: true, provisional: true },
    split: { kind: 'dimension', dimension: 'trade', name: 'Métier' },
    source: { label: 'Atelier', updatedAt: null, queriedAt: '2026-01-15T10:00:00Z' },
  };
  const accepts = (more: object) => dataResultSchema.safeParse({ ...result, ...more }).success;
  const one = { key: 's', label: 'S', points };
  expect(accepts({ series: [one] })).toBe(true);
  expect(accepts({ series: Array.from({ length: 13 }, () => one) })).toBe(false);
  expect(accepts({ series: [{ ...one, points: points.slice(1) }] })).toBe(false);
});

// ---- What version 5 adds

const inField = { kind: 'dimension', dimension: 'zone', limit: 8 } as const;
type Filter = NonNullable<DataRequest['filter']>;
type Condition = Filter['groups'][number]['conditions'][number];
const filtered = (conditions: Condition[], groups = 1): Definition =>
  holding(
    [],
    asked({
      groupBy: inField,
      filter: { match: 'all', groups: Array.from({ length: groups }, () => ({ match: 'any', conditions })) },
    }),
  );
test('a filter: five groups of ten conditions, whose bounds are in order', () => {
  const one: Condition = { op: 'in', dimension: 'kind', values: ['K1', 7] };
  const at = '/pages/0/blocks/0/data/request/filter/groups';
  const all: Condition[] = [
    one,
    { ...one, op: 'not-in' },
    { op: 'between', dimension: 'kind', from: 2, to: 2 },
    { op: 'empty', dimension: 'kind' },
  ];
  const accepted = filtered(all, 5);
  expect(parseDefinition(accepted)).toEqual(accepted);
  expect(refusal(filtered([one], 6))).toEqual([at]);
  expect(() => parseDefinition(filtered(Array(10).fill(one)))).not.toThrow();
  expect(refusal(filtered(Array(11).fill(one)))).toEqual([`${at}/0/conditions`]);
  expect(refusal(filtered([]))).toEqual([`${at}/0/conditions`]);
  expect(refusal(filtered([{ op: 'between', dimension: 'kind', from: 5, to: 2 }]))).toEqual([
    `${at}/0/conditions/0`,
  ]);
  expect(refusal(filtered([{ ...one, values: [] }]))).toEqual([`${at}/0/conditions/0/values`]);
});
test('an axis goes from the lowest to the highest, and a group may hold a single block', () => {
  const having = (axis: BlockOf<'chart'>['options']['axis']) => {
    const block = asked({});
    return holding([], { ...block, group: 'g', options: { ...block.options, axis, labels: 'none' } });
  };
  const at = ['/pages/0/blocks/0/options/axis'];
  for (const axis of [
    { from: 0, to: 10, title: 'Objets' },
    { from: 10, to: null, title: null },
  ])
    expect(parseDefinition(having(axis))).toEqual(having(axis));
  expect(refusal(having({ from: 10, to: 5, title: null }))).toEqual(at);
  expect(refusal(having({ from: 5, to: 5, title: null }))).toEqual(at);
});
test('a grid of the page: a margin and a gutter that a sheet can have', () => {
  const having = (margin: number, gutter: number) => ({
    ...newDefinition('p'),
    pages: [{ id: 'p', grid: { margin, gutter }, blocks: [] }],
  });
  for (const [margin, gutter] of [
    [5, 1],
    [40, 15],
  ] as const)
    expect(parseDefinition(having(margin, gutter))).toEqual(having(margin, gutter));
  expect(refusal(having(4, 5))).toEqual(['/pages/0/grid/margin']);
  expect(refusal(having(10, 16))).toEqual(['/pages/0/grid/gutter']);
});

test('a statistic of the author has a threshold, no SQL, and the name of its block', () => {
  const at = '/pages/0/blocks/0/data';
  const having = (indicator: Partial<Indicator> = {}, request: Partial<DataRequest> = {}) =>
    holding([], chart(ownData('c', indicator, request)));
  expect(parseDefinition(having())).toEqual(having());
  expect(refusal(having({ disclosureThreshold: null }))).toEqual([`${at}/indicator/disclosureThreshold`]);
  expect(refusal(having({ where: 'a = 1' }))).toEqual([`${at}/indicator/where`]);
  const sum = { kind: 'sum', field: 'price', where: 'a = 1' } as const;
  expect(refusal(having({ measure: sum }))).toEqual([`${at}/indicator/measure/where`]);
  const rate = { kind: 'rate', numerator: sum, denominator: sum, per: 100 } as const;
  expect(refusal(having({ measure: rate }))).toEqual([
    `${at}/indicator/measure/numerator/where`,
    `${at}/indicator/measure/denominator/where`,
  ]);
  // Neither that of the catalogue, nor that of another block.
  expect(refusal(having({ id: 'repairs' }))).toEqual([`${at}/indicator/id`]);
  expect(refusal(having({ version: 2 }))).toEqual([`${at}/indicator/id`]);
  expect(refusal(having({}, { indicator: 'repairs@1' }))).toEqual([`${at}/request/indicator`]);
  const block = chart(ownData('c'));
  rename(block, 'd');
  expect(() => parseDefinition(holding([], block, chart(ownData('c'))))).not.toThrow();
});
test('a page of two hundred blocks with all that version 5 adds is read in a moment', () => {
  const full = filtered(Array(10).fill({ op: 'in', dimension: 'kind', values: ['K1', 'K2'] })).pages[0]
    ?.blocks[0];
  const page = holding(
    [],
    ...Array.from({ length: 200 }, (_, i) => ({ ...(full as Block), id: `c${i}`, group: 'g' })),
  );
  parseDefinition(page);
  const start = performance.now();
  parseDefinition(page);
  // 50 ms by the plan. Four times that: other programs share the machine of the checks.
  expect(performance.now() - start).toBeLessThan(200);
});
