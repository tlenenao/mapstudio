import {
  type DataRequest,
  type Indicator,
  layerId,
  MIN_PROTECTED_SPREAD_ROWS,
  sameLayer,
  sameService,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';

/** The threshold that the whole catalogue gives to a layer. */
export const layerThresholdSchema = z.strictObject({ layer: z.string(), threshold: z.int() });
export type LayerThreshold = z.infer<typeof layerThresholdSchema>;
type Reader = Pick<Indicator, 'disclosureThreshold'> & {
  source: { layerUrl: string };
  references: readonly { source: { layerUrl: string } | null }[];
};

/**
 * One threshold for each layer: the highest that an indicator has holds for all those that read the layer, whatever
 * their conditions. Beside a rule, an indicator without any tells what the rule hides: the mean of two rows, or their
 * rank. `published`: what `thresholdsOf` gives for the whole catalogue, so that a page does not depend on the
 * indicators that it happens to name, nor on their versions. To call before the results are computed, with every
 * indicator of the page; the groups of the page are made with the threshold that this gives.
 *
 * `spread`: whether the request asks for one. A group that is shown without its spread has fewer rows than a spread
 * needs, and one that is hidden for this has more than the threshold: with a threshold, what a spread needs is one for
 * the whole layer.
 *
 * An indicator reads the layers of its references too: these layers then share their threshold.
 *
 * Same layer: same address, written in any way. In doubt, `published` protects (see `sameLayer`). Two services, two
 * layers or two views of one table have two addresses, and nothing here can tell that their rows are the same.
 */
export function withPageThreshold<T extends Reader>(
  asked: readonly { indicator: T; spread: boolean }[],
  published: readonly LayerThreshold[],
): T[] {
  const highest = new Map<string, number>();
  const all = asked.map(({ indicator, spread }) => {
    const urls = [indicator.source, ...indicator.references.map(({ source }) => source)].flatMap((source) =>
      source ? [source.layerUrl] : [],
    );
    for (const url of urls) {
      const own = published.filter(({ layer }) => sameLayer(layer, url)).map(({ threshold }) => threshold);
      highest.set(layerId(url), Math.max(highest.get(layerId(url)) ?? 0, ...own));
    }
    return { indicator, spread, layers: urls.map(layerId) };
  });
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

/**
 * Whether an indicator hides its small numbers on a layer of this service, or may. In doubt, it does. Of the whole
 * service: two of its layers may show the same rows, and `MapServer` may number them in another way.
 */
export const isGuarded = (layerUrl: string, published: readonly LayerThreshold[]): boolean =>
  published.some(({ layer }) => sameService(layer, layerUrl));
/**
 * Whether an author may write a statistic on this layer: that of an indicator that the catalogue offers today without
 * a threshold, at the very same address, and in a service that has none.
 */
export const mayWriteOn = (
  layerUrl: string,
  offered: readonly Pick<Indicator, 'source' | 'disclosureThreshold'>[],
  published: readonly LayerThreshold[],
): boolean =>
  offered.some((one) => one.disclosureThreshold === null && one.source.layerUrl === layerUrl) &&
  !isGuarded(layerUrl, published);
const OF_FEW: readonly string[] = ['min', 'max', 'stddev'];
/**
 * What this asks that tells of a few rows, in a service with a threshold: what a filter leaves out, or the value of a
 * single row. Null: nothing.
 */
export function ofFewRows(
  { measure, source, references }: Pick<Indicator, 'measure' | 'source' | 'references'>,
  filter: DataRequest['filter'],
  published: readonly LayerThreshold[],
): 'filter' | 'measure' | null {
  const terms = measure.kind === 'rate' ? [measure.numerator, measure.denominator] : [measure];
  const found =
    filter !== null ? 'filter' : terms.some(({ kind }) => OF_FEW.includes(kind)) ? 'measure' : null;
  const layers = [source, ...references.map((one) => one.source ?? source)];
  return found && layers.some(({ layerUrl }) => isGuarded(layerUrl, published)) ? found : null;
}
const LEAST = 5;
/** For a statistic that the catalogue does not know: its layer may show the rows of any other. */
export const floorOf = (published: readonly LayerThreshold[]): number =>
  Math.max(LEAST, ...published.map(({ threshold }) => threshold));

const linkSchema = z.object({ source: z.object({ layerUrl: z.string() }) });
const readerSchema = z.object({
  source: z.unknown().optional(),
  id: z.unknown().optional(),
  name: z.unknown().optional(),
  references: z.unknown().optional(),
  disclosureThreshold: z.unknown().optional(),
});
const writtenSchema = z.int().min(1);
// More rows than any layer has. No signature reaches it either: nothing is shown until a person corrects it.
const CLOSED = Number.MAX_SAFE_INTEGER;
/**
 * What decides the protected layers, for the figures and for the maps. `contents`: of every published version of every
 * indicator, offered or not. Only what counts here is read: a version that nothing else can read protects its layer
 * all the same. A threshold whose layer cannot be read may be that of any layer, and one that cannot be read itself
 * closes its layer.
 */
export const readersOf = (contents: readonly unknown[]) =>
  contents.flatMap((content) => {
    const { data } = readerSchema.safeParse(content);
    if (!data) return [];
    const { data: link } = linkSchema.safeParse(data);
    const { disclosureThreshold: written } = data;
    if (!link && (written ?? null) === null) return [];
    const links = Array.isArray(data.references) ? data.references : [];
    const [id, name] = [data.id, data.name].map((one) => (typeof one === 'string' ? one : '')) as [
      string,
      string,
    ];
    return {
      ...data,
      disclosureThreshold: written === null ? null : (writtenSchema.safeParse(written).data ?? CLOSED),
      id,
      name,
      source: link?.source ?? { layerUrl: '' },
      references: links.flatMap((one) => linkSchema.safeParse(one).data ?? []),
    };
  });
/** The layers that the catalogue protects, once each. */
export function thresholdsOf(contents: readonly unknown[]): LayerThreshold[] {
  const readers = readersOf(contents);
  const raised = withPageThreshold(
    readers.map((indicator) => ({ indicator, spread: false })),
    [],
  );
  const found = new Map<string, LayerThreshold>();
  for (const { source, references, disclosureThreshold: threshold } of raised)
    for (const one of [source, ...references.map(({ source }) => source)])
      if (one && threshold !== null) found.set(layerId(one.layerUrl), { layer: one.layerUrl, threshold });
  return [...found.values()];
}
