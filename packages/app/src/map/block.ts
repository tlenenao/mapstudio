import { type Block, neutralBasemap, newMapBlock } from '@mapstudio/core';
import { blockOf } from '../editor/announce.ts';
import type { EditorStore } from '../editor/store.ts';
import { mapTexts } from '../texts/map.ts';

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
