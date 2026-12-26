import { type Definition, type Indicator, requestsIn } from '@mapstudio/core';
import type { PortalClient } from '@mapstudio/data';

/** What the page reads: a layer by its address, a web map or a layer of one by its item. */
export type Source = { label: string; url: string | null; item: string | null };
/** `lacking`: the group was not given it. `unverified`: nothing says so, nor the contrary. */
export type Reach = { lacking: string[]; unverified: string[] };
type Found = { id: string; type: string; title: string; isOpen: boolean };

const MAX_FOUND = 100;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'object' && one !== null) : [];

/** Of the service of a layer: an item of the Portal has this address, or the one of the layer. */
function serviceOf(address: string): { root: string; name: string; type: string } | null {
  const [, root = '', name = '', kind = ''] =
    /^(https?:\/\/.+\/([^/]+)\/(Feature|Map)Server)(\/\d+)?\/*$/i.exec(address) ?? [];
  return root ? { root: root.toLowerCase(), name, type: `${kind} Service` } : null;
}

/** The layers of the figures. An indicator that is not known any more is named by its reference. */
export function layersOf(definition: Definition, indicators: ReadonlyMap<string, Indicator>): Source[] {
  const layers = requestsIn(definition).flatMap((request) => {
    const main = indicators.get(request.indicator);
    const reference = main?.references.find(({ id }) => id === request.reference);
    const missing = [request.indicator, ...request.with].filter((ref) => !indicators.has(ref));
    return [
      ...[main?.source, reference?.source, ...request.with.map((ref) => indicators.get(ref)?.source)].flatMap(
        (source) => (source ? [{ label: source.label, url: source.layerUrl, item: null }] : []),
      ),
      ...missing.map((ref) => ({ label: ref, url: null, item: null })),
    ];
  });
  return [...new Map(layers.map((layer) => [layer.url ?? layer.label, layer])).values()];
}

/** Asks the Portal, with the token of the author, for a dialog: what it answered is kept. */
export function createReach(client: PortalClient, definition: Definition, signal: AbortSignal) {
  const kept = new Map<string, Promise<unknown>>();
  function once<T>(key: string, ask: () => Promise<T>): Promise<T> {
    const known = kept.get(key) as Promise<T> | undefined;
    if (known) return known;
    const asked = ask();
    kept.set(key, asked);
    // The next group may have more luck.
    asked.catch(() => kept.delete(key));
    return asked;
  }
  const foundOf = (item: Record<string, unknown>): Found => ({
    ...{ id: text(item.id), type: text(item.type), title: text(item.title) },
    isOpen: item.access === 'public' || item.access === 'org',
  });
  /** The items of a source. Several may have one address: the service opens to whoever has one of them. */
  const itemsOf = ({ url, item, label }: Source) =>
    once(`${item} ${url}`, async (): Promise<Found[]> => {
      if (item) return [foundOf(await client.item(item, signal))];
      const service = url && serviceOf(url);
      if (!service) return [];
      // The Portal does not search an address: by the name of the service, then by the words of the catalogue.
      for (const words of [service.name.replaceAll('_', ' '), label]) {
        const found = await client.search(
          { is: { type: service.type }, text: words, num: MAX_FOUND },
          signal,
        );
        const same = found.filter((one) => serviceOf(text(one.url))?.root === service.root);
        if (same.length > 0) return same.map(foundOf);
      }
      return [];
    });
  async function isShared({ id, type, title }: Found, group: string): Promise<boolean> {
    const found = await client.search({ is: { type, group }, text: title, num: MAX_FOUND }, signal);
    return found.some((one) => one.id === id);
  }
  /** The web maps, with the layers that they name. */
  async function mapsOf(): Promise<Source[]> {
    const ids = definition.pages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.type === 'map' && block.webmap ? [block.webmap] : [])),
    );
    const maps = [...new Set(ids)].map((id) =>
      once(`map ${id}`, async () => {
        const [item, data] = await Promise.all([client.item(id, signal), client.itemData(id, signal)]);
        const title = text(item.title);
        const layers = list(data.operationalLayers).map((layer) => ({
          label: text(layer.title) || title,
          ...{ url: text(layer.url) || null, item: text(layer.itemId) || null },
        }));
        return [{ label: title, url: null, item: id }, ...layers];
      }).catch((): Source[] => [{ label: id, url: null, item: id }]),
    );
    return (await Promise.all(maps)).flat();
  }

  /** Never rejects: a Portal that does not answer leaves everything `unverified`. */
  return async (layers: readonly Source[], group: string): Promise<Reach> => {
    const sources = [...layers, ...(await mapsOf())];
    const judged = await Promise.all(
      sources.map(async (source): Promise<'yes' | 'no' | 'unknown'> => {
        try {
          const items = await itemsOf(source);
          if (items.some(({ isOpen }) => isOpen)) return 'yes';
          const shared = await Promise.all(items.map((item) => isShared(item, group)));
          return items.length === 0 ? 'unknown' : shared.includes(true) ? 'yes' : 'no';
        } catch {
          return 'unknown';
        }
      }),
    );
    const labels = (wanted: 'no' | 'unknown') => [
      ...new Set(sources.flatMap(({ label }, i) => (judged[i] === wanted ? [label] : []))),
    ];
    return { lacking: labels('no'), unverified: labels('unknown') };
  };
}
