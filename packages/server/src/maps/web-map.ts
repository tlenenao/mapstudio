import { setImmediate as pause } from 'node:timers/promises';
import { canReadAddress, isLayerAddress, layerId } from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { ApiFailure, reasonOf } from '../failure.ts';
import type { User } from '../identity.ts';
import { askPortal, createMemory } from '../portal.ts';

/** A layer that the map draws. `sublayers`: what an image or tiles are made from, null when nobody can say. */
export type Drawn = { key: string; facts: { url: string | null; sublayers: string[] | null } };
/** `basemap` apart: a definition may show another one. */
export type WebMap = { layers: Drawn[]; basemap: Drawn[] };

// For a whole map, with its groups. A large real map has 300 layers of 3 addresses, and drawings of some thousand rows.
const MAX_LAYERS = 300;
const MAX_ADDRESSES = 1000;
const MAX_ADDRESS = 2000;
/** Of all its addresses, once the hosts are written in them. */
const MAX_TEXT = 100_000;
const MAX_KEY = 100;
const MAX_HOSTS = 50;
const MAX_HOST = 253;
const MAX_DEPTH = 100;
// Of one answer. 300 layers with their popups and their drawings take 1 to 1.5 MB.
const MAX_BYTES = 2 * 1024 * 1024;
// Values, not bytes, make the reading slow: 50 000 names take 40 to 80 ms at once. 300 layers have 160 each.
const MAX_VALUES = 50_000;
/** Values that are read before the service does something else. */
const STEP = 2000;
/** Drawings and images whose layers are in another item: two questions each. The others stay unknown. */
const MAX_ITEMS = 10;
/** Letters of what is kept of a map. With the numbers below, 50 MB at most for the service. */
const MAX_KEPT = 100_000;
const KEPT_MAPS = 200;
const KEPT_BY_PERSON = 40;
/** Answers in memory, for the service: the two exports and the writes already take most of its 300 MB. */
const ANSWERS_AT_ONCE = 3;
/** For a turn, then for the items of one map. */
const MAX_WAIT_MS = 10_000;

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
// Pictures, links, texts, charts and rows that are written in the map: no layer is read from there. But a service can
// draw its rows as a picture.
const PICTURES = new Set([
  ...['popupInfo', 'drawingInfo', 'featureSet', 'templates', 'types', 'title', 'name', 'description'],
  ...['copyright', 'copyrightText', 'attribution', 'charts'],
]);
// A table of the server, that no address tells.
const TABLES = /^(?:dynamicDataSource|dataSource|workspaceId)$/;
const ADDRESS = /^\s*(?:(?:https?|wss?):)?[\\/]+\S/i;
const WITH_HOST = /^(?:(?:https?|wss?):[\\/]|[\\/]{2})/i;

// A word, however its letters are escaped: `%73`, `%2573`, and `\u0073` in a JSON that is a text.
const escaped = (word: string) =>
  [...word]
    .map((letter) => {
      const [small, capital] = [letter, letter.toUpperCase()].map((one) => one.charCodeAt(0).toString(16));
      return `(?:${letter}|(?:%(?:25)*|\\\\u00)(?:${small}|${capital}))`;
    })
    .join('');
const WORKSPACE = new RegExp(escaped('workspaceid'), 'i');
const SERVICE = new RegExp(`(?:${escaped('map')}|${escaped('feature')})${escaped('server')}`, 'i');
const ESCAPE = /%([0-7][\da-f])|\\u00([0-7][\da-f])/gi;
const MAX_ESCAPES = 5;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const tooLarge = () => new ApiFailure('unavailable', { reason: 'MAP_TOO_LARGE' });
const notAMap = () => new ApiFailure('unavailable', { reason: 'NOT_A_WEB_MAP' });

/** What is left to read, for one map. */
function createBudget() {
  const left = { layers: MAX_LAYERS, addresses: MAX_ADDRESSES, text: MAX_TEXT };
  let values = 0;
  return {
    spend(what: keyof typeof left, count = 1): void {
      left[what] -= count;
      if (left[what] < 0) throw tooLarge();
    },
    isStep: (): boolean => ++values % STEP === 0,
  };
}
type Budget = ReturnType<typeof createBudget>;
/** A reading that stops after each step, so that the service may do something else. */
type Reading<T> = Generator<undefined, T, undefined>;

const upTo = (text: string, end: number) => (end < 0 ? text : text.slice(0, end));
/** As a definition writes it. Old maps hold `http:`, or no protocol at all. */
function plain(address: string): string {
  const path = upTo(address, address.search(/[?#]/)).replace(/^(?:http:)?\/\//i, 'https://');
  let end = path.length;
  while (path[end - 1] === '/') end--;
  return path.slice(0, end);
}

/** Without the escapes of ASCII. Null when they hide too many others. */
function unescaped(text: string): string | null {
  let now = text;
  for (let i = 0; i <= MAX_ESCAPES; i++) {
    const next = now.replace(ESCAPE, (_, a, b) => String.fromCharCode(Number.parseInt(a ?? b, 16)));
    if (next === now) return now;
    now = next;
  }
  return null;
}

/** An address, and all those that it gives to a relay: `https://a.example/proxy?url=https://b.example/…`. */
function withRelayed(address: string): string[] | null {
  const query = address.search(/[?#]/);
  const path = unescaped(upTo(address, query).trim());
  const rest = unescaped(query < 0 ? '' : address.slice(query));
  if (path === null || rest === null) return null;
  const parts = [
    ...path.split(/(?=(?:https?|wss?):)/i).slice(1),
    ...rest.split(/[?#&=\s]|(?=(?:https?|wss?):)/i),
  ];
  const relayed = [...new Set(parts)].flatMap((part) => {
    if (WITH_HOST.test(part)) return [plain(part)];
    // Some relays want no protocol. A path alone may be on any host.
    return SERVICE.test(part) ? [plain(ADDRESS.test(part) ? part : `https://${part}`)] : [];
  });
  return [plain(address), ...relayed];
}

/** What tells one layer from another: the address of a service, or only the host when it is something else. */
function reduced(address: string): string {
  if (canReadAddress(address)) return address;
  try {
    const { protocol, hostname } = new URL(address);
    return /^https?:$/.test(protocol) ? `https://${hostname}` : '';
  } catch {
    // It may be any host.
    return '';
  }
}

/**
 * All the addresses in a layer, wherever they are and whatever their name: the SDK reads many, and later versions
 * will read others. Null when it may read something else: an item, a table, an address that is not whole.
 * `isInItem`: the item of the layer itself is read apart. `pictures`: the services that draw a symbol or an image of the popups.
 */
function* addressesOf(
  layer: Record<string, unknown>,
  kind: string,
  { spend, isStep }: Budget,
  isInItem = false,
): Reading<{ addresses: string[]; pictures: string[] } | null> {
  const hosts: unknown[] = Array.isArray(layer.subDomains) ? layer.subDomains : [];
  const isHost = (host: unknown): host is string => typeof host === 'string' && host.length <= MAX_HOST;
  if (hosts.length > MAX_HOSTS || !hosts.every(isHost)) return null;
  const given = new Set<string>();
  const pictures = new Set<string>();
  let isKnown = true;
  function readText(value: string, name: string, isPicture: boolean): void {
    const isAddress = ADDRESS.test(value);
    if (isPicture) {
      if (isAddress && SERVICE.test(value)) pictures.add(value);
      return;
    }
    if (WORKSPACE.test(value)) isKnown = false;
    if (value !== '' && (isAddress || /url/i.test(name))) given.add(value);
  }
  function* read(value: unknown, name: string, isPicture: boolean, depth: number): Reading<void> {
    if (depth > MAX_DEPTH) throw tooLarge();
    if (isStep()) yield;
    if (typeof value === 'string') readText(value, name, isPicture);
    else if (Array.isArray(value)) for (const one of value) yield* read(one, name, isPicture, depth + 1);
    else if (isObject(value)) {
      if (!isPicture && /url/i.test(name)) isKnown = false;
      for (const key of Object.keys(value)) {
        const child = value[key];
        const isInPicture = isPicture || PICTURES.has(key);
        if (!isInPicture && TABLES.test(key) && child) isKnown = false;
        yield* read(child, key, isInPicture, depth + 1);
      }
      if (isPicture) return;
      // The address that the map gives comes before that of the item. Only this one: any other name says nothing.
      const own = kind === 'WebTiledLayer' ? value.templateUrl : value.url;
      if (value === layer && isInItem) return;
      if (value.itemId && !(typeof own === 'string' && own)) isKnown = false;
    }
  }
  yield* read(layer, '', false, 0);
  if (!isKnown) return null;

  /** False when nobody can say what it leads to. */
  function follow(address: string, found: Set<string>): boolean {
    spend('text', address.length);
    if (address.length > MAX_ADDRESS) return false;
    const all = withRelayed(address);
    for (const one of all ?? []) {
      if (found.has(one)) continue;
      spend('addresses');
      found.add(one);
    }
    return all !== null;
  }
  const found = new Set<string>();
  for (const address of given) {
    if (address.length > MAX_ADDRESS) return null;
    const all = /\{subDomain\}/i.test(address) && hosts.length > 0 ? hosts : [''];
    for (const host of all) {
      const whole = host === '' ? address : address.replaceAll(/\{subDomain\}/gi, () => host);
      if (!follow(whole, found)) return null;
      // A host or a service that the map does not say. After it, the numbers of a tile.
      const open = whole.indexOf('{');
      if (open >= 0 && (SERVICE.test(whole.slice(open)) || whole.slice(0, open).split('/').length <= 3))
        return null;
    }
  }
  const drawing = new Set<string>();
  for (const address of pictures) if (!follow(address, drawing)) return null;
  // Its own rows are judged with it.
  const own = new Set([...found].map(layerId));
  const isOwn = (id: string) => own.has(id) || own.has(id.slice(0, id.lastIndexOf('/') + 1));
  return {
    addresses: [...found],
    pictures: [...drawing].filter((one) => canReadAddress(one) && !isOwn(layerId(one))),
  };
}

/** A layer whose content is in an item. `own`: the addresses that the map gives beside it. */
type InItem = { drawn: Drawn; item: string; kind: string; own: string[] };
const distinct = (addresses: string[]) => [...new Set(addresses.map(reduced))];

/** `usual`: the kind of a layer that does not say its own. The first maps wrote it in `type`. */
function* readLayers(layers: unknown[], usual: string, budget: Budget, inItems: InItem[]): Reading<Drawn[]> {
  const all: Drawn[] = [];
  function* read(layer: unknown, usual: string, depth: number): Reading<void> {
    if (depth > MAX_DEPTH) throw tooLarge();
    if (budget.isStep()) yield;
    const id = isObject(layer) && typeof layer.id === 'string' ? layer.id : '';
    // No setting has a longer one.
    const key = id.length > MAX_KEY ? '' : id;
    const draw = (sublayers: string[] | null, url: string | null = null) => {
      const drawn = { key, facts: { url, sublayers } };
      all.push(drawn);
      return drawn;
    };
    const kind = isObject(layer) ? layer.layerType || layer.type || usual : null;
    // Its layers have their own settings, and it draws nothing itself.
    if (isObject(layer) && kind === 'GroupLayer' && Array.isArray(layer.layers)) {
      for (const one of layer.layers) yield* read(one, FEATURES, depth + 1);
      return;
    }
    budget.spend('layers');
    if (!isObject(layer) || typeof kind !== 'string') return void draw(null);
    if (PUBLIC_KINDS.has(kind)) return void draw([]);
    if (!KINDS.has(kind) || kind === 'GroupLayer') return void draw(null);
    // Two cases where the item comes before the address.
    const isInItem =
      Boolean(layer.itemId) && (layer.type === 'Feature Collection' || (kind === 'WMS' && !layer.mapUrl));
    const { itemId } = layer;
    const found = yield* addressesOf(layer, kind, budget, isInItem);
    // Prepared tiles, not the rows of a layer.
    if (kind === 'VectorTileLayer' && !found?.addresses.some(canReadAddress)) return void draw([]);
    if (!found) return void draw(null);
    const { addresses, pictures } = found;
    const [address = '', ...others] = addresses;
    if (isInItem) {
      const drawn = draw(null);
      if (typeof itemId === 'string' && /^[\da-f]{32}$/i.test(itemId))
        inItems.push({ drawn, item: itemId, kind, own: [...addresses, ...pictures] });
      return;
    }
    // Drawings kept in the map.
    if (addresses.length === 0) draw(isObject(layer.featureCollection) ? [] : null);
    // An image is judged as its whole service: what the map says of its layers may be out of date, and the number of
    // a group says nothing of what it holds.
    else if (kind.endsWith('MapServiceLayer'))
      draw(distinct(addresses.map((one) => one.replace(/(\/MapServer)\/\d+$/i, '$1'))));
    else if (others.length === 0 && isLayerAddress(address)) draw([], address);
    else draw(distinct(addresses));
    // Apart: the layer keeps its own address.
    if (pictures.length > 0) draw(distinct(pictures));
  }
  for (const layer of layers) yield* read(layer, usual, 0);
  return all;
}

function* readMap(data: unknown): Reading<{ map: WebMap; inItems: InItem[] }> {
  // Perhaps not for long: asked again the next time.
  if (data === null) throw new ApiFailure('unavailable', { reason: 'PORTAL_EMPTY' });
  if (!isObject(data) || !Array.isArray(data.operationalLayers)) throw notAMap();
  const { operationalLayers, baseMap = {} } = data;
  if (!isObject(baseMap)) throw notAMap();
  const { baseMapLayers = [] } = baseMap;
  if (!Array.isArray(baseMapLayers)) throw notAMap();
  const budget = createBudget();
  const inItems: InItem[] = [];
  const layers = yield* readLayers(operationalLayers, FEATURES, budget, inItems);
  const basemap = yield* readLayers(baseMapLayers, TILES, budget, inItems);
  return { map: { layers, basemap }, inItems };
}
/** Null: not the data of a web map, or too much of it. What is in another item is not known. */
export function webMapOf(data: unknown): WebMap | null {
  try {
    const reading = readMap(data);
    let step = reading.next();
    while (!step.done) step = reading.next();
    return step.value.map;
  } catch (error) {
    if (error instanceof ApiFailure) return null;
    throw error;
  }
}

// biome-ignore lint/correctness/useYield: small, and read as the others are.
function* readInfo(data: unknown): Reading<unknown> {
  return isObject(data) ? { type: data.type, url: data.url } : null;
}
/** The addresses in the item of a layer, or null when it is not of the kind that the layer says. */
function* readItem(info: unknown, data: unknown, kind: string): Reading<string[] | null> {
  if (!isObject(info) || info.type !== (kind === 'WMS' ? 'WMS' : 'Feature Collection')) return null;
  // An ordinary WMS has only its address.
  if (!isObject(data) && !(data === null && kind === 'WMS')) return null;
  const found = yield* addressesOf({ url: info.url ?? '', data }, kind, createBudget());
  return found && [...found.addresses, ...found.pictures];
}

/** The signs that come with each value of a JSON. Those in a text count too: never less than the true number. */
function countValues(part: Uint8Array): number {
  let count = 0;
  for (const sign of [',', '[', '{']) {
    const code = sign.charCodeAt(0);
    for (let at = part.indexOf(code); at >= 0 && count <= MAX_VALUES; at = part.indexOf(code, at + 1))
      count++;
  }
  return count;
}

/** Reads the answers one at a time, and lets the service do something else between two of them. */
function createReading() {
  let line: Promise<unknown> = Promise.resolve();
  return async <T>(response: Response, read: (data: unknown) => Reading<T>): Promise<T> => {
    const parts: Uint8Array[] = [];
    let size = 0;
    let values = 0;
    // Leaving the loop cancels the rest.
    for await (const part of response.body ?? []) {
      size += part.length;
      if (size > MAX_BYTES) throw tooLarge();
      values += countValues(part);
      if (values > MAX_VALUES) throw tooLarge();
      parts.push(part);
    }
    const turn = line.then(async () => {
      await pause();
      const text = Buffer.concat(parts).toString('utf8');
      parts.length = 0;
      // The Portal gives nothing for an item without data.
      const data: unknown = text === '' ? null : JSON.parse(text);
      await pause();
      // ArcGIS gives its errors with status 200. For a missing item too, or a forbidden one.
      if (isObject(data) && data.error) throw new ApiFailure('unavailable', { reason: 'PORTAL_ERROR' });
      const reading = read(data);
      let step = reading.next();
      while (!step.done) {
        await pause();
        step = reading.next();
      }
      return step.value;
    });
    line = turn.catch(() => {});
    return turn;
  };
}

/** One turn at a time for each owner, so that many maps of a person delay nobody else, and `atOnce` in all. */
function createTurns(atOnce: number) {
  const reading = new Set<unknown>();
  const waiting: { owner: unknown; start: () => void }[] = [];
  const next = () => {
    const at = waiting.findIndex(({ owner }) => !reading.has(owner));
    if (at < 0 || reading.size >= atOnce) return;
    for (const { owner, start } of waiting.splice(at, 1)) {
      reading.add(owner);
      start();
    }
  };
  return async <T>(owner: unknown, ask: () => Promise<T>): Promise<T> => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const one = { owner, start: resolve };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(one), 1);
      reject(new ApiFailure('unavailable', { reason: 'PORTAL_BUSY' }));
    }, MAX_WAIT_MS);
    waiting.push(one);
    next();
    await promise.finally(() => clearTimeout(timer));
    try {
      return await ask();
    } finally {
      reading.delete(owner);
      next();
    }
  };
}

export type MapReader = ReturnType<typeof createMapReader>;

/**
 * The maps of the Portal, as this person sees them. Null: not seen, and the log says why. `too-large`: only the
 * person can change it.
 */
export function createMapReader(portal: {
  portalUrl: string;
  fetch: typeof globalThis.fetch;
  now: () => Date;
}) {
  // A map that cannot be read is kept too: reading it again would cost as much, for nothing.
  const remember = createMemory<{ map: WebMap } | { refused: string }>({
    ...{ now: portal.now, answers: KEPT_MAPS, atOnce: Number.POSITIVE_INFINITY },
    share: { answers: KEPT_BY_PERSON, of: (key) => key.slice(key.indexOf('/')) },
  });
  const inTurn = createTurns(Number.POSITIVE_INFINITY);
  // Not while the Portal is thinking: three people whose maps are slow would keep the others from theirs.
  const receiving = createTurns(ANSWERS_AT_ONCE);
  const readNext = createReading();
  const reading: typeof readNext = (response, read) => receiving(response, () => readNext(response, read));

  /** Judged with the token that shows the map: what the person cannot see is not known. */
  async function open(token: string, { drawn, item, kind, own }: InItem): Promise<void> {
    const path = `content/items/${item}`;
    const info = await reading(await askPortal(portal, token, path), readInfo);
    const found = await reading(await askPortal(portal, token, `${path}/data`), (data) =>
      readItem(info, data, kind),
    );
    if (found) drawn.facts.sublayers = distinct([...own, ...found]);
  }
  async function ask(token: string, item: string): Promise<{ map: WebMap } | { refused: string }> {
    const response = await askPortal(portal, token, `content/items/${item}/data`);
    try {
      const { map, inItems } = await reading(response, readMap);
      const start = performance.now();
      for (const one of inItems.slice(0, MAX_ITEMS)) {
        if (performance.now() - start > MAX_WAIT_MS)
          throw new ApiFailure('unavailable', { reason: 'PORTAL_SLOW' });
        await open(token, one).catch((error) => {
          // An item that is not shown, too large or not a JSON: the layer stays unknown.
          if (!['PORTAL_ERROR', 'MAP_TOO_LARGE', 'SyntaxError'].includes(reasonOf(error))) throw error;
        });
      }
      const text = JSON.stringify(map);
      if (text.length > MAX_KEPT) throw tooLarge();
      // A copy: a piece of a text would keep all of it in memory.
      return { map: JSON.parse(text) };
    } catch (error) {
      const refused = reasonOf(error);
      if (refused === 'MAP_TOO_LARGE' || refused === 'NOT_A_WEB_MAP') return { refused };
      throw error;
    }
  }
  return async (
    { username }: Pick<User, 'username'>,
    token: string,
    item: string,
    log: Pick<FastifyBaseLogger, 'warn'>,
    isFresh = false,
  ): Promise<WebMap | 'too-large' | null> => {
    try {
      // By person: another one may not see this map.
      const key = `${item}/${username}`;
      const found = await remember(key, () => inTurn(username, () => ask(token, item)), isFresh);
      if (found && 'map' in found) return found.map;
      log.warn({ reason: found?.refused }, 'web map not seen');
      if (found?.refused === 'MAP_TOO_LARGE') return 'too-large';
    } catch (error) {
      log.warn({ reason: reasonOf(error) }, 'web map not seen');
    }
    return null;
  };
}
