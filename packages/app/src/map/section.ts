import type { BlockOf, LayerFacts, LayerPolicy, LayerSetting } from '@mapstudio/core';

/** What each part of the panel gets. */
export type MapSection = {
  block: BlockOf<'map'>;
  /** Null: it is as in the web map. */
  layer: LayerSetting | null;
  facts: readonly LayerFacts[];
  /** The chosen one, among `facts`. */
  chosen: LayerFacts;
  policy: LayerPolicy | null;
  /** Of a field, the most frequent first, among what the filters of now keep. */
  valuesOf: (field: string, signal: AbortSignal) => Promise<readonly (string | number)[]>;
  /** One step of undo. The setting of the chosen layer, made if there was none. False: there was no room for it. */
  onChange: (label: string, recipe: (layer: LayerSetting) => void) => boolean;
};
