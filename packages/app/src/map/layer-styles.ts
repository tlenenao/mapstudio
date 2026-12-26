import {
  type BlockOf,
  type DefinitionError,
  isLayerAddress,
  type LayerFacts,
  type LayerSetting,
  layerSettingSchema,
  neutralLayer,
  sameExactAddress,
} from '@mapstudio/core';
import { blockOf } from '../editor/announce.ts';
import type { EditorStore } from '../editor/store.ts';
import { panelTexts } from '../texts/map-panel.ts';
import type { Styles } from './restyle.ts';

type Source = Pick<LayerFacts, 'key' | 'url' | 'sublayers'>;
/** The address that a setting of this layer holds. Null: not a feature layer. */
export const addressOf = ({ url, sublayers }: Source): string | null =>
  url !== null && sublayers?.length === 0 && isLayerAddress(url) ? url : null;
const isOf = ({ url }: LayerSetting, layer: Source) => {
  const address = addressOf(layer);
  return url === null || address === null ? url === address : sameExactAddress(url, address);
};
/** The setting of a layer. Not one that was made for another address: the map leaves it out. */
export const settingOf = ({ layers }: Pick<BlockOf<'map'>, 'layers'>, layer: Source): LayerSetting | null =>
  layers.find((one) => one.key === layer.key && isOf(one, layer)) ?? null;

/**
 * Changes the setting of a layer, made when there is none. The settings say the order of the map, over the layers
 * that have none: those above this one then get theirs too, or it would pass over them.
 */
export function changeLayer(
  block: BlockOf<'map'>,
  facts: readonly Source[],
  key: string,
  recipe: (setting: LayerSetting) => void,
): void {
  const at = facts.findIndex((layer) => layer.key === key);
  const layer = facts[at];
  if (!layer) return;
  const fresh = (one: Source) => neutralLayer(one.key, addressOf(one));
  const known = block.layers.findIndex((one) => one.key === key);
  if (known < 0)
    block.layers.unshift(
      ...facts
        .slice(at)
        .filter((one) => !block.layers.some((setting) => setting.key === one.key))
        .map(fresh)
        .filter((setting) => layerSettingSchema.safeParse(setting).success),
    );
  else if (!isOf(block.layers[known] as LayerSetting, layer)) block.layers[known] = fresh(layer);
  const setting = block.layers.find((one) => one.key === key);
  if (setting) recipe(setting);
}

/** The layers in the same group, or in none, from the bottom to the top. */
export const siblingsOf = (facts: readonly LayerFacts[], group: string | undefined): LayerFacts[] =>
  facts.filter((layer) => layer.group === group);
/** `to`: its place among the layers of its group, from the bottom. */
export function moveLayer(
  block: BlockOf<'map'>,
  facts: readonly LayerFacts[],
  key: string,
  to: number,
): void {
  const keys = siblingsOf(facts, facts.find((layer) => layer.key === key)?.group).map(({ key }) => key);
  const from = keys.indexOf(key);
  const lowest = keys[Math.min(from, to)];
  if (from < 0 || from === to || lowest === undefined || to >= keys.length) return;
  // It and those above it then all have a setting, whose order is that of the map.
  changeLayer(block, facts, lowest, () => {});
  const order = keys.toSpliced(from, 1).toSpliced(to, 0, key);
  const places = block.layers.flatMap(({ key }, i) => (order.includes(key) ? [i] : []));
  const sorted = places
    .map((i) => block.layers[i] as LayerSetting)
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  places.forEach((place, i) => {
    block.layers[place] = sorted[i] as LayerSetting;
  });
}

const nameIn = (url: string) => {
  const [, service = url, number = ''] = /([^/]+)\/\w+Server\/(\d+)$/i.exec(url) ?? [];
  return `${service.replaceAll('_', ' ')} ${number}`.trim();
};
/** What the map said of its layers, with what was added, removed or moved since, from the bottom to the top. */
export function layersNow(facts: readonly LayerFacts[], block: Pick<BlockOf<'map'>, 'layers'>): LayerFacts[] {
  const added = block.layers.filter((setting) => setting.added);
  const known = facts.filter((layer) => !layer.added || added.some(({ key }) => key === layer.key));
  const waiting = added.flatMap(({ key, url }): LayerFacts[] =>
    url === null || known.some((layer) => layer.key === key)
      ? []
      : [
          {
            ...{ key, url, title: nameIn(url), geometry: null, fields: [], nameField: null, sublayers: [] },
            ...{ problem: null, added: true },
          },
        ],
  );
  const rank = (layer: LayerFacts) => {
    const setting = settingOf(block, layer);
    return setting ? block.layers.indexOf(setting) : -1;
  };
  const inside = (group: string | undefined): LayerFacts[] =>
    siblingsOf([...known, ...waiting], group)
      .sort((a, b) => rank(a) - rank(b))
      .flatMap((layer) => [layer, ...(layer.key === '' ? [] : inside(layer.key))]);
  return inside(undefined).map((layer) =>
    // Without a title, its service says its name.
    layer.title || !layer.added || !layer.url ? layer : { ...layer, title: nameIn(layer.url) },
  );
}

/** Why a definition refused a change of its map. */
export const limitOf = ({ issues }: DefinitionError): string =>
  issues.some(({ path }) => path.endsWith('/layers')) ? panelTexts.tooManyLayers : panelTexts.full;

/** The styles of the maps of a page, in its definition: each choice is one step of undo. */
export function createStyles(store: EditorStore, factsOf: (block: string) => readonly LayerFacts[]): Styles {
  const layerOf = (block: string, key: string) => factsOf(block).find((layer) => layer.key === key);
  return {
    facts: layerOf,
    get(id, key) {
      const block = blockOf(store.getState().history.definition, id);
      const layer = layerOf(id, key);
      return block?.type === 'map' && layer ? (settingOf(block, layer)?.style ?? null) : null;
    },
    set(id, key, style, why) {
      store.getState().change(panelTexts.steps[why === 'refresh' ? 'refresh' : 'style'], (draft) => {
        const block = blockOf(draft, id);
        if (block?.type === 'map')
          changeLayer(block, factsOf(id), key, (setting) => {
            setting.style = style;
          });
      });
    },
    onUndo: (listener) =>
      store.subscribe(({ history }, before) => {
        if (history.future.length > before.history.future.length) listener();
      }),
  };
}
