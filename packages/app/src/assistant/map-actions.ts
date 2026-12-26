import {
  type AppSettings,
  type BlockOf,
  changeSpec,
  type Definition,
  diagnose,
  edit,
  inGrey,
  type LayerFacts,
  type LayerFilter,
  type LayerSetting,
  type MapAction,
  type MapStyle,
  needsOf,
  neutralSpec,
  policyFor,
  policyProblems,
  printableProblems,
  type Renderer,
  resolve,
  type Statistics,
  type StatisticsRequest,
  type StyleRoom,
  type StyleSpec,
} from '@mapstudio/core';
import { blockOf } from '../editor/announce.ts';
import { drawnNow, type LayerStyle, same } from '../map/drawing.ts';
import { MOST, wordsOf } from '../map/FilterFields.tsx';
import { changeLayer, settingOf } from '../map/layer-styles.ts';
import { applyStyle, obstacleOf } from '../map/library.ts';
import { ratiosOf } from '../map/recipes.ts';
import type { SeenMap } from '../page/maps.ts';
import { mapLabels as labels, mapReasons } from '../texts/assistant-maps.ts';
import { obstacleText } from '../texts/map-library.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { whyNotStyled } from '../texts/map-style.ts';
import { printTexts } from '../texts/print.ts';
import { sentence } from '../texts.ts';
import { pageThemeOf } from '../theme.ts';
import type { Applied, Applier, Named, Refused, Tools } from './apply.ts';
import { clean, named } from './names.ts';

type Appliers = { [N in MapAction['do']]: Applier<Named<N>> };
/** What a style asks of a layer, with the rows that the page keeps of it. */
export type Question = {
  block: string;
  layer: string;
  needs: StatisticsRequest;
  filters: readonly LayerFilter[];
  // What the filters follow.
  page: Pick<Definition['parameters'], 'entity' | 'period'>;
};
export type Answer = Statistics | { failed: string };
export type MapTools = {
  /** By block, what each open map says of itself. */
  seen: ReadonlyMap<string, SeenMap>;
  settings: Pick<AppSettings, 'policies' | 'protectedLayers' | 'indicators' | 'maps'>;
  /** Those of the library that the context named, by reference. */
  styles: ReadonlyMap<string, MapStyle>;
  /** `MAP_APPLIERS`: their code comes with the first map. */
  appliers: Appliers;
  /** Null, or absent: not known yet. The step then holds a drawing that is not to be shown. */
  answerTo?: (question: Question) => Answer | null;
};

type OfMap = { block: BlockOf<'map'>; maps: MapTools; seen: SeenMap; facts: readonly LayerFacts[] };
type At = OfMap & {
  chosen: LayerFacts;
  setting: LayerSetting | null;
  room: StyleRoom;
  title: string;
};
function layerAt(id: string, key: string | undefined, definition: Definition, { maps }: Tools): At | null {
  const block = blockOf(definition, id);
  const seen = maps?.seen.get(id);
  if (!maps || !seen || block?.type !== 'map') return null;
  const facts = seen.layers.map((one) => one.facts);
  const chosen = facts.find((one) => one.key === key);
  if (!chosen) return null;
  const { policies, maps: rules } = maps.settings;
  return {
    ...{ block, maps, seen, facts, chosen, setting: settingOf(block, chosen) },
    room: {
      ...{ policy: policyFor(chosen.url ?? '', policies), freeColors: rules.freeColors },
      ...{ layer: chosen, theme: pageThemeOf(definition).theme },
    },
    title: clean(chosen.title) || chosen.key,
  };
}
/** The layer that an action names by its short key. */
function layerOf(action: { block: string; layer: string }, definition: Definition, tools: Tools): At | null {
  const place = tools.layers?.get(action.layer);
  return place?.block === action.block ? layerAt(action.block, place.layer, definition, tools) : null;
}

const refusalOf = (label: string, why: string): Refused => ({ refused: 'map', label, why: sentence(why) });
type Drawn = { style: LayerStyle; isReady: boolean } | { why: string };
/** The same style as the one that the panel makes of these settings. */
function drawnFor({ block, maps, chosen, setting, room }: At, spec: StyleSpec, page: Definition): Drawn {
  const { theme } = room;
  const styleWith = (renderer: Renderer) => ({ from: null, spec, renderer, edited: false });
  try {
    const now = drawnNow(setting?.style ?? null, spec, chosen, theme);
    if (now) return { style: styleWith(now.renderer), isReady: true };
    const { entity, period } = page.parameters;
    const answer = maps.answerTo?.({
      ...{ block: block.id, layer: chosen.key, needs: needsOf(spec) },
      ...{ filters: setting?.filters ?? [], page: { entity, period } },
    });
    if (!answer) {
      const renderer = resolve(neutralSpec('single'), { kind: 'none' }, chosen, theme);
      return { style: styleWith(renderer), isReady: false };
    }
    if ('failed' in answer) return { why: answer.failed };
    return { style: styleWith(resolve(spec, answer, chosen, theme)), isReady: true };
  } catch (error) {
    return { why: whyNotStyled(error) };
  }
}

/** What a print would lose of a map with these settings, in words. */
function lostIn({ layers, basemap }: BlockOf<'map'>, { print, layers: shown }: SeenMap): string[] {
  const facts = {
    ...print,
    basemap: { ...print.basemap, grey: basemap.grey && basemap.source.from !== 'none' },
    layers: print.layers.map((one) => {
      const renderer = layers.find(({ key }) => key === one.key)?.style?.renderer;
      return renderer ? { ...one, renderer: renderer.type, themes: [] } : one;
    }),
  };
  return printableProblems(facts).flatMap(({ level, kind, layer }) => {
    const title = shown.find((one) => one.facts.key === layer)?.facts.title ?? '';
    return level === 'blocking' ? [printTexts.lost(layer === null ? null : title, kind)] : [];
  });
}
/** What refuses these layers once changed, as the panel and the export do. */
function problemIn(before: OfMap, after: Definition, keys: readonly string[]): string | null {
  const { block, maps, seen, facts } = before;
  const next = blockOf(after, block.id);
  if (next?.type !== 'map') return null;
  const { policies, protectedLayers, maps: rules } = maps.settings;
  for (const layer of facts.filter(({ key }) => keys.includes(key))) {
    const setting = settingOf(next, layer);
    const [problem] = setting
      ? policyProblems({ setting, facts: layer }, policies, { ...rules, protectedLayers })
      : [];
    if (problem) return printTexts.refused(layer.title, problem.kind);
  }
  const old = lostIn(block, seen);
  return lostIn(next, seen).find((words) => !old.includes(words)) ?? null;
}
/** What a reader could take wrong. */
function findingsOf({ chosen, room, maps }: At, style: LayerStyle | null | undefined): string[] {
  if (!style?.spec) return [];
  const { spec, renderer } = style;
  const categories = renderer.type === 'uniqueValue' ? renderer.uniqueValueInfos.length : 0;
  const isRatio = ratiosOf(chosen.url, maps.settings.indicators);
  return diagnose(spec, chosen, { theme: room.theme, freeColors: room.freeColors, isRatio, categories }).map(
    ({ kind }) => panelTexts.findings[kind],
  );
}

/** What only this change could mislead with: told, never refused. */
function notesOf(at: At, style: LayerStyle): string[] {
  const old = findingsOf(at, at.setting?.style);
  return findingsOf(at, style).filter((words) => !old.includes(words));
}

type Change = { at: At; recipe: (setting: LayerSetting) => void; style?: LayerStyle };
/** One step for the layers of one map. `isReady`: false, a drawing waits for its statistics: nothing to judge yet. */
function stepOn(
  definition: Definition,
  map: OfMap,
  label: string,
  changes: readonly Change[],
  isReady = true,
  ofMap: (block: BlockOf<'map'>) => void = () => {},
): Applied | Refused {
  const { block, facts } = map;
  const recipe = (draft: Definition) => {
    const target = blockOf(draft, block.id);
    if (target?.type !== 'map') return;
    ofMap(target);
    for (const { at, recipe } of changes) changeLayer(target, facts, at.chosen.key, recipe);
  };
  if (isReady) {
    const { next } = edit(definition, recipe);
    const keys = changes.map(({ at }) => at.chosen.key);
    const why = problemIn(map, next, keys);
    if (why) return refusalOf(label, why);
  }
  const notes = isReady ? changes.flatMap(({ at, style }) => (style ? notesOf(at, style) : [])) : [];
  return { label, blocks: [block.id], recipe, notes: [...new Set(notes)] };
}
const withStyle = (at: At, style: LayerStyle): Change => ({
  ...{ at, style },
  recipe: (setting) => {
    setting.style = style;
  },
});

/** Not yet for the assistant: the person is told where to do it, whatever the words of the model. */
const later =
  <A extends Extract<MapAction, { do: 'set-basemap' | 'set-labels' }>>(
    what: 'basemap' | 'labels',
  ): Applier<A> =>
  ({ block: id }, definition, tools) => {
    const block = blockOf(definition, id);
    return block?.type === 'map' ? refusalOf(labels[what](named(block, tools)), mapReasons[what]) : null;
  };

export const MAP_APPLIERS: Appliers = {
  'set-style': (action, definition, tools) => {
    const at = layerOf(action, definition, tools);
    if (!at) return null;
    const old = at.setting?.style?.spec;
    const spec = changeSpec(old ?? neutralSpec('single'), action.change, at.room);
    // Nothing to change, as in the panel.
    if (!spec || (old && same(spec, old))) return null;
    const nameOf = (name: string) => clean(at.chosen.fields.find((one) => one.name === name)?.alias || name);
    const label = labels.style(at.title, action.change, nameOf);
    const drawn = drawnFor(at, spec, definition);
    if ('why' in drawn) return refusalOf(label, drawn.why);
    return stepOn(definition, at, label, [withStyle(at, drawn.style)], drawn.isReady);
  },
  'use-style': (action, definition, tools) => {
    const at = layerOf(action, definition, tools);
    const style = tools.maps?.styles.get(action.style);
    if (!at || !style) return null;
    const { policies, protectedLayers, maps: rules } = at.maps.settings;
    const label = labels.useStyle(at.title, clean(style.name));
    const obstacle = obstacleOf(
      style,
      at.chosen,
      (setting) =>
        policyProblems({ setting, facts: at.chosen }, policies, { ...rules, protectedLayers })[0]?.kind,
    );
    if (obstacle) return refusalOf(label, obstacleText(obstacle));
    const { spec, renderer, edited } = style;
    return stepOn(definition, at, label, [
      { at, style: { from: null, spec, renderer, edited }, recipe: (setting) => applyStyle(setting, style) },
    ]);
  },
  'filter-layer': (action, definition, tools) => {
    const at = layerOf(action, definition, tools);
    if (!at?.chosen.fields.some(({ name }) => name === action.field)) return null;
    const { field, test: asked } = action;
    let test: LayerFilter['test'];
    if (asked.is === 'one-of') {
      const values = asked.values.flatMap((key) => tools.values?.get(key) ?? []);
      if (values.length < asked.values.length) return null;
      test = { is: 'one-of', values };
    } else test = asked;
    const filter = { field, test };
    const label = labels.filter(
      at.title,
      wordsOf(filter, at.chosen.fields),
      test.is === 'period' ? test.period : null,
    );
    const filters = [...(at.setting?.filters ?? [])];
    // Another year or another value: both together would keep nothing.
    const twin = filters.findIndex((one) => one.field === field && one.test.is === test.is);
    if (twin < 0 && filters.length >= MOST) return refusalOf(label, panelTexts.filter.full);
    filters[twin < 0 ? filters.length : twin] = filter;
    const recipe = (setting: LayerSetting) => void Object.assign(setting, { filters });
    return stepOn(definition, at, label, [{ at, recipe }]);
  },
  'print-in-grey': ({ block: id }, definition, tools) => {
    const block = blockOf(definition, id);
    const { maps } = tools;
    const seen = maps?.seen.get(id);
    if (block?.type !== 'map' || !seen || !maps) return null;
    const label = labels.inGrey(named(block, tools));
    const isGroup = new Set(seen.print.layers.flatMap(({ key, kind }) => (kind === 'group' ? [key] : [])));
    const changes: Change[] = [];
    let isReady = true;
    for (const { facts } of seen.layers) {
      const at = layerAt(id, facts.key, definition, tools);
      if (!at || isGroup.has(facts.key) || !(at.setting?.visible ?? facts.visible ?? true)) continue;
      const old = at.setting?.style?.spec;
      // Its colours are those of the web map, or of an image.
      if (!old) return refusalOf(label, mapReasons.ownColors(at.title));
      const spec = inGrey(old, at.room);
      if (!spec) return refusalOf(label, mapReasons.fixedColors(at.title));
      if (same(spec, old)) continue;
      const drawn = drawnFor(at, spec, definition);
      if ('why' in drawn) return refusalOf(label, drawn.why);
      isReady &&= drawn.isReady;
      changes.push(withStyle(at, drawn.style));
    }
    const facts = seen.layers.map((one) => one.facts);
    return stepOn(definition, { block, maps, seen, facts }, label, changes, isReady, (map) => {
      map.basemap.grey = true;
    });
  },
  'set-basemap': later('basemap'),
  'set-labels': later('labels'),
};
