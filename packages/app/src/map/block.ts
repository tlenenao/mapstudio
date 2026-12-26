import { type Block, isLayerAddress, neutralBasemap, neutralLayer, newMapBlock } from '@mapstudio/core';
import { blockOf } from '../editor/announce.ts';
import type { EditorStore } from '../editor/store.ts';
import type { SeenMap } from '../page/maps.ts';
import { mapTexts } from '../texts/map.ts';
import { printTexts } from '../texts/print.ts';

const MAX_ALT = 1000;
// Until the person writes a better one.
const altOf = (title: string) => title.trim().slice(0, MAX_ALT) || null;

/** `webmap` null: a blank map. */
export const mapBlock = (id: string, webmap: string | null, title: string): Block => ({
  ...newMapBlock(id, { mode: 'grid', slot: 'main', order: 0, span: null }, webmap),
  alt: altOf(title),
});
/** Another web map in this block. Its place, its description and its layers were those of the one before. */
export function pickMap(store: EditorStore, id: string, webmap: string | null, title: string): void {
  store.getState().change(mapTexts.settings.picked, (draft) => {
    const block = blockOf(draft, id);
    if (block?.type !== 'map') return;
    // A blank map has no background of its own.
    if ((block.webmap === null) !== (webmap === null)) block.basemap.source = neutralBasemap(webmap);
    const layers = block.layers.filter(({ added }) => added);
    Object.assign(block, { webmap, extent: 'auto', alt: altOf(title), layers });
  });
}
/** On the page and in the file. Its other settings stay, for the day it is shown again. */
export function hideLayer(store: EditorStore, id: string, key: string, seen: SeenMap | undefined): void {
  store.getState().change(printTexts.hide, (draft) => {
    const block = blockOf(draft, id);
    if (block?.type !== 'map') return;
    const own = block.layers.find((layer) => layer.key === key);
    if (own) own.visible = false;
    else {
      const url = seen?.layers.find(({ facts }) => facts.key === key)?.facts.url ?? null;
      // A setting only holds the address of a feature layer.
      const hidden = { ...neutralLayer(key, url && isLayerAddress(url) ? url : null), visible: false };
      block.layers.unshift(hidden);
    }
  });
}
