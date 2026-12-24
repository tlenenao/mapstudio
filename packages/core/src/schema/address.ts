// Apart from `map.ts`: comparing two addresses must not bring the schemas along.

// In browsers and in Node alike, but in none of the types that this package may use.
declare const URL: new (url: string) => { href: string };

const MAX_LENGTH = 2000;
// Host, port, path. Letters, digits, `_.~-` and the escapes of other letters: no user, no query, no `..`.
// An escape that hides a sign of ASCII is refused, but for the space: `%3Ftoken%3D` is a query for a careless server.
const PLAIN =
  /^https:\/\/[A-Za-z\d](?:[A-Za-z\d.-]*[A-Za-z\d])?(?::\d{1,5})?(?:\/(?!\.{1,2}(?:\/|$))(?:[\p{L}\p{N}_.~-]|%20|%[89A-Fa-f][\dA-Fa-f])+)*$/u;
const LAYER = /\/(?:FeatureServer|MapServer)\/(?:0|[1-9]\d{0,8})$/;

// One form for all the ways to write an address, or null if it is not a plain one.
function canonical(address: string): string | null {
  if (address.length > MAX_LENGTH || !PLAIN.test(address)) return null;
  try {
    return decodeURIComponent(new URL(address).href);
  } catch {
    return null;
  }
}

/** An https address without user, query, fragment, nor anything that hides one. */
export const isPlainAddress = (address: string): boolean => canonical(address) !== null;
export const isLayerAddress = (address: string): boolean => LAYER.test(address) && isPlainAddress(address);

/** Whether two addresses, however written, are those of the same layer. False if one is not that of a layer. */
export const sameLayer = (a: string, b: string): boolean =>
  isLayerAddress(a) && isLayerAddress(b) && canonical(a) === canonical(b);
