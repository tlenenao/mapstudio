import {
  type AppSettings,
  type BlockOf,
  type LayerFacts,
  neutralLayer,
  type PolicyProblem,
  policyProblems,
  printableProblems,
  protectedLayers,
} from '@mapstudio/core';
import type { BlockProblem, Composition } from '../page/compose.ts';
import type { SeenMap } from '../page/maps.ts';
import { printTexts } from '../texts/print.ts';

export type CheckSettings = Pick<AppSettings, 'policies' | 'indicators' | 'maps'>;

/**
 * What stops the print of a map, and what the person should only know. A layer that a policy refuses stops it even when
 * it is hidden: its server would still be told to the print.
 */
export function mapProblems(
  { id, layers }: Pick<BlockOf<'map'>, 'id' | 'layers'>,
  seen: Pick<SeenMap, 'layers' | 'background' | 'print'>,
  { policies, indicators, maps }: CheckSettings,
): BlockProblem[] {
  const limits = { ...maps, protectedLayers: protectedLayers(indicators) };
  const refusalsOf = (facts: LayerFacts, name: string) => {
    const own = layers.find(({ key }) => key === facts.key);
    const found = policyProblems({ setting: own ?? neutralLayer(facts.key, null), facts }, policies, limits);
    // Without a setting, there is no other layer that it was made for.
    const kinds = new Set<PolicyProblem['kind']>(found.map(({ kind }) => kind));
    if (!own) kinds.delete('other-layer');
    return [...kinds].map(
      (kind): BlockProblem => ({ block: id, kind: 'map-print', detail: printTexts.refused(name, kind) }),
    );
  };
  const titles = new Map(seen.layers.map(({ facts }) => [facts.key, facts.title]));
  const printed = printableProblems(seen.print).map(({ level, kind, layer }): BlockProblem => {
    const title = layer === null ? null : (titles.get(layer) ?? '');
    if (level === 'blocking')
      return {
        ...{ block: id, kind: 'map-print', detail: printTexts.lost(title, kind) },
        ...(layer !== null && { layer }),
      };
    const isLook = kind === 'unchecked-theme' && title !== null;
    return {
      ...{ block: id, kind: 'map-image' },
      detail: isLook ? printTexts.toCheck(title) : printTexts.asImage(title),
    };
  });
  const all = [
    ...seen.layers.flatMap(({ facts }) => refusalsOf(facts, facts.title)),
    // A setting with the key of one of its layers would say nothing of it.
    ...seen.background.flatMap((facts) =>
      refusalsOf({ ...facts, key: `background ${facts.key}` }, facts.title || printTexts.background),
    ),
    ...printed,
  ];
  return all.filter(({ detail }, i) => i === all.findIndex((other) => other.detail === detail));
}

/** Of all the maps of the pages. One that has not said what it holds yet is waited for by the print. */
export const pageProblems = ({ definition, maps }: Composition, settings: CheckSettings): BlockProblem[] =>
  definition.pages
    .flatMap(({ blocks }) => blocks)
    .flatMap((block) => {
      const seen = block.type === 'map' && maps?.get(block.id);
      return seen ? mapProblems(block, seen, settings) : [];
    });
