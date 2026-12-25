// Apart from `map.ts`: comparing two addresses must not bring the schemas along.

// In browsers and in Node alike, but in none of the types that this package may use.
declare const URL: new (
  url: string,
) => { href: string; protocol: string; hostname: string; pathname: string };

const MAX_LENGTH = 2000;
// Host, port, path. Letters, digits, `_.~-` and the escapes of other letters: no user, no query, no `..`.
// An escape that hides a sign of ASCII is refused, but for the space: `%3Ftoken%3D` is a query for a careless server.
const PLAIN =
  /^https:\/\/[A-Za-z\d](?:[A-Za-z\d.-]*[A-Za-z\d])?(?::\d{1,5})?(?:\/(?!\.{1,2}(?:\/|$))(?:[\p{L}\p{N}_.~-]|%20|%[89A-Fa-f][\dA-Fa-f])+)*$/u;
// Of escapes that hide others.
const MAX_ESCAPES = 5;
const LAYER = /\/(?:FeatureServer|MapServer)\/(?:0|[1-9]\d{0,8})$/;

// The same few addresses are compared again and again: 300 layers with 300 protected ones took 2 seconds.
function remember<T>(read: (address: string) => T): (address: string) => T {
  const known = new Map<string, T>();
  return (address) => {
    const found = known.get(address);
    if (found !== undefined) return found;
    const value = read(address);
    if (known.size >= 2000) known.clear();
    if (address.length <= MAX_LENGTH) known.set(address, value);
    return value;
  };
}

// One form for all the ways to write an address, or null if it is not a plain one.
const canonical = remember((address: string): string | null => {
  if (address.length > MAX_LENGTH || !PLAIN.test(address)) return null;
  try {
    return decodeURIComponent(new URL(address).href);
  } catch {
    return null;
  }
});

/** An https address without user, query, fragment, nor anything that hides one. */
export const isPlainAddress = (address: string): boolean => canonical(address) !== null;
export const isLayerAddress = (address: string): boolean => LAYER.test(address) && isPlainAddress(address);

// Without looking back, the time would grow as the square of the length.
const withoutDots = (host: string) => host.replace(/(?<!\.)\.+$/, '');

// What an address leads to, or null when nobody can say.
const target = remember((address: string): { service: string; layer: string | null } | null => {
  if (address.length > MAX_LENGTH) return null;
  try {
    let text = address;
    let hidden = 0;
    // A broken escape throws.
    for (let next = decodeURIComponent(text); next !== text; next = decodeURIComponent(text)) {
      if (++hidden > MAX_ESCAPES) return null;
      text = next;
    }
    // The parser drops the user, the port and the query, and follows the `..`.
    const { protocol, hostname, pathname } = new URL(text.normalize('NFKC'));
    if (!/^https?:$/.test(protocol)) return null;
    // Without the case: ArcGIS does not tell `Repairs` from `repairs`.
    const path = decodeURIComponent(pathname)
      .normalize('NFKC')
      .replace(/;[^/]*/g, '')
      .replace(/\/+/g, '/')
      .toUpperCase()
      // One server has several doors: that of its port, `/arcgis`, those of its web adaptors, `/server`, and those of
      // the other standards, WMS and WFS, without `/rest`.
      .replace(/^.*\/SERVICES(?=\/)/, '');
    const found = /^(.*)\/(?:FEATURESERVER|MAPSERVER)(?:\/(\d+)(?=\/|$)|(?=\/|$))/.exec(path);
    if (!found) return null;
    const [, service = '', layer] = found;
    // A null layer: the whole service.
    return { service: `${withoutDots(hostname)}${service}`, layer: layer?.replace(/^0+(?=\d)/, '') ?? null };
  } catch {
    return null;
  }
});

/** Whether `sameLayer` knows what this address leads to: a service of maps or of features, or one of its layers. */
export const canReadAddress = (address: string): boolean => target(address) !== null;

/**
 * One name for each layer, however its address is written: `http`, port, case, slashes, escapes, what comes before
 * `/services`, `MapServer` or `FeatureServer` make no difference. To compare the rows of two requests, with the same limits as `sameLayer`. An
 * address that cannot be read is only itself.
 */
export function layerId(address: string): string {
  const found = target(address);
  return found ? `${found.service}/${found.layer ?? ''}` : address.replace(/(?<!\/)\/+$/, '');
}

/** Whether it is a service, or a door that shows all its layers. */
export const isWholeService = (address: string): boolean => target(address)?.layer === null;

/** Whether it is a service of vector tiles, or its style, written plainly. */
export const isVectorTiles = (address: string): boolean =>
  isPlainAddress(address) &&
  /\/rest\/services\/(?:[^/]+\/)+VectorTileServer(?:\/resources\/styles(?:\/root\.json)?)?$/i.test(address);

const hostOf = remember((address: string): string | null => {
  try {
    const { protocol, hostname } = new URL(address);
    return /^https?:$/.test(protocol) ? withoutDots(hostname) : null;
  } catch {
    return null;
  }
});
/** Whether two addresses, readable or not, may be on one host. In doubt, true. The port makes no difference. */
export function maybeSameHost(a: string, b: string): boolean {
  const [one, two] = [hostOf(a), hostOf(b)];
  return one === null || two === null || one === two;
}

/**
 * Whether two addresses MAY lead to the same rows. To refuse, never to allow: in doubt, true.
 * `http`, port, case, slashes, escapes, query, what comes before `/services`, `MapServer` or `FeatureServer` make no
 * difference: two servers of one host are taken for one. A whole service is each of its layers, and an address that cannot be read is any layer.
 * Its limits: a service of maps and that of features may number their layers in another way, and neither another
 * name of the same host nor another service on the same data can be seen.
 */
export function sameLayer(a: string, b: string): boolean {
  const [one, two] = [target(a), target(b)];
  if (!one || !two) return true;
  return one.service === two.service && (one.layer === null || two.layer === null || one.layer === two.layer);
}

/**
 * Whether two addresses are one and the same, but for the case of the host, the default port and the escapes of
 * letters. For what a signature allows. False if one is not that of a layer that a map may hold.
 */
export const sameExactAddress = (a: string, b: string): boolean =>
  isLayerAddress(a) && isLayerAddress(b) && canonical(a) === canonical(b);
