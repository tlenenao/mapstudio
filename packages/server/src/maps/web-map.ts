import { canReadAddress, isLayerAddress } from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { User } from '../identity.ts';
import { askPortal, createMemory } from '../portal.ts';

/** A layer that the map draws. `sublayers`: what an image or tiles are made from, null when nobody can say. */
export type Drawn = { key: string; facts: { url: string | null; sublayers: string[] | null } };
/** `basemap` apart: a definition may show another one. */
export type WebMap = { layers: Drawn[]; basemap: Drawn[] };

const MAX_LAYERS = 300;
const MAX_ADDRESS = 2000;
const MAX_HOSTS = 50;
const SUB_DOMAIN = /\{subDomain\}/i;
const MAX_BYTES = 4 * 1024 * 1024;
const KEPT_MAPS = 200;
const QUESTIONS_AT_ONCE = 20;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// As a definition writes it. Old maps hold `http:`, or no protocol at all.
const plain = (address: string) =>
  address
    .replace(/^(?:http:)?\/\//i, 'https://')
    .replace(/[?#].*$/s, '')
    .replace(/\/+$/, '');

/** All that a layer is drawn from, perhaps nothing, or null when some of it is not known. */
function addressesOf({ url, mapUrl, templateUrl, wmtsInfo, subDomains }: Record<string, unknown>) {
  const hosts = Array.isArray(subDomains) ? subDomains : [];
  const given = [url, mapUrl, isObject(wmtsInfo) ? wmtsInfo.url : null, templateUrl].filter(
    (address) => address !== undefined && address !== null && address !== '',
  );
  const isAddress = (address: unknown): address is string =>
    typeof address === 'string' && address.length <= MAX_ADDRESS;
  if (!given.every(isAddress) || hosts.length > MAX_HOSTS) return null;
  const each = given.flatMap((address) =>
    hosts.length > 0 && SUB_DOMAIN.test(address)
      ? hosts.map((host) => address.replace(SUB_DOMAIN, () => String(host)))
      : [address],
  );
  // A host that the map does not say.
  return each.some((address) => /^[^/]*\/\/[^/]*\{/.test(address)) ? null : each.map(plain);
}

function drawnBy(layer: unknown): Drawn[] {
  const key = isObject(layer) && typeof layer.id === 'string' ? layer.id : '';
  const drawn = (sublayers: string[] | null, url: string | null = null) => [
    { key, facts: { url, sublayers } },
  ];
  if (!isObject(layer)) return drawn(null);
  const type = String(layer.layerType);
  // Its layers have their own settings, and it draws nothing itself.
  if (type === 'GroupLayer') return Array.isArray(layer.layers) ? layer.layers.flatMap(drawnBy) : drawn(null);
  if (type === 'OpenStreetMap' || type.startsWith('BingMaps')) return drawn([]);
  const addresses = addressesOf(layer);
  // Prepared tiles, not the rows of a layer.
  if (type === 'VectorTileLayer' && !addresses?.some(canReadAddress)) return drawn([]);
  if (!addresses) return drawn(null);
  // Drawings kept in the map, when nothing else says where to read: anyone can write them beside an address.
  if (addresses.length === 0) return drawn(isObject(layer.featureCollection) && !layer.itemId ? [] : null);
  // An image is judged as its whole service: what the map says of its layers may be out of date, and the number of
  // a group says nothing of what it holds.
  if (type.endsWith('MapServiceLayer'))
    return drawn(addresses.map((address) => address.replace(/(\/MapServer)\/\d+$/i, '$1')));
  const [address = '', ...others] = addresses;
  return others.length === 0 && isLayerAddress(address) ? drawn([], address) : drawn(addresses);
}

/** Null: not the data of a web map. */
export function webMapOf(data: unknown): WebMap | null {
  if (!isObject(data) || !Array.isArray(data.operationalLayers)) return null;
  const { operationalLayers, baseMap = {} } = data;
  if (!isObject(baseMap)) return null;
  const { baseMapLayers = [] } = baseMap;
  if (!Array.isArray(baseMapLayers)) return null;
  const map = { layers: operationalLayers.flatMap(drawnBy), basemap: baseMapLayers.flatMap(drawnBy) };
  return map.layers.length + map.basemap.length > MAX_LAYERS ? null : map;
}

async function readJson(response: Response): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    // Leaving the loop cancels the rest.
    if (size > MAX_BYTES) throw new ApiFailure('unavailable', { reason: 'MAP_TOO_LARGE' });
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export type MapReader = ReturnType<typeof createMapReader>;

/** The maps of the Portal, as this person sees them. Null: not seen, and the log says why. */
export function createMapReader(portal: {
  portalUrl: string;
  fetch: typeof globalThis.fetch;
  now: () => Date;
}) {
  const remember = createMemory<WebMap>({ now: portal.now, answers: KEPT_MAPS, atOnce: QUESTIONS_AT_ONCE });
  async function ask(token: string, item: string): Promise<WebMap> {
    const data = await readJson(await askPortal(portal, token, `content/items/${item}/data`));
    // ArcGIS gives its errors with status 200. For a missing item too, or a forbidden one: a map is not seen.
    if (isObject(data) && data.error) throw new ApiFailure('unavailable', { reason: 'PORTAL_ERROR' });
    const map = webMapOf(data);
    if (!map) throw new ApiFailure('unavailable', { reason: 'NOT_A_WEB_MAP' });
    return map;
  }
  return async (
    { username }: User,
    token: string,
    item: string,
    log: Pick<FastifyBaseLogger, 'warn'>,
  ): Promise<WebMap | null> => {
    try {
      // By person: another one may not see this map.
      return await remember(`${item}/${username}`, () => ask(token, item));
    } catch (error) {
      log.warn({ reason: reasonOf(error) }, 'web map not seen');
      return null;
    }
  };
}
