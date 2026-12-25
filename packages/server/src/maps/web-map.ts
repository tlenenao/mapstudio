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
const MAX_ADDRESSES = 1000;
const MAX_ADDRESS = 2000;
const MAX_HOSTS = 50;
const MAX_HOST = 253;
const MAX_BYTES = 4 * 1024 * 1024;
const KEPT_MAPS = 200;
const QUESTIONS_AT_ONCE = 20;
const QUESTIONS_WAITING = 200;

// What the SDK draws in a web map, by the name of its kind. Not here: `CatalogLayer`, whose rows say which layers to
// draw, and any kind that comes later. Nobody can say what they draw.
const KINDS = new Set([
  ...['ArcGISAnnotationLayer', 'ArcGISDimensionLayer', 'ArcGISFeatureLayer', 'ArcGISImageServiceLayer'],
  ...['ArcGISImageServiceVectorLayer', 'ArcGISMapServiceLayer', 'ArcGISStreamLayer', 'ArcGISVideoLayer'],
  ...['ArcGISTiledImageServiceLayer', 'ArcGISTiledMapServiceLayer', 'CSV', 'Feature Collection', 'GeoJSON'],
  ...['GeoRSS', 'GroupLayer', 'KML', 'KnowledgeGraphLayer', 'MediaLayer', 'OGCFeatureLayer'],
  ...['OrientedImageryLayer', 'SubtypeGroupLayer', 'VectorTileLayer', 'WCS', 'WFS', 'WMS', 'WebTiledLayer'],
]);
// Their addresses are in the SDK.
const PUBLIC_KINDS = new Set(['BingMapsAerial', 'BingMapsHybrid', 'BingMapsRoad', 'OpenStreetMap']);
// Of a layer, and of a basemap, that does not say its kind.
const FEATURES = 'ArcGISFeatureLayer';
const TILES = 'ArcGISTiledMapServiceLayer';
// Pictures, links, texts and rows that are written in the map: no layer is read from there.
const NOT_READ = new Set([
  ...['popupInfo', 'drawingInfo', 'featureSet', 'templates', 'types', 'title', 'name', 'description'],
  ...['copyright', 'copyrightText', 'attribution'],
]);
// A table of the server, that no address tells.
const TABLES = /^(?:dynamicDataSource|dataSource|workspaceId)$/;
const ADDRESS = /^\s*(?:(?:https?|wss?):)?[\\/]+\S/i;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// As a definition writes it. Old maps hold `http:`, or no protocol at all.
const plain = (address: string) =>
  address
    .replace(/[?#].*$/s, '')
    .replace(/^(?:http:)?\/\//i, 'https://')
    // Without looking back, the time would grow as the square of the length.
    .replace(/(?<!\/)\/+$/, '');

/**
 * All the addresses in a layer, wherever they are and whatever their name: the SDK reads many, and later versions
 * will read others. Null when it may read something else: an item, a table, an address that is not whole.
 */
function addressesOf(layer: Record<string, unknown>, kind: string): string[] | null {
  const hosts: unknown[] = Array.isArray(layer.subDomains) ? layer.subDomains : [];
  const isHost = (host: unknown): host is string => typeof host === 'string' && host.length <= MAX_HOST;
  if (hosts.length > MAX_HOSTS || !hosts.every(isHost)) return null;
  const given: string[] = [];
  let isKnown = true;
  function read(value: unknown, name: string): void {
    if (Array.isArray(value)) for (const one of value) read(one, name);
    if (typeof value === 'string') {
      if (/workspaceId/i.test(value)) isKnown = false;
      if (value !== '' && (/url/i.test(name) || ADDRESS.test(value))) given.push(value);
    }
    if (!isObject(value)) return;
    if (/url/i.test(name)) isKnown = false;
    for (const [key, child] of Object.entries(value)) {
      if (NOT_READ.has(key)) continue;
      if (TABLES.test(key) && child) isKnown = false;
      read(child, key);
    }
    // The address that the map gives comes before that of the item. Only this one: any other name says nothing.
    const own = kind === 'WebTiledLayer' ? value.templateUrl : value.url;
    if (value.itemId && !(typeof own === 'string' && own)) isKnown = false;
  }
  read(layer, '');
  if (!isKnown || given.length > MAX_ADDRESSES) return null;
  const found = new Set<string>();
  for (const address of given) {
    if (address.length > MAX_ADDRESS) return null;
    const all = /\{subDomain\}/i.test(address) && hosts.length > 0 ? hosts : [''];
    for (const host of all) {
      const whole = host === '' ? address : address.replaceAll(/\{subDomain\}/gi, () => host);
      // A host or a service that the map does not say. After it, the numbers of a tile.
      const open = whole.indexOf('{');
      const isOpen = open >= 0 && /(?:Feature|Map)Server/i.test(whole.slice(open));
      if (whole.length > MAX_ADDRESS || isOpen || /^[^/]*\/\/[^/]*\{/.test(whole)) return null;
      found.add(plain(whole));
      const relayed = /[?#].*?(https?(?::|%3A).*)$/is.exec(whole)?.[1];
      if (relayed) found.add(plain(relayed));
    }
    if (found.size > MAX_ADDRESSES) return null;
  }
  return [...found];
}

/** `usual`: the kind of a layer that does not say its own. The first maps wrote it in `type`. */
const drawnBy =
  (usual: string) =>
  (layer: unknown): Drawn[] => {
    const key = isObject(layer) && typeof layer.id === 'string' ? layer.id : '';
    const drawn = (sublayers: string[] | null, url: string | null = null) => [
      { key, facts: { url, sublayers } },
    ];
    if (!isObject(layer)) return drawn(null);
    const kind = String(layer.layerType || layer.type || usual);
    if (PUBLIC_KINDS.has(kind)) return drawn([]);
    if (!KINDS.has(kind)) return drawn(null);
    // Its layers have their own settings, and it draws nothing itself.
    if (kind === 'GroupLayer')
      return Array.isArray(layer.layers) ? layer.layers.flatMap(drawnBy(FEATURES)) : drawn(null);
    const addresses = addressesOf(layer, kind);
    // Prepared tiles, not the rows of a layer.
    if (kind === 'VectorTileLayer' && !addresses?.some(canReadAddress)) return drawn([]);
    if (!addresses) return drawn(null);
    // Two cases where the item comes before the address.
    if (layer.itemId && (layer.type === 'Feature Collection' || (kind === 'WMS' && !layer.mapUrl)))
      return drawn(null);
    // Drawings kept in the map.
    if (addresses.length === 0) return drawn(isObject(layer.featureCollection) ? [] : null);
    // An image is judged as its whole service: what the map says of its layers may be out of date, and the number of
    // a group says nothing of what it holds.
    if (kind.endsWith('MapServiceLayer'))
      return drawn(addresses.map((address) => address.replace(/(\/MapServer)\/\d+$/i, '$1')));
    const [address = '', ...others] = addresses;
    return others.length === 0 && isLayerAddress(address) ? drawn([], address) : drawn(addresses);
  };
/** Null: not the data of a web map. */
export function webMapOf(data: unknown): WebMap | null {
  if (!isObject(data) || !Array.isArray(data.operationalLayers)) return null;
  const { operationalLayers, baseMap = {} } = data;
  if (!isObject(baseMap)) return null;
  const { baseMapLayers = [] } = baseMap;
  if (!Array.isArray(baseMapLayers)) return null;
  if (operationalLayers.length + baseMapLayers.length > MAX_LAYERS) return null;
  const layers = operationalLayers.flatMap(drawnBy(FEATURES));
  const basemap = baseMapLayers.flatMap(drawnBy(TILES));
  const all = [...layers, ...basemap];
  const addresses = all.reduce((sum, { facts }) => sum + (facts.sublayers?.length ?? 0), 0);
  return all.length > MAX_LAYERS || addresses > MAX_ADDRESSES ? null : { layers, basemap };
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

/** `atOnce` questions for each person. The next ones wait, so that a slow map delays nobody else. */
function createTurns(atOnce: number, waiting: number) {
  const people = new Map<string, { running: number; queue: (() => void)[] }>();
  return async <T>(person: string, ask: () => Promise<T>): Promise<T> => {
    const line = people.get(person) ?? { running: 0, queue: [] };
    people.set(person, line);
    if (line.running < atOnce) line.running++;
    else if (line.queue.length >= waiting) throw new ApiFailure('unavailable', { reason: 'PORTAL_BUSY' });
    else await new Promise<void>((resolve) => line.queue.push(resolve));
    try {
      return await ask();
    } finally {
      const next = line.queue.shift();
      // It takes the place that this one leaves.
      if (next) next();
      else if (--line.running === 0) people.delete(person);
    }
  };
}

export type MapReader = ReturnType<typeof createMapReader>;

/** The maps of the Portal, as this person sees them. Null: not seen, and the log says why. */
export function createMapReader(portal: {
  portalUrl: string;
  fetch: typeof globalThis.fetch;
  now: () => Date;
}) {
  const remember = createMemory<WebMap>({
    now: portal.now,
    answers: KEPT_MAPS,
    atOnce: Number.POSITIVE_INFINITY,
  });
  const inTurn = createTurns(QUESTIONS_AT_ONCE, QUESTIONS_WAITING);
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
    isFresh = false,
  ): Promise<WebMap | null> => {
    try {
      // By person: another one may not see this map.
      return await remember(`${item}/${username}`, () => inTurn(username, () => ask(token, item)), isFresh);
    } catch (error) {
      log.warn({ reason: reasonOf(error) }, 'web map not seen');
      return null;
    }
  };
}
