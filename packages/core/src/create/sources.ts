import { type Definition, type Indicator, ownIndicatorsOf, type Zoning } from '../schema/index.ts';
import { requestsIn } from './requests.ts';

const refOf = ({ id, version }: Indicator) => `${id}@${version}`;

/** The references of the indicators of the catalogue that the page reads, each once. */
export function indicatorsOf(definition: Definition): string[] {
  const own = ownIndicatorsOf(definition).map(refOf);
  const read = requestsIn(definition).flatMap((request) => [request.indicator, ...request.with]);
  return [...new Set(read)].filter((ref) => !own.includes(ref));
}

/** Every text under this name, wherever it is. */
function textsIn(value: unknown, name: string): string[] {
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, one]) =>
    key === name && typeof one === 'string' ? [one] : textsIn(one, name),
  );
}

/**
 * The addresses of the layers whose figures are on the page, each once: every `layerUrl` of what its requests read,
 * then of the zonings that they or the page name, and of those above them. Throws when an indicator is not in the
 * list: a layer left out would open a file to a person who has no right to that layer. In doubt, one too many.
 * A map block only names its web map: its layers are not here. Nor is anything of an image or of a text.
 */
export function sourcesOf(
  definition: Definition,
  indicators: readonly Indicator[],
  zonings: readonly Zoning[],
): string[] {
  const known = new Map(
    [...indicators, ...ownIndicatorsOf(definition)].map((indicator) => [refOf(indicator), indicator]),
  );
  const read = requestsIn(definition).flatMap((request) => {
    const grouped = textsIn(request, 'dimension');
    return [request.indicator, ...request.with].map((ref, i) => {
      const indicator = known.get(ref);
      if (!indicator) throw new Error(`Unknown indicator ${ref}`);
      return {
        ...indicator,
        // The others are not asked for.
        references: indicator.references.filter(({ id }) => i === 0 && id === request.reference),
        dimensions: indicator.dimensions.filter(({ id }) => grouped.includes(id)),
      };
    });
  });
  // The loop also goes through those that it adds: the zoning above each one.
  const levels = new Set(['level', 'zoning'].flatMap((name) => textsIn([definition, read], name)));
  const zoned: Zoning[] = [];
  for (const level of levels) {
    // One that is not configured has no layer to read.
    const zoning = zonings.find(({ id }) => id === level);
    if (!zoning) continue;
    zoned.push(zoning);
    for (const above of textsIn(zoning, 'zoning')) levels.add(above);
  }
  return [...new Set(textsIn([read, zoned], 'layerUrl'))];
}
