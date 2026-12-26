import {
  type Action,
  type BlockOf,
  changeSpec,
  DEFAULT_THEME,
  type Definition,
  edit,
  type LayerFacts,
  type LayerFilter,
  type LayerPolicy,
  type MapAction,
  type MapStyle,
  neutralLayer,
  neutralSpec,
  newMapBlock,
  parseDefinition,
  resolve,
  rgbOf,
  type Statistics,
  type StyleChange,
  type StyleSpec,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import type { OpenMap } from '@mapstudio/map';
import { describe, expect, it, vi } from 'vitest';
import { blockOf } from '../editor/announce.ts';
import { createEditorStore } from '../editor/store.ts';
import { definitionOf } from '../editor/testing.ts';
import { createStyles } from '../map/layer-styles.ts';
import type { Shown } from '../map/live.ts';
import { createRestyle } from '../map/restyle.ts';
import type { SeenMap } from '../page/maps.ts';
import { mapReasons } from '../texts/assistant-maps.ts';
import { libraryTexts } from '../texts/map-library.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { printTexts } from '../texts/print.ts';
import { sentence } from '../texts.ts';
import { type Applied, applierOf, type Refused, type Tools } from './apply.ts';
import { type Answer, MAP_APPLIERS, type MapTools, type Question } from './map-actions.ts';
import { isApplied, stepsOf } from './preview.ts';

const SERVICE = 'https://portal.example/server/rest/services/A/FeatureServer';
const layer = (key: string, title: string, changes: Partial<LayerFacts> = {}): LayerFacts => ({
  ...{ key, title, url: `${SERVICE}/${key === 'zones' ? 0 : 1}`, geometry: 'polygon' },
  fields: [
    { name: 'ratio', alias: 'Taux de panne', kind: 'number' },
    { name: 'repairs', alias: 'Réparations', kind: 'number' },
    { name: 'kind', alias: 'Type', kind: 'text' },
    { name: 'done', alias: 'Rendu le', kind: 'date' },
  ],
  ...{ nameField: null, sublayers: [], problem: null, ...changes },
});
const ZONES = layer('zones', 'Quartiers');
const ROADS = layer('roads', 'Rues', { geometry: 'line' });
const printed = (key: string, kind = 'feature') => ({
  ...{ key, kind, renderer: 'simple', themes: [], blendMode: 'normal', effect: false, reduction: null },
  ...{ pixelFilter: false, tracks: false, turned: false },
});
const seenOf = (layers: readonly LayerFacts[], print: Partial<SeenMap['print']> = {}): SeenMap => ({
  layers: layers.map((facts) => ({ facts, original: null })),
  ...{ background: [], attributions: [], home: null, written: '' },
  print: {
    rotation: 0,
    layers: layers.map(({ key }) => printed(key)),
    basemap: { raster: false, grey: false },
    ...print,
  },
});
const CLASSES: Statistics = { kind: 'classes', limits: [11, 27, 41, 60], min: 1, max: 99 };
const settings = {
  ...{ indicators: [REPAIRS], thresholds: [], zonings: [], skins: [], subjects: [], timeZone: 'UTC' },
  ...{ policies: [] as LayerPolicy[], protectedLayers: [] },
  maps: { freeColors: true, labelFonts: ['Noto Sans'], printUrl: null, basemap: null },
};
function toolsOf(maps: Partial<MapTools> | null = {}, layers = [ZONES]): Tools {
  return {
    ...{ settings, entities: new Map(), facts: new Map(), newId: () => 'new' },
    layers: new Map(layers.map(({ key }) => [key, { block: 'map', layer: key }])),
    values: new Map([['v1', 'vélo']]),
    settle: ({ definition }) => definition,
    maps: maps
      ? {
          seen: new Map([['map', seenOf(layers)]]),
          settings,
          styles: new Map(),
          appliers: MAP_APPLIERS,
          ...maps,
        }
      : undefined,
  };
}
const pageWith = (changes: Partial<BlockOf<'map'>> = {}): Definition =>
  definitionOf({
    ...newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, 'a'.repeat(32)),
    ...changes,
  });
const mapIn = (definition: Definition) => blockOf(definition, 'map') as BlockOf<'map'>;
const classed: StyleSpec = {
  ...neutralSpec('classes'),
  field: 'ratio',
  method: 'natural-breaks',
  classes: 5,
};
const styled = (spec: StyleSpec, facts = ZONES, statistics: Statistics = CLASSES) => ({
  ...neutralLayer(facts.key, facts.url),
  style: { from: null, spec, renderer: resolve(spec, statistics, facts, DEFAULT_THEME), edited: false },
});
const CLASSED = pageWith({ layers: [styled(classed)] });

const set = (change: StyleChange, key = 'zones'): MapAction => ({
  ...{ do: 'set-style', block: 'map', layer: key, change },
});
const QUANTILES = set({ set: 'method', to: 'quantile' });
const GREY: MapAction = { do: 'print-in-grey', block: 'map' };
const filterOn = (field: string, test: Extract<MapAction, { do: 'filter-layer' }>['test']): MapAction => ({
  ...{ do: 'filter-layer', block: 'map', layer: 'zones', field, test },
});
const answered = (answer: Answer | null = CLASSES) => ({ answerTo: vi.fn((_: Question) => answer) });
function applied(action: Action, base: Definition, tools: Tools): Applied & { after: Definition } {
  const result = applierOf(action, base, tools);
  if ('refused' in result) throw new Error(JSON.stringify(result));
  const after = edit(base, result.recipe).next;
  expect(parseDefinition(after)).toEqual(after);
  return { ...result, after };
}
const refusal = (action: Action, base: Definition, tools: Tools) => applierOf(action, base, tools) as Refused;

/** What the panel of the map makes of the same choices. */
async function byPanel(base: Definition, ...changes: StyleChange[]): Promise<Definition> {
  let id = 0;
  const store = createEditorStore(base, {
    ...{ now: () => '2026-01-01T00:00:00.000Z', newId: () => `${id++}` },
    ...{ author: { kind: 'user' } as never, onChange: () => {} },
  });
  const { restyle } = createRestyle({
    live: {
      activate: async () => {},
      shownOf: () => ({ isLive: true, problem: null }) as Shown,
      dataOf: () => ({ webmap: null, version: 0, isStale: false }),
      withMap: async (_, use) => use({} as OpenMap, 0),
    },
    calm: { whenCalm: async () => {}, hold: () => {} },
    statisticsOf: async () => CLASSES,
    ...{ forgetStatistics: () => {}, mayRead: () => true, theme: () => DEFAULT_THEME },
    styles: createStyles(store, () => [ZONES]),
  });
  const room = { policy: null, freeColors: true, layer: ZONES, theme: DEFAULT_THEME };
  for (const change of changes)
    await restyle(
      'map',
      'zones',
      (spec) => void Object.assign(spec, changeSpec(spec, change, room)),
      new AbortController().signal,
    );
  return store.getState().history.definition;
}

describe('a style', () => {
  it.each<[string, Definition, StyleChange[]]>([
    ['quantiles', CLASSED, [{ set: 'method', to: 'quantile' }]],
    ['another palette', CLASSED, [{ set: 'reversed', to: true }]],
    [
      'from nothing',
      pageWith(),
      [
        { set: 'field', to: 'ratio' },
        { set: 'method', to: 'equal-interval' },
        { set: 'classes', to: 4 },
      ],
    ],
  ])('%s: the same definition as by the panel', async (_, base, changes) => {
    const steps = stepsOf(
      changes.map((change) => set(change)),
      base,
      { ...toolsOf(answered()), idOf: () => 'new' },
    );
    expect(steps.steps.every(isApplied)).toBe(true);
    expect(steps.definition).toEqual(await byPanel(base, ...changes));
    expect(steps.definition).not.toEqual(base);
  });
  it('asks for the statistics, with the filters and the page that they depend on', () => {
    const filters: LayerFilter[] = [{ field: 'kind', test: { is: 'one-of', values: ['vélo'] } }];
    const base = pageWith({ layers: [{ ...styled(classed), filters }] });
    const maps = answered(null);
    const { label, after, notes } = applied(QUANTILES, base, toolsOf(maps));
    expect(label).toBe('Couche « Quartiers » : méthode « Quantiles »');
    expect(maps.answerTo.mock.calls).toEqual([
      [
        {
          ...{ block: 'map', layer: 'zones', filters },
          needs: expect.objectContaining({ method: 'quantile', classes: 5 }),
          page: { entity: null, period: base.parameters.period },
        },
      ],
    ]);
    // Not known yet: the settings are there, their drawing is not the last one, and nothing is judged.
    expect(mapIn(after).layers[0]?.style?.spec).toMatchObject({ method: 'quantile' });
    expect(notes).toEqual([]);
  });
  it('another palette asks for nothing', () => {
    const maps = answered(null);
    applied(set({ set: 'reversed', to: true }), CLASSED, toolsOf(maps));
    expect(maps.answerTo).not.toHaveBeenCalled();
  });
  it('is refused with the words of the layer, and the others stay', () => {
    const why = 'Le serveur ne répond pas.';
    const actions = [QUANTILES, set({ set: 'reversed', to: true })];
    const { steps } = stepsOf(actions, CLASSED, { ...toolsOf(answered({ failed: why })), idOf: () => 'new' });
    expect(steps[0]).toMatchObject({ refused: 'map', why });
    expect(steps[1]).toMatchObject({ index: 1, label: 'Couche « Quartiers » : couleurs inversées' });
  });
  it('is impossible without its map, for another block or when nothing changes', () => {
    const impossible = { refused: 'impossible' };
    expect(refusal(QUANTILES, CLASSED, toolsOf(null))).toEqual(impossible);
    expect(refusal(QUANTILES, CLASSED, toolsOf({ seen: new Map() }))).toEqual(impossible);
    expect(refusal(set({ set: 'classes', to: 5 }), CLASSED, toolsOf(answered()))).toEqual(impossible);
    expect(refusal(set({ set: 'classes', to: 4 }, 'roads'), CLASSED, toolsOf(answered()))).toEqual(
      impossible,
    );
  });
  it('tells what could mislead, without refusing it', () => {
    const { notes } = applied(set({ set: 'field', to: 'repairs' }), pageWith(), toolsOf(answered()));
    expect(notes).toContain(panelTexts.findings['raw-count']);
  });
});

describe('a style of the library', () => {
  const kept = (spec: StyleSpec): MapStyle => {
    const { url, style } = styled(spec);
    if (!url || !style) throw new Error('no style');
    const { renderer, edited } = style;
    return {
      ...{ id: 'mine', version: 2, name: 'Pannes', layer: url, spec, renderer, edited },
      ...{ labels: null, groups: [] },
    };
  };
  const use: MapAction = { do: 'use-style', block: 'map', layer: 'zones', style: 'mine@2' };
  const having = (style: MapStyle, changes: Partial<typeof settings> = {}) =>
    toolsOf({ styles: new Map([['mine@2', style]]), settings: { ...settings, ...changes } });
  it('takes the place of the one of the layer', () => {
    const style = kept(classed);
    const { label, after } = applied(use, pageWith(), having(style));
    expect(label).toBe('Couche « Quartiers » : style « Pannes »');
    expect(mapIn(after).layers[0]?.style).toMatchObject({ spec: classed, renderer: style.renderer });
  });
  it('is refused with its reason when its field is missing', () => {
    const style = kept(classed);
    const fields = ZONES.fields.filter(({ name }) => name !== 'ratio');
    const seen = new Map([['map', seenOf([{ ...ZONES, fields }])]]);
    const tools = having(style);
    const result = refusal(use, pageWith(), { ...tools, maps: tools.maps && { ...tools.maps, seen } });
    expect(result).toMatchObject({ refused: 'map', why: expect.stringMatching(/champ/i) });
    expect(Object.values(libraryTexts.obstacles).map(sentence)).toContain('why' in result && result.why);
  });
  it('is impossible when the library did not give it', () => {
    expect(refusal(use, pageWith(), toolsOf())).toEqual({ refused: 'impossible' });
  });
});

describe('a filter', () => {
  const filtersIn = (definition: Definition) => mapIn(definition).layers[0]?.filters;
  it('keeps the values behind the short keys, and takes the place of the same test', () => {
    const first = applied(filterOn('ratio', { is: 'between', from: 10, to: null }), CLASSED, toolsOf());
    const second = applied(filterOn('ratio', { is: 'between', from: 20, to: 50 }), first.after, toolsOf());
    const third = applied(filterOn('kind', { is: 'one-of', values: ['v1'] }), second.after, toolsOf());
    expect(filtersIn(third.after)).toEqual([
      { field: 'ratio', test: { is: 'between', from: 20, to: 50 } },
      { field: 'kind', test: { is: 'one-of', values: ['vélo'] } },
    ]);
    // The style stays.
    expect(mapIn(third.after).layers[0]?.style).toEqual(mapIn(CLASSED).layers[0]?.style);
  });
  it('names the period that it always has', () => {
    const { label } = applied(
      filterOn('done', { is: 'period', period: { kind: 'year', year: 2024 } }),
      CLASSED,
      toolsOf(),
    );
    expect(label).toContain('2024');
  });
  it('is impossible with an unknown field or value, and refused over the most of the panel', () => {
    const impossible = { refused: 'impossible' };
    expect(refusal(filterOn('gone', { is: 'entity' }), CLASSED, toolsOf())).toEqual(impossible);
    expect(refusal(filterOn('kind', { is: 'one-of', values: ['v9'] }), CLASSED, toolsOf())).toEqual(
      impossible,
    );
    const filters = Array<LayerFilter>(5).fill({ field: 'kind', test: { is: 'entity' } });
    const full = pageWith({ layers: [{ ...styled(classed), filters }] });
    const more = filterOn('ratio', { is: 'between', from: 1, to: 2 });
    expect(refusal(more, full, toolsOf())).toMatchObject({ why: sentence(panelTexts.filter.full) });
  });
  it('is refused on a field that the policy of the layer closes', () => {
    const policy: LayerPolicy = {
      ...{ id: 'zones', version: 1, layer: ZONES.url as string, types: null, palettes: null, size: null },
      ...{ labelFields: null, filterFields: ['kind'], expert: false, showsProtected: [] },
    };
    const tools = toolsOf({ settings: { ...settings, policies: [policy] } });
    const entity = { is: 'entity' } as const;
    expect(refusal(filterOn('ratio', entity), CLASSED, tools)).toMatchObject({ refused: 'map' });
    expect('recipe' in applierOf(filterOn('kind', entity), CLASSED, tools)).toBe(true);
  });
});

describe('black and white', () => {
  it('makes each layer and the basemap grey, and stays readable', () => {
    const roads = styled(neutralSpec('single'), ROADS, { kind: 'none' });
    const base = pageWith({ layers: [roads, styled(classed)] });
    const maps = answered(null);
    const { after, blocks, notes } = applied(GREY, base, toolsOf(maps, [ZONES, ROADS]));
    const { basemap, layers } = mapIn(after);
    expect(blocks).toEqual(['map']);
    expect(basemap.grey).toBe(true);
    for (const { style } of layers) {
      const palette = style?.spec?.palette;
      const colors = palette?.kind === 'custom' ? palette.colors : [];
      expect(colors.length).toBeGreaterThan(0);
      for (const color of colors) expect(new Set(rgbOf(color)).size).toBe(1);
    }
    // The limits of the classes do not move.
    expect(maps.answerTo).not.toHaveBeenCalled();
    // Nothing that a reader could take wrong, unless it was there before.
    expect(notes).toEqual([]);
    // Again: nothing to change.
    expect(refusal(GREY, after, toolsOf({}, [ZONES, ROADS]))).toEqual({ refused: 'impossible' });
  });
  it('is refused when a layer that is shown has the colours of its web map', () => {
    const base = pageWith({ layers: [styled(classed)] });
    const layers = [ROADS, ZONES];
    const why = sentence(mapReasons.ownColors('Rues'));
    expect(refusal(GREY, base, toolsOf({}, layers))).toMatchObject({ refused: 'map', why });
    const hidden = { ...neutralLayer('roads', ROADS.url), visible: false };
    const without = pageWith({ layers: [styled(classed), hidden] });
    expect('recipe' in applierOf(GREY, without, toolsOf({}, layers))).toBe(true);
  });
  it('is refused when the colours are not free', () => {
    const maps = { settings: { ...settings, maps: { ...settings.maps, freeColors: false } } };
    const why = sentence(mapReasons.fixedColors('Quartiers'));
    expect(refusal(GREY, CLASSED, toolsOf(maps))).toMatchObject({ refused: 'map', why });
  });
  it('is refused when the print would lose the basemap, and not for what it lost before', () => {
    const turned = seenOf([ZONES], { rotation: 30 });
    const lost = {
      ...seenOf([ZONES]),
      print: { ...turned.print, rotation: 0, layers: [printed('zones', 'x')] },
    };
    const having = (seen: SeenMap) => toolsOf({ seen: new Map([['map', seen]]) });
    expect(refusal(GREY, CLASSED, having(turned))).toMatchObject({
      why: sentence(printTexts.lost(null, 'turned-image')),
    });
    expect('recipe' in applierOf(GREY, CLASSED, having(lost))).toBe(true);
  });
});

it.each<[MapAction, string]>([
  [{ do: 'set-labels', block: 'map', layer: 'zones', field: 'kind' }, mapReasons.labels],
  [{ do: 'set-basemap', block: 'map', source: null, grey: true }, mapReasons.basemap],
])('$do is not done yet, and the person is told where to do it', (action, why) => {
  expect(refusal(action, CLASSED, toolsOf())).toMatchObject({ refused: 'map', why: sentence(why) });
});
