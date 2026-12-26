import { setImmediate as pause } from 'node:timers/promises';
import {
  type Definition,
  type DrawnLayer,
  type FilterContext,
  type LayerThreshold,
  MAX_MAPS,
  mayWriteOn,
  ofFewRows,
  ownIndicatorsOf,
  type Page,
  type PrintTemplate,
  protectedLayers,
  type RefusalKind,
  refSchema,
  requestsIn,
  type Source,
  USUAL_BASEMAP,
  type WebMap,
} from '@mapstudio/core';
import type { FastifyRequest } from 'fastify';
import type { createCatalogue } from '../catalogue/store.ts';
import type { Deployment } from '../deployment.ts';
import { ApiFailure } from '../failure.ts';
import { itemsOf, mapsOf, type Rules, refusalsOf } from './check.ts';
import { addedSource, holdsPopup, printedLayer, printProblem } from './printed.ts';
import { webMapOf } from './web-map.ts';

/** The exact versions of the indicators that a definition reads, wherever they are in it. */
function indicatorsOf(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value !== 'object' || value === null) return found;
  const { indicator, with: others } = value as { indicator?: unknown; with?: unknown };
  for (const ref of [indicator, ...(Array.isArray(others) ? others : [])])
    if (refSchema.safeParse(ref).success) found.add(ref as string);
  for (const child of Object.values(value)) indicatorsOf(child, found);
  return found;
}

// In place of the item of a web map.
const PRINTED = 'template';
const WHOLE = { source: { from: 'web-map' }, opacity: 1, grey: false } as const;
const textOf = (value: unknown) => (typeof value === 'string' ? value : '');
// It may be the threshold of any layer.
const ANY: readonly LayerThreshold[] = [{ layer: '', threshold: 1 }];
const DAY_MS = 86_400_000;

type Asked = Pick<FastifyRequest, 'log' | 'seeMap'>;
export type Judge = ReturnType<typeof createJudge>;

/** Judges the maps of a definition as the person who asks sees them, or throws `style-refused`. */
export function createJudge(
  catalogue: ReturnType<typeof createCatalogue>,
  { maps }: Deployment,
  now: () => Date,
) {
  async function rulesFor(
    { log, seeMap }: Asked,
    definition: Definition,
    isFresh: boolean,
  ): Promise<Rules & { isWhole: boolean }> {
    // It bounds what one request asks of the Portal: for each page, 4 maps and 4 basemaps, with 10 items each.
    const shown = definition.pages.flatMap((page) =>
      itemsOf({ ...definition, pages: [page] }, maps).slice(0, MAX_MAPS),
    );
    const items = new Set(shown.flatMap(({ items }) => items));
    const seen = await Promise.all(
      [...items].map(async (item) => [item, await seeMap(item, isFresh)] as const),
    );
    // Last: a threshold published while the Portal answers counts.
    const { policies, indicators, isWhole } = await catalogue.protection(indicatorsOf(definition.pages), log);
    return { policies, maps, isWhole, protectedLayers: protectedLayers(indicators), seen: new Map(seen) };
  }
  /** More maps in a page than the editor allows, blank or not, unless it had as many `before`: one can always go. */
  function refuseMany(definition: Definition, before: Definition | null): void {
    const mapsIn = (page: Page) => mapsOf({ ...definition, pages: [page] });
    for (const page of definition.pages) {
      const shown = mapsIn(page);
      const [first] = shown.slice(MAX_MAPS);
      const old = before?.pages.find(({ id }) => id === page.id);
      if (first && !(old && shown.length <= mapsIn(old).length))
        throw new ApiFailure('style-refused', { block: first.id, path: '/webmap', kind: 'too-many-maps' });
    }
  }
  async function refuse(definition: Definition, rules: Rules, before: Definition | null): Promise<void> {
    const passed = new Set<DrawnLayer>();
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
  /** All that this map draws, or why the service could not see a part of it. */
  async function sourcesOf(
    asked: Asked,
    {
      webmap,
      layers,
      basemap: { source },
    }: Extract<Definition['pages'][number]['blocks'][number], { type: 'map' }>,
    { seen }: Rules,
  ): Promise<Source[] | 'map-not-seen' | 'map-too-large'> {
    const found = layers.filter(({ added }) => added).map(addedSource);
    const isOwn = source.from === 'web-map';
    const add = (map: WebMap | 'too-large' | null | undefined, isWanted: (one: Source) => boolean) => {
      if (!map || map === 'too-large') return map ? 'map-too-large' : 'map-not-seen';
      found.push(...map.sources.filter(isWanted));
      return null;
    };
    const why = webmap === null ? null : add(seen.get(webmap), ({ isBase }) => isOwn || !isBase);
    if (why) return why;
    if (source.from === 'web-map' || source.from === 'none') return found;
    const item = source.from === 'item' ? source.item : maps.basemap;
    const base = item === null ? await asked.seeMap(USUAL_BASEMAP, false) : seen.get(item);
    return add(base, ({ isBase }) => isBase) ?? found;
  }
  /**
   * A template comes from a browser: it is judged as the web map that it is, then each of its layers must be one that
   * this map draws, with its filter, and with labels that its policy allows.
   */
  async function refuseTemplates(
    asked: Asked,
    definition: Definition,
    rules: Rules,
    prints: readonly PrintTemplate[],
    isAtlas: boolean,
  ): Promise<void> {
    const { entity, period } = definition.parameters;
    const contexts = [0, -DAY_MS, DAY_MS].map(
      (more): FilterContext => ({
        ...{ entity: entity?.code ?? null, period },
        // The day of the page, in its time zone, or before midnight.
        today: new Date(now().getTime() + more).toISOString().slice(0, 10),
      }),
    );
    for (const { page, block } of definition.pages.flatMap((page) =>
      page.blocks.map((block) => ({ page, block })),
    )) {
      const print = prints.find((one) => one.block === block.id);
      if (block.type !== 'map' || !print) continue;
      await pause();
      const refuse = (kind: RefusalKind, layer = ''): never => {
        throw new ApiFailure('style-refused', {
          ...{ block: block.id, path: '/webmap', kind },
          ...(layer && { layer: layer.slice(0, 100) }),
        });
      };
      const written = JSON.parse(print.template);
      const { operationalLayers, tables = [] } = written ?? {};
      const base = written?.baseMap?.baseMapLayers ?? [];
      if (![operationalLayers, base, tables].every(Array.isArray)) return refuse('other-layer');
      if (holdsPopup(written)) refuse('label');
      const layers = [...operationalLayers, ...base, ...tables].map(
        (layer) => printedLayer(layer) ?? refuse('unknown-source', textOf(layer?.id)),
      );
      // It draws the symbols of layers that it names: only those that are printed.
      const legend = written.layoutOptions?.legendOptions?.operationalLayers ?? [];
      const ids = new Set(layers.map(({ id }) => id));
      if (!Array.isArray(legend) || legend.some((one) => !ids.has(one?.id))) refuse('other-layer');
      const drawn = webMapOf({ operationalLayers: layers.flatMap(({ shown }) => shown ?? []) });
      if (!drawn) return refuse('map-too-large');
      const alone = {
        ...definition,
        pages: [{ ...page, blocks: [{ ...block, webmap: PRINTED, layers: [], basemap: WHOLE }] }],
      };
      const seen = new Map([[PRINTED, drawn]]);
      for (const { kind, ...place } of refusalsOf(alone, { ...rules, seen }, null))
        throw new ApiFailure('style-refused', { ...place, kind });

      const sources = await sourcesOf(asked, block, rules);
      const settings = new Map(block.layers.map((setting) => [setting.key, setting]));
      const own = block.webmap === null ? null : rules.seen.get(block.webmap);
      const known = own && own !== 'too-large' ? own.layers : [];
      for (const [i, layer] of layers.entries()) {
        if (i % 50 === 49) await pause();
        const address =
          settings.get(layer.id)?.url ?? known.find(({ key }) => key === layer.id)?.facts.url ?? '';
        const kind = printProblem(layer, address, {
          ...{ sources, settings, contexts, isAtlas },
          policies: rules.policies,
        });
        if (kind) refuse(kind, layer.id);
      }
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
     * Gives the blocks that it judged. The web maps are read again, as they may have changed, unless it `isAgain`: what
     * is printed is then that of the first time. `prints`: the templates of the print service.
     */
    async forExport(
      asked: Asked,
      definition: Definition,
      prints: readonly PrintTemplate[] = [],
      { isAtlas = false, isAgain = false } = {},
    ): Promise<Set<string>> {
      const own = ownIndicatorsOf(definition);
      const refs = indicatorsOf(definition.pages);
      if (own.length + refs.size > 0) {
        const { indicators, isWhole, offered, used } = await catalogue.protection(refs, asked.log);
        const hasFewRows = (published: readonly LayerThreshold[]) =>
          requestsIn(definition).some(({ indicator, with: others, filter }) =>
            [indicator, ...others].some((ref) => {
              const read = used.get(ref);
              return read && ofFewRows(read, filter, published) !== null;
            }),
          );
        const isFiltered = requestsIn(definition).some(({ filter }) => filter !== null);
        if (!isWhole && (own.length > 0 || isFiltered || hasFewRows(ANY)))
          throw new ApiFailure('unavailable', { reason: 'CATALOGUE_CONTENT' });
        const published = protectedLayers(indicators).map(({ url, threshold }) => ({
          layer: url,
          threshold,
        }));
        if (own.some(({ source }) => !mayWriteOn(source.layerUrl, offered, published)))
          throw new ApiFailure('invalid', { reason: 'OWN_STATISTIC' });
        if (hasFewRows(published)) throw new ApiFailure('invalid', { reason: 'FEW_ROWS' });
      }
      const maps = new Set(mapsOf(definition).map(({ id }) => id));
      if (maps.size === 0) return maps;
      refuseMany(definition, null);
      const found = await rulesFor(asked, definition, !isAgain);
      // A map would show the rows of the groups that such a statistic hides.
      const rules = { ...found, protectedLayers: [...found.protectedLayers, ...protectedLayers(own)] };
      if (!rules.isWhole) throw new ApiFailure('unavailable', { reason: 'CATALOGUE_CONTENT' });
      await refuse(definition, rules, null);
      await refuseTemplates(asked, definition, rules, prints, isAtlas);
      return maps;
    },
  };
}
