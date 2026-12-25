import type { Definition, Indicator } from '../schema/index.ts';
import { requestsIn } from './requests.ts';

const refOf = ({ id, version }: Indicator) => `${id}@${version}`;

/** The references of the indicators that the page reads, each once. */
export const indicatorsOf = (definition: Definition): string[] => [
  ...new Set(requestsIn(definition).flatMap((request) => [request.indicator, ...request.with])),
];

/**
 * The addresses of the layers whose figures are on the page, each once. Throws when an indicator is not in the list:
 * a layer left out would open a file to a person who has no right to that layer.
 * A map block only names its web map: its layers are not here.
 */
export function sourcesOf(definition: Definition, indicators: readonly Indicator[]): string[] {
  const known = new Map(indicators.map((indicator) => [refOf(indicator), indicator]));
  const find = (ref: string) => {
    const indicator = known.get(ref);
    if (!indicator) throw new Error(`Unknown indicator ${ref}`);
    return indicator;
  };
  const addresses = requestsIn(definition).flatMap((request) => {
    const indicator = find(request.indicator);
    const reference = indicator.references.find(({ id }) => id === request.reference);
    return [indicator.source, reference?.source, ...request.with.map((ref) => find(ref).source)].flatMap(
      (source) => (source ? [source.layerUrl] : []),
    );
  });
  return [...new Set(addresses)];
}
