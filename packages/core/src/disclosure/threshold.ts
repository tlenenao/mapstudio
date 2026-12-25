import { type Indicator, layerId, MIN_PROTECTED_SPREAD_ROWS } from '../schema/index.ts';

/**
 * One threshold for each layer of a page: the highest that an indicator of this page has holds for all those that
 * read the layer, whatever their conditions. Beside a rule, an indicator without any tells what the rule hides: the
 * mean of two rows, or their rank. To call before the results are computed, with every indicator of the page, those
 * of a block with several included; `compute` applies the threshold that it is given, and `protect` checks it.
 *
 * `spread`: whether the request asks for one. A group that is shown without its spread has fewer rows than a spread
 * needs, and one that is hidden for this has more than the threshold: with a threshold, what a spread needs is one for
 * the whole layer.
 *
 * An indicator reads the layers of its references too: these layers then share their threshold.
 *
 * Same layer: same address, written in any way (see `layerId`). Two services, two layers or two views of one table
 * have two addresses, and nothing here can tell that their rows are the same.
 */
export function withPageThreshold(asked: readonly { indicator: Indicator; spread: boolean }[]): Indicator[] {
  const all = asked.map(({ indicator, spread }) => ({
    indicator,
    spread,
    layers: [indicator.source, ...indicator.references.map(({ source }) => source)].flatMap((source) =>
      source ? [layerId(source.layerUrl)] : [],
    ),
  }));
  const highest = new Map<string, number>();
  const thresholdOf = (layers: readonly string[]) => Math.max(...layers.map((one) => highest.get(one) ?? 0));
  // Until nothing goes up: a reference leads from one layer to the next.
  for (let more = true; more; ) {
    more = false;
    for (const { indicator, spread, layers } of all) {
      const own = Math.max(indicator.disclosureThreshold ?? 0, thresholdOf(layers));
      const threshold = spread && own > 0 ? Math.max(own, MIN_PROTECTED_SPREAD_ROWS) : own;
      for (const layer of layers) {
        if ((highest.get(layer) ?? 0) >= threshold) continue;
        highest.set(layer, threshold);
        more = true;
      }
    }
  }
  return all.map(({ indicator, layers }) => {
    const disclosureThreshold = thresholdOf(layers) || null;
    return disclosureThreshold === indicator.disclosureThreshold
      ? indicator
      : { ...indicator, disclosureThreshold };
  });
}
