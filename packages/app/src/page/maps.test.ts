import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  computedDocumentSchema,
  DEFAULT_THEME,
  type Entity,
  type LayerFacts,
  newMapBlock,
  type SvgNode,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { definitionOf, freeBlock, textBlock } from '../editor/testing.ts';
import { type ComposeInput, compose } from './compose.ts';
import type { EntityPlace, SeenMap } from './maps.ts';
import { fakeMeasurer } from './testing.ts';

const NORTH = { level: 'zone', code: 'N' };
const mapBlock = (changes: Partial<BlockOf<'map'>> = {}): Block => ({
  ...newMapBlock(
    'm',
    { mode: 'free', rect: { x: 20, y: 40, width: 120, height: 100 }, rotation: 0, z: 1 },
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
  attributions: ['Atelier du plan'],
  home: { x: 0, y: 0, wkid: 3857, width: 60_000, height: 10_000, scale: null },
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
type Given = { maps?: SeenMap | null; entity?: EntityPlace | null; about?: Entity | null };
async function composed(
  blocks: Block[],
  { maps = seen(), entity = null, about = entity?.entity ?? null }: Given = {},
) {
  const definition = definitionOf(...blocks);
  const input: ComposeInput = {
    definition: { ...definition, parameters: { ...definition.parameters, entity: about } },
    ...{ theme: DEFAULT_THEME, results: new Map(), timeZone: 'Europe/Berlin' },
    metadata: { author: 'Amber', date: '2026-01-15T09:00:00.000Z', revision: 1 },
    maps: new Map(maps ? [['m', maps]] : []),
    place: entity,
  };
  const composition = await compose(input, fakeMeasurer().measurer, null);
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
    mapBlock({ placement: { mode: 'free', rect, rotation: 180, z: 1 } }),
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
