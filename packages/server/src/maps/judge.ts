import { setImmediate as pause } from 'node:timers/promises';
import { type Definition, MAX_MAPS, type Page, protectedLayers, refSchema } from '@mapstudio/core';
import type { FastifyRequest } from 'fastify';
import type { createCatalogue } from '../catalogue/store.ts';
import type { Deployment } from '../deployment.ts';
import { ApiFailure } from '../failure.ts';
import { itemsOf, mapsOf, type Rules, refusalsOf } from './check.ts';
import type { Drawn } from './web-map.ts';

/** The exact versions of the indicators that a definition reads, wherever they are in it. */
function indicatorsOf(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value !== 'object' || value === null) return found;
  const { indicator, with: others } = value as { indicator?: unknown; with?: unknown };
  for (const ref of [indicator, ...(Array.isArray(others) ? others : [])])
    if (refSchema.safeParse(ref).success) found.add(ref as string);
  for (const child of Object.values(value)) indicatorsOf(child, found);
  return found;
}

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
      // It bounds what one request asks of the Portal: for each page, 4 maps and 4 basemaps, with 10 items each.
      definition.pages
        .flatMap((page) => itemsOf({ ...definition, pages: [page] }, maps).slice(0, MAX_MAPS))
        .flatMap(({ items }) => items),
    );
    const seeing = Promise.all([...items].map(async (item) => [item, await seeMap(item, isFresh)] as const));
    const [{ policies, indicators, isWhole }, seen] = await Promise.all([
      // The version that the page reads still hides its small numbers, whatever was published since.
      catalogue.protection(indicatorsOf(definition.pages), log),
      seeing,
    ]);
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
  return {
    /** To call outside a transaction: it waits for the Portal. What it gives judges a change, inside one. */
    async forChange(asked: Asked, next: Definition) {
      const rules = await rulesFor(asked, next, false);
      return async (before: Definition, now: Definition): Promise<void> => {
        refuseMany(now, before);
        await refuse(now, rules, before);
      };
    },
    /** Gives the blocks that it judged. The web maps are read again: they may have changed. */
    async forExport(asked: Asked, definition: Definition): Promise<Set<string>> {
      const maps = new Set(mapsOf(definition).map(({ id }) => id));
      if (maps.size === 0) return maps;
      refuseMany(definition, null);
      const rules = await rulesFor(asked, definition, true);
      if (!rules.isWhole) throw new ApiFailure('unavailable', { reason: 'CATALOGUE_CONTENT' });
      await refuse(definition, rules, null);
      return maps;
    },
  };
}
