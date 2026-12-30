import {
  type AppSettings,
  AtlasProtected,
  capacityOf,
  type Definition,
  type DefinitionRecord,
  framedMaps,
  type JobPlan,
  MAX_ATLAS_ENTITIES,
  pageOf,
  planAtlas,
  requestsIn,
  undrawnIn,
  type Zoning,
} from '@mapstudio/core';
import { texts } from '../texts/atlas.ts';

const say = texts.refusals;
export type Offered = Pick<AppSettings, 'zonings' | 'indicators' | 'thresholds'>;
export type Entity = { code: string; name: string };
export type Order = Extract<JobPlan, { kind: 'atlas' }>['order'];

const refsOf = (definition: Definition) =>
  new Set(requestsIn(definition).flatMap((request) => [request.indicator, ...request.with]));
/** Those in which every figure of the page has a value for each entity, that of the page first. */
export function zoningsOf(definition: Definition, { zonings, indicators }: Offered): Zoning[] {
  const refs = refsOf(definition);
  const read = indicators.filter(({ id, version }) => refs.has(`${id}@${version}`));
  const own = definition.parameters.entity?.level;
  return zonings
    .filter(({ id }) => read.every(({ entityFields }) => Object.hasOwn(entityFields, id)))
    .toSorted((a, b) => Number(b.id === own) - Number(a.id === own));
}

/** What no choice of entities would change. The service checks it all again, with the thresholds of that moment. */
export function refusalOf({ access, definition }: DefinitionRecord, offered: Offered): string | null {
  if (access !== 'own') return say['not-own'];
  if (undrawnIn(definition)) return say.pages;
  if (isProtected(definition, offered)) return say.protected;
  return zoningsOf(definition, offered).length === 0 ? say['no-zoning'] : null;
}

/** A small count hidden for one entity could be found again with the others. */
export const isProtected = (definition: Definition, offered: Offered): boolean =>
  pagesOf(definition, offered, []) === 'protected';

function pagesOf(definition: Definition, { indicators, thresholds }: Offered, entities: readonly Entity[]) {
  const options = {
    ...{ order: { by: 'name' as const }, summary: true, index: true, synthesis: false },
    indicator: null,
  };
  const refs = refsOf(definition);
  // An older version is not offered here: only the service can judge it. It then reads what the others do.
  const known = indicators.filter(({ id, version }) => refs.has(`${id}@${version}`));
  const missing = [...refs].filter((ref) => !known.some(({ id, version }) => ref === `${id}@${version}`));
  const stand = missing.map((ref) => {
    const [id = '', version] = ref.split('@');
    return { ...NEUTRAL, id, version: Number(version) };
  });
  try {
    return planAtlas(
      { definition, catalogue: { indicators: [...known, ...stand], thresholds } },
      entities.map((entity) => ({ ...entity, value: null })),
      options,
      capacityOf(definition.parameters.format),
    ).map(({ length }) => length);
  } catch (error) {
    if (error instanceof AtlasProtected) return 'protected' as const;
    throw error;
  }
}
const NEUTRAL = {
  decimals: 0,
  disclosureThreshold: null,
  references: [],
  measure: { kind: 'count' as const },
  source: { layerUrl: '', label: '' },
};

/** `refusal`: why these entities make no atlas. */
export function judged(
  definition: Definition,
  offered: Offered,
  zoning: Zoning | undefined,
  chosen: readonly Entity[],
): { pages: number; refusal: string | null } {
  // Its maps would all show the same place.
  if (zoning && !zoning.hasShapes && framedMaps(pageOf(definition, 0).blocks).framed.length > 0)
    return { pages: 0, refusal: say['no-outlines'](zoning.plural) };
  if (chosen.length === 0) return { pages: 0, refusal: say.nothing };
  if (chosen.length > MAX_ATLAS_ENTITIES) return { pages: 0, refusal: say['too-many'](MAX_ATLAS_ENTITIES) };
  const volumes = pagesOf(definition, offered, chosen);
  if (volumes === 'protected') return { pages: 0, refusal: say.protected };
  const [pages = 0, ...others] = volumes;
  return { pages, refusal: others.length > 0 ? say['too-long'] : null };
}
