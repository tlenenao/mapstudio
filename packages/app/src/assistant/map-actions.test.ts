import {
  type Action,
  type BlockOf,
  changeSpec,
  DEFAULT_CHARTER,
  DEFAULT_THEME,
  type Definition,
  edit,
  type Label,
  type LayerFacts,
  type LayerFilter,
  type LayerPolicy,
  type MapAction,
  type MapStyle,
  neutralLayer,
  neutralSpec,
  newMapBlock,
  type PageTheme,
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
import { mapNotes, mapReasons } from '../texts/assistant-maps.ts';
import { libraryTexts } from '../texts/map-library.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { printTexts } from '../texts/print.ts';
import { sentence } from '../texts.ts';
import { learnSkins, skinTheme } from '../theme.ts';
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
    ...{ settings, entities: new Map(), facts: new Map(), newId: () => 'new', page: 0 },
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
const styled = (
  spec: StyleSpec,
  facts = ZONES,
  statistics: Statistics = CLASSES,
  theme: PageTheme = DEFAULT_THEME,
) => ({
  ...neutralLayer(facts.key, facts.url),
  style: { from: null, spec, renderer: resolve(spec, statistics, facts, theme), edited: false },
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
      dataOf: () => ({ webmap: null, widthMm: 100, heightMm: 80, version: 0, isStale: false }),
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
  describe('on a page in the charter of the organisation', () => {
    const colors = { ...DEFAULT_CHARTER.colors, primary: '#7a1fa2' };
    const charter = { ...DEFAULT_CHARTER, colors };
    learnSkins([{ id: 'charter', version: 3, name: 'Charte', base: 'institutional', charter }]);
    const theme = skinTheme('charter@3') as PageTheme;
    const LABELS: Label = {
      ...{ text: { from: 'field', field: 'kind' }, font: 'Noto Sans', size: 9, bold: true, color: '#222222' },
      ...{ halo: { color: '#ffffff', width: 1 }, placement: 'center' },
      ...{ scales: { min: null, max: null }, once: true },
    };
    const decor = { legend: 'right', scaleBar: true, north: true, locator: false } as const;
    const inCharter = (spec: StyleSpec, by = theme): Definition => {
      const words = { ...spec, title: 'Pannes', unit: '%' };
      const setting = { ...styled(words, ZONES, CLASSES, by), labels: LABELS };
      const definition = pageWith({ layers: [setting], decor });
      definition.parameters.theme = 'charter@3';
      return parseDefinition(definition);
    };
    it.each<[string, MapAction]>([
      ['quantiles', QUANTILES],
      ['the other way round', set({ set: 'reversed', to: true })],
      ['half seen through', set({ set: 'opacity', to: 0.5 })],
      ['in grey', GREY],
    ])('%s: its colours, and the labels and the legend stay', (_, action) => {
      const base = inCharter(classed);
      const { after } = applied(action, base, toolsOf(answered()));
      const [before, now] = [mapIn(base), mapIn(after)];
      expect(after.parameters.theme).toBe('charter@3');
      expect(now.decor).toEqual(decor);
      expect(now.layers[0]?.labels).toEqual(LABELS);
      const spec = now.layers[0]?.style?.spec as StyleSpec;
      expect(spec).not.toEqual(before.layers[0]?.style?.spec);
      expect(spec).toMatchObject({ title: 'Pannes', unit: '%' });
      expect(now.layers[0]?.style?.renderer).toEqual(resolve(spec, CLASSES, ZONES, theme));
    });
    it('the same palette again takes the colours of a skin that came since, as in the panel', () => {
      const spec: StyleSpec = { ...classed, palette: { ...classed.palette, kind: 'sequential' } as never };
      const old = inCharter(spec, DEFAULT_THEME);
      const { after } = applied(set({ set: 'palette', to: 'sequential' }), old, toolsOf());
      expect(mapIn(after).layers[0]?.style?.renderer).toEqual(
        mapIn(inCharter(spec)).layers[0]?.style?.renderer,
      );
    });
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

describe('a step changes only what its words say', () => {
  const HALF = set({ set: 'opacity', to: 0.5 });
  const layerIn = (definition: Definition) => mapIn(definition).layers[0];
  const own = styled(classed);
  const retouched = (spec: StyleSpec | null = classed, opacity: number | null = null) =>
    pageWith({ layers: [{ ...own, opacity, style: { ...own.style, spec, edited: true } }] });

  it('the opacity of a style that is not ours leaves it as it is', () => {
    // That of the web map, one written by hand, and one retouched by hand.
    for (const base of [pageWith(), retouched(null), retouched()]) {
      const { after, notes } = applied(HALF, base, toolsOf(answered()));
      expect(layerIn(after)?.opacity).toBe(0.5);
      expect(layerIn(after)?.style).toEqual(layerIn(base)?.style ?? null);
      expect(notes).toEqual([]);
    }
  });
  it('the opacity that is told is the one that is seen', () => {
    const base = pageWith({ layers: [{ ...own, opacity: 0.4 }] });
    const { after } = applied(HALF, base, toolsOf(answered()));
    expect(layerIn(after)).toMatchObject({ opacity: 1, style: { spec: { opacity: 0.5 } } });
    const faded = toolsOf({ ...answered(), seen: new Map([['map', seenOf([{ ...ZONES, opacity: 0.4 }])]]) });
    expect(layerIn(applied(HALF, CLASSED, faded).after)?.opacity).toBe(1);
  });
  // The same symbols, whose colours are already seen through.
  const through = (alpha: number, only: number) => {
    const style = structuredClone(own.style);
    if (style.renderer.type !== 'classBreaks') throw new Error('no classes');
    style.renderer.classBreakInfos.slice(0, only).forEach(({ symbol }) => {
      if (symbol.color) symbol.color[3] = alpha;
    });
    return style;
  };
  const allThrough = (alpha: number) => {
    const { renderer, ...style } = own.style;
    const json = JSON.stringify(renderer).replace(/(\[\d+,\d+,\d+,)255\]/g, `$1${alpha}]`);
    return { ...style, renderer: JSON.parse(json) };
  };
  const to = (opacity: number) => set({ set: 'opacity', to: opacity });
  const original = (json: unknown, facts: Partial<LayerFacts> = {}) => {
    const seen = seenOf([{ ...ZONES, ...facts }]);
    return toolsOf({
      ...answered(),
      seen: new Map([['map', { ...seen, layers: seen.layers.map((one) => ({ ...one, original: json })) }]]),
    });
  };
  const simple = (fill: number, line: number) => ({
    type: 'simple',
    symbol: { type: 'esriSFS', color: [9, 9, 9, fill], outline: { type: 'esriSLS', color: [0, 0, 0, line] } },
  });
  it('the opacity of symbols that are already seen through counts', () => {
    const expert = pageWith({
      layers: [{ ...own, style: { ...allThrough(127), spec: null, edited: true } }],
    });
    for (const [base, tools] of [
      [expert, toolsOf(answered())],
      [pageWith(), original(simple(128, 128))],
      // A fill that is not drawn changes nothing.
      [pageWith(), original({ ...simple(128, 128), defaultSymbol: { color: [0, 0, 0, 0] } })],
    ] as const) {
      const { label, after } = applied(to(0.25), base, tools);
      expect(label).toContain('75 %');
      expect(layerIn(after)?.opacity).toBeCloseTo(0.5, 2);
      // Already so.
      expect(refusal(HALF, base, tools)).toEqual({ refused: 'impossible' });
      const faded = pageWith({
        layers: [{ ...(layerIn(base) ?? neutralLayer('zones', ZONES.url)), opacity: 0.2 }],
      });
      expect(layerIn(applied(HALF, faded, tools).after)?.opacity).toBeCloseTo(1, 2);
      // The layer cannot be more opaque than its symbols.
      const why = sentence(mapReasons.ownOpacity('Quartiers', ['style', 'less']));
      expect(why).toContain('transparence plus forte');
      expect(refusal(to(0.8), base, tools)).toMatchObject({ refused: 'map', why });
    }
  });
  it('is refused when the symbols are not all seen through alike', () => {
    // No other transparency would do.
    const why = sentence(mapReasons.ownOpacity('Quartiers', ['style']));
    expect(why).not.toContain('plus forte');
    const byField = { ...simple(255, 255), visualVariables: [{ type: 'transparencyInfo', field: 'ratio' }] };
    const mixed = { ...simple(128, 255), defaultSymbol: { color: [9, 9, 9, 255] } };
    for (const json of [mixed, byField])
      for (const share of [0.5, 0.1])
        expect(refusal(to(share), pageWith(), original(json))).toMatchObject({ refused: 'map', why });
    // The advice works.
    const typed = applied(set({ set: 'type', to: 'single' }), pageWith(), original(mixed));
    expect(layerIn(applied(HALF, typed.after, original(mixed)).after)?.style?.spec?.opacity).toBe(0.5);
    expect(layerIn(applied(HALF, pageWith(), original(simple(0, 255))).after)?.opacity).toBe(0.5);
    // The new symbols count from 0 to 100.
    const cim = { type: 'CIMSymbolReference', symbol: { symbolLayers: [{ color: [9, 9, 9, 100] }] } };
    const tools = original({ type: 'simple', symbol: cim });
    expect(layerIn(applied(HALF, pageWith(), tools).after)?.opacity).toBe(0.5);
  });
  it('an area without inside is seen through as much as its outline', () => {
    const { type, symbol } = simple(255, 128);
    for (const alpha of [0, 128, 255]) {
      const empty = { ...symbol, style: 'esriSFSNull', color: [9, 9, 9, alpha] };
      const tools = original({ type, symbol: empty });
      expect(refusal(HALF, pageWith(), tools)).toEqual({ refused: 'impossible' });
      expect(layerIn(applied(to(0.25), pageWith(), tools).after)?.opacity).toBeCloseTo(0.5, 2);
    }
    // Nor does an outline that is not drawn count.
    const { outline } = symbol;
    const inside = { ...symbol, style: 'esriSFSNull', outline: { ...outline, style: 'esriSLSNull' } };
    const mixed = original({ type, symbol: { ...symbol, color: [9, 9, 9, 128] }, defaultSymbol: inside });
    expect(refusal(HALF, pageWith(), mixed)).toEqual({ refused: 'impossible' });
  });
  it('is drawn again when symbols of ours were retouched so', () => {
    const base = pageWith({ layers: [{ ...own, style: { ...through(128, 1), edited: true } }] });
    const { after, notes } = applied(HALF, base, toolsOf(answered()));
    expect(layerIn(after)?.style).toMatchObject({ edited: false, spec: { opacity: 0.5 } });
    expect(notes).toContain(mapNotes.retouched);
  });
  it('the opacity of the groups of the layer counts', () => {
    const inGroup = original(null, { above: 0.5, opacity: 0.5 });
    expect(layerIn(applied(to(0.25), pageWith(), inGroup).after)?.opacity).toBe(0.5);
    expect(layerIn(applied(to(0.25), CLASSED, inGroup).after)?.style?.spec?.opacity).toBe(0.5);
    // Another style would stay in the group.
    for (const base of [pageWith(), CLASSED])
      expect(refusal(to(0.8), base, inGroup)).toMatchObject({
        why: sentence(mapReasons.ownOpacity('Quartiers', ['less'])),
      });
    const mixed = { ...simple(128, 255), defaultSymbol: { color: [9, 9, 9, 255] } };
    const why = sentence(mapReasons.ownOpacity('Quartiers', []));
    expect(refusal(to(0.8), pageWith(), original(mixed, { above: 0.5, opacity: 0.5 }))).toMatchObject({
      why,
    });
    expect(why).toMatch(/obtenue\.$/);
  });
  it('opaque after another field: the layer is opaque again', () => {
    const { steps, definition } = stepsOf([HALF, set({ set: 'field', to: 'ratio' }), to(1)], pageWith(), {
      ...toolsOf(answered()),
      idOf: () => 'new',
    });
    expect(steps.every(isApplied)).toBe(true);
    expect(layerIn(definition)).toMatchObject({
      opacity: 1,
      style: { spec: { opacity: 1, field: 'ratio' } },
    });
    expect(refusal(to(1), CLASSED, toolsOf(answered()))).toEqual({ refused: 'impossible' });
  });
  it.each<StyleChange>([
    { set: 'palette', to: 'blue' },
    { set: 'palette', to: 'sequential' },
    { set: 'reversed', to: true },
    { set: 'classes', to: 4 },
  ])('$set, on a style that is not ours, is refused', (change) => {
    const why = sentence(mapReasons.ownStyle('Quartiers'));
    for (const base of [pageWith(), retouched(null)])
      expect(refusal(set(change), base, toolsOf(answered()))).toMatchObject({ refused: 'map', why });
  });
  it('another field takes the place of a style that is not ours, and says so', () => {
    const field = set({ set: 'field', to: 'ratio' });
    for (const base of [pageWith(), retouched(null)])
      expect(applied(field, base, toolsOf(answered())).notes).toContain(mapNotes.replaced);
    expect(
      applied(field, pageWith({ layers: [styled(neutralSpec('single'))] }), toolsOf(answered())).notes,
    ).not.toContain(mapNotes.replaced);
  });
  it('what erases symbols retouched by hand says so', () => {
    const faded = retouched({ ...classed, opacity: 0.8 });
    for (const [action, base] of [
      [set({ set: 'reversed', to: true }), retouched()],
      [QUANTILES, retouched()],
      [GREY, retouched()],
      [HALF, faded],
    ] as const) {
      expect(applied(action, base, toolsOf(answered())).notes).toContain(mapNotes.retouched);
      expect(applied(action, CLASSED, toolsOf(answered())).notes).not.toContain(mapNotes.retouched);
    }
  });
  it('black and white leaves no colour of a symbol retouched by hand', () => {
    const grey = applied(GREY, CLASSED, toolsOf(answered())).after;
    const [layer] = mapIn(grey).layers;
    const renderer = layer?.style?.renderer;
    if (!layer?.style || renderer?.type !== 'classBreaks') throw new Error('no classes');
    const [first, ...others] = renderer.classBreakInfos;
    if (!first) throw new Error('no class');
    const red = { ...first, symbol: { ...first.symbol, color: [255, 0, 0, 255] } };
    const base = pageWith({
      ...{ basemap: mapIn(grey).basemap },
      layers: [
        {
          ...layer,
          style: {
            ...layer.style,
            edited: true,
            renderer: { ...renderer, classBreakInfos: [red, ...others] },
          },
        },
      ] as BlockOf<'map'>['layers'],
    });
    const { after } = applied(GREY, base, toolsOf(answered(null)));
    expect(layerIn(after)?.style).toMatchObject({ edited: false, renderer });
  });
  it('a filter tells that the classes stay those of before, and which filter it replaces', () => {
    const over = filterOn('ratio', { is: 'between', from: 50, to: null });
    const first = applied(over, CLASSED, toolsOf());
    expect(first.notes).toEqual([mapNotes.unfiltered(false, false)]);
    // True whatever the next step does, and it names only the button that is there.
    expect(first.notes?.[0]).toMatch(/^Cette étape seule .* « Actualiser »/);
    const notesWith = (spec: StyleSpec, edited = false) =>
      applied(over, pageWith({ layers: [{ ...own, style: { ...own.style, spec, edited } }] }), toolsOf())
        .notes;
    expect(notesWith({ ...classed, breaks: 'fixed' })).toEqual([mapNotes.unfiltered(true, false)]);
    expect(mapNotes.unfiltered(true, false)).not.toContain('Actualiser');
    expect(notesWith(classed, true)?.join()).toContain(panelTexts.settings.refreshErase);
    expect(first.label).not.toContain('à la place');
    // Nothing is computed from the values.
    for (const base of [pageWith(), pageWith({ layers: [styled(neutralSpec('single'))] })])
      expect(applied(over, base, toolsOf()).notes).toEqual([]);
    const next = applied(filterOn('ratio', { is: 'between', from: 20, to: null }), first.after, toolsOf());
    expect(next.label).toMatch(/à partir de 20, à la place de : .*à partir de 50$/);
    const year = (year: number) => filterOn('done', { is: 'period', period: { kind: 'year', year } });
    const old = applied(year(2023), CLASSED, toolsOf()).after;
    expect(applied(year(2024), old, toolsOf()).label).toMatch(/2024, à la place de : .*2023$/);
  });
});

describe('the map changes during the proposal', () => {
  const run = (base: Definition, tools: Tools) =>
    stepsOf([QUANTILES, set({ set: 'reversed', to: true })], base, { ...tools, idOf: () => 'new' });
  it('the steps are done again on its new settings, whose statistics are asked for', () => {
    const maps = answered();
    run(CLASSED, toolsOf(maps));
    const filters: LayerFilter[] = [{ field: 'kind', test: { is: 'one-of', values: ['vélo'] } }];
    const { steps, definition } = run(pageWith({ layers: [{ ...styled(classed), filters }] }), toolsOf(maps));
    expect(steps.every(isApplied)).toBe(true);
    expect(mapIn(definition).layers[0]?.filters).toEqual(filters);
    const asked = maps.answerTo.mock.calls.map(([question]) => question.filters);
    expect(asked[0]).toEqual([]);
    expect(asked.at(-1)).toEqual(filters);
  });
  it('nothing is applied to a layer or a map that went away', () => {
    const gone = toolsOf({ ...answered(), seen: new Map([['map', seenOf([ROADS])]]) });
    const { steps, definition } = run(CLASSED, gone);
    expect(steps.some(isApplied)).toBe(false);
    expect(definition).toEqual(CLASSED);
    const page = definitionOf();
    expect(run(page, toolsOf(answered())).steps).toMatchObject([{ refused: 'gone' }, { refused: 'gone' }]);
  });
});
