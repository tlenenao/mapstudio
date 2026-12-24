import type { MapExtent } from '../schema/map.ts';

// Web Mercator, under its number and its older ones.
const WEB_MERCATOR = [3857, 102100, 102113, 3785, 900913];
const EARTH_RADIUS = 6_378_137;

/**
 * Metres of ground for a metre of map, at this place: less than 1 in Web Mercator.
 * Any other projection must be a local one, in metres.
 */
export function groundFactor({ y, wkid }: MapExtent): number {
  // The cosine of the latitude.
  return WEB_MERCATOR.includes(wkid) ? 1 / Math.cosh(y / EARTH_RADIUS) : 1;
}

/** The scale of a view that shows, on `widthPx`, what a frame of `widthMm` shows on paper. */
export function viewScale({ scale }: MapExtent, widthMm: number, widthPx: number): number {
  // The SDK counts 96 pixels for an inch.
  return (scale * (widthMm / 25.4) * 96) / widthPx;
}
