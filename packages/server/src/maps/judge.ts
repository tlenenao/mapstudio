import { setImmediate as pause } from 'node:timers/promises';
import {
  canReadAddress,
  type Definition,
  layerId,
  MAX_MAPS,
  type PrintTemplate,
  protectedLayers,
  refSchema,
} from '@mapstudio/core';
import type { FastifyRequest } from 'fastify';
import type { createCatalogue } from '../catalogue/store.ts';
import type { Deployment } from '../deployment.ts';
import { ApiFailure } from '../failure.ts';
import { itemsOf, mapsOf, type Rules, refusalsOf } from './check.ts';
import { type Drawn, type WebMap, webMapOf } from './web-map.ts';

/** The exact versions of the indicators that a definition reads, wherever they are in it. */
function indicatorsOf(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value !== 'object' || value === null) return found;
  const { indicator, with: others } = value as { indicator?: unknown; with?: unknown };
  for (const ref of [indicator, ...(Array.isArray(others) ? others : [])])
    if (refSchema.safeParse(ref).success) found.add(ref as string);
  for (const child of Object.values(value)) indicatorsOf(child, found);
  return found;
}

// The names that the print service gives to what a web map has under another one.
const PRINTED_KINDS: Partial<Record<string, string>> = { wms: 'WMS', wmts: 'WebTiledLayer' };
/** What a template makes the print service draw, read as a web map is. Null: nobody can say. */
function printedBy(template: string): WebMap | null {
  // Servers that want a token, not layers.
  const written = JSON.parse(template, (key, value) => (key === 'additionalTokens' ? undefined : value));
  const layers = written?.operationalLayers;
  if (!Array.isArray(layers)) return null;
  for (const layer of layers) {
    const kind = PRINTED_KINDS[layer?.layerType ?? layer?.type];
    if (kind) layer.layerType = kind;
  }
  return webMapOf(written);
}
// In place of the item of a web map.
const PRINTED = 'template';
const WHOLE = { source: { from: 'web-map' }, opacity: 1, grey: false } as const;
const addressesOf = ({ facts: { url, sublayers } }: Drawn) =>
  [...(url === null ? [] : [url]), ...(sublayers ?? [])].filter(canReadAddress);

type Asked = Pick<FastifyRequest, 'log' | 'seeMap'>;
export type Judge = ReturnType<typeof createJudge>;

/** Judges the maps of a definition as the person who asks sees them, or throws `style-refused`. */
export function createJudge(catalogue: ReturnType<typeof createCatalogue>, { maps }: Deployment) {
  async function rulesFor(
    { log, seeMap }: Asked,
    definition: Definition,
    isFresh: boolean,
  ): Promise<Rules & { isWhole: boolean }> {
    const items = new Set(
      itemsOf(definition, maps)
        // It bounds what one request asks of the Portal: 4 maps and 4 basemaps, with 10 items each.
        .slice(0, MAX_MAPS)
        .flatMap(({ items }) => items),
    );
    const seeing = Promise.all([...items].map(async (item) => [item, await seeMap(item, isFresh)] as const));
    const [{ policies, indicators, isWhole }, seen] = await Promise.all([
      catalogue.protection(indicatorsOf(definition.pages), log),
      seeing,
    ]);
    return { policies, maps, isWhole, protectedLayers: protectedLayers(indicators), seen: new Map(seen) };
  }
  /** More maps than the editor allows, blank or not, unless `before` had as many: removing one is always allowed. */
  function refuseMany(definition: Definition, before: Definition | null): void {
    const shown = mapsOf(definition);
    const [first] = shown.slice(MAX_MAPS);
    if (first && !(before && shown.length <= mapsOf(before).length))
      throw new ApiFailure('style-refused', { block: first.id, path: '/webmap', kind: 'too-many-maps' });
  }
  async function refuse(definition: Definition, rules: Rules, before: Definition | null): Promise<void> {
    const passed = new Set<Drawn>();
    for (const page of definition.pages)
      for (const block of page.blocks) {
        if (block.type !== 'map') continue;
        const one = { ...definition, pages: [{ ...page, blocks: [block] }] };
        // The first one: the others are found by the panel.
        for (const { kind, ...place } of refusalsOf(one, rules, before, passed))
          throw new ApiFailure('style-refused', { ...place, kind });
        // Two hundred large maps would hold the service for a second.
        await pause();
      }
  }
  /**
   * A template comes from a browser: it is judged as the web map that it is. It may not have a layer that this map has
   * not either, as far as the Portal says all that the map has. An added layer is one of the map.
   */
  async function refuseTemplates(
    definition: Definition,
    rules: Rules,
    prints: readonly PrintTemplate[],
  ): Promise<void> {
    const shown = new Map(itemsOf(definition, maps).map(({ block, items }) => [block, items]));
    const [page = { id: '', blocks: [] }] = definition.pages;
    for (const block of page.blocks) {
      const print = prints.find((one) => one.block === block.id);
      if (block.type !== 'map' || !print) continue;
      await pause();
      const drawn = printedBy(print.template);
      const alone = {
        ...definition,
        pages: [{ ...page, blocks: [{ ...block, webmap: PRINTED, layers: [], basemap: WHOLE }] }],
      };
      const seen = new Map([[PRINTED, drawn ?? ('too-large' as const)]]);
      for (const { kind, ...place } of refusalsOf(alone, { ...rules, seen }, null))
        throw new ApiFailure('style-refused', { ...place, kind });

      const items = (shown.get(block.id) ?? []).map((item) => rules.seen.get(item));
      const all = items.flatMap((one) =>
        one && one !== 'too-large' ? [...one.layers, ...one.basemap] : [null],
      );
      if (!drawn || all.some((one) => one === null || one.facts.sublayers === null)) continue;
      const known = new Set([
        ...all.flatMap((one) => (one ? addressesOf(one) : [])).map(layerId),
        ...block.layers.flatMap(({ added, url }) => (added && url ? [layerId(url)] : [])),
      ]);
      // A map may name a service, whose first layer the browser then draws.
      const isKnown = (id: string) => known.has(id) || known.has(id.slice(0, id.lastIndexOf('/') + 1));
      const other = [...drawn.layers, ...drawn.basemap].find(
        (one) => !addressesOf(one).map(layerId).every(isKnown),
      );
      if (other)
        throw new ApiFailure('style-refused', {
          ...{ block: block.id, path: '/webmap', kind: 'other-layer' },
          ...(other.key && { layer: other.key }),
        });
    }
  }
  return {
    /** To call outside a transaction: it waits for the Portal. What it gives judges a change, inside one. */
    async forChange(asked: Asked, next: Definition) {
      const rules = await rulesFor(asked, next, false);
      return async (before: Definition, now: Definition): Promise<void> => {
        refuseMany(now, before);
        await refuse(now, rules, before);
      };
    },
    /**
     * Gives the blocks that it judged. The web maps are read again: they may have changed. `prints`: the templates that
     * the print service will be given for them.
     */
    async forExport(
      asked: Asked,
      definition: Definition,
      prints: readonly PrintTemplate[] = [],
    ): Promise<Set<string>> {
      const maps = new Set(mapsOf(definition).map(({ id }) => id));
      if (maps.size === 0) return maps;
      refuseMany(definition, null);
      const rules = await rulesFor(asked, definition, true);
      if (!rules.isWhole) throw new ApiFailure('unavailable', { reason: 'CATALOGUE_CONTENT' });
      await refuse(definition, rules, null);
      await refuseTemplates(definition, rules, prints);
      return maps;
    },
  };
}
