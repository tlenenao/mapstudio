import { formatNumber } from '../charts/numbers.ts';
import type { MapExtent } from '../schema/map.ts';
import { groundFactor } from './ground.ts';

/** A round length, 1, 2 or 5 and zeros, of about a quarter of the frame. On the ground, at the centre of the map. */
export function scaleBar(extent: MapExtent, frameWidth: number): { millimetres: number; metres: number } {
  const perMillimetre = (extent.scale * groundFactor(extent)) / 1000;
  const longest = 0.35 * frameWidth * perMillimetre;
  const power = Math.floor(Math.log10(longest));
  // Written, then read: 2 × 10⁻¹ would not be 0.2.
  const at = (step: number, exponent: number) => Number(`${step}e${exponent}`);
  const metres =
    [at(5, power), at(2, power), at(1, power)].find((length) => length <= longest) ?? at(5, power - 1);
  return { millimetres: metres / perMillimetre, metres };
}
export function writeDistance(metres: number): string {
  const [value, unit] = metres >= 1000 ? [metres / 1000, 'km'] : [metres, 'm'];
  return formatNumber(value, { decimals: Math.max(0, -Math.floor(Math.log10(value))), unit });
}

/** That of the ground, at the centre of the map. */
export function writeScale(extent: MapExtent): string {
  const ground = Number((extent.scale * groundFactor(extent)).toPrecision(3));
  return `1:${formatNumber(ground, { decimals: 0, unit: '' })} environ`;
}
