import { type Definition, protectedLayers, refSchema } from '@mapstudio/core';
import type { FastifyRequest } from 'fastify';
import type { createCatalogue } from '../catalogue/store.ts';
import type { Deployment } from '../deployment.ts';
import { ApiFailure } from '../failure.ts';
import { itemsOf, mapsOf, type Rules, refusalsOf } from './check.ts';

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
  ): Promise<Rules & { isWhole: boolean }> {
    // All at once. Beyond what the reader takes, a map is not seen.
    const seeing = Promise.all(
      [...itemsOf(definition, maps)].map(async (item) => [item, await seeMap(item)] as const),
    );
    const [{ policies, indicators, isWhole }, seen] = await Promise.all([
      // The version that the page reads still hides its small numbers, whatever was published since.
      catalogue.protection([...indicatorsOf(definition.pages)], log),
      seeing,
    ]);
    return { policies, maps, isWhole, protectedLayers: protectedLayers(indicators), seen: new Map(seen) };
  }
  function refuse(definition: Definition, rules: Rules, before: Definition | null): void {
    // The first one: the others are found by the panel.
    for (const { kind, ...place } of refusalsOf(definition, rules, before))
      throw new ApiFailure('style-refused', { ...place, kind });
  }
  return {
    /** To call outside a transaction: it waits for the Portal. What it gives judges a change, inside one. */
    async forChange(asked: Asked, next: Definition) {
      const rules = await rulesFor(asked, next);
      return (before: Definition, now: Definition): void => refuse(now, rules, before);
    },
    async forExport(asked: Asked, definition: Definition): Promise<void> {
      if (mapsOf(definition).length === 0) return;
      const rules = await rulesFor(asked, definition);
      if (!rules.isWhole) throw new ApiFailure('unavailable', { reason: 'CATALOGUE_CONTENT' });
      refuse(definition, rules, null);
    },
  };
}
