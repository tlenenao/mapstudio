import {
  type BlockOf,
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
