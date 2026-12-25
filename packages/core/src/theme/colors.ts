import { contrastRatio, luminance } from '../schema/index.ts';

const hexOf = (channels: readonly number[]): string =>
  `#${channels
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

const channelsOf = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];

// The mix of the two colours that has a luminance between theirs. Searched, as a mix can be darker than both.
function between(darker: string, lighter: string, wanted: number): string {
  const end = channelsOf(lighter);
  const mix = (share: number) =>
    hexOf(channelsOf(darker).map((start, i) => start + ((end[i] as number) - start) * share));
  let [low, high] = [0, 1];
  for (let i = 0; i < 16; i += 1) {
    const middle = (low + high) / 2;
    if (luminance(mix(middle)) < wanted) low = middle;
    else high = middle;
  }
  const [under, over] = [mix(low), mix(high)];
  return wanted - luminance(under) < luminance(over) - wanted ? under : over;
}

/** The colour mixed with black or white, whichever gives that luminance. */
export const withLuminance = (color: string, wanted: number): string =>
  wanted < luminance(color) ? between('#000000', color, wanted) : between(color, '#ffffff', wanted);

/** From a colour to a darker one, in steps that look equal. Each is darker than the one before. */
export function ramp(from: string, to: string, steps: number): string[] {
  const [start, end] = [Math.cbrt(luminance(from)), Math.cbrt(luminance(to))];
  return Array.from({ length: steps }, (_, i) => {
    if (i === 0) return from;
    if (i === steps - 1) return to;
    return between(to, from, (start + ((end - start) * i) / (steps - 1)) ** 3);
  });
}

/**
 * The colour itself if it has that contrast ratio, or else the nearest lightness that has it, with the same
 * hue and saturation. Black or white when nothing reaches the ratio.
 */
export function readable(color: string, background: string, ratio: number): string {
  const contrast = (candidate: string) => contrastRatio(candidate, background);
  if (contrast(color) >= ratio) return color;
  const channels = channelsOf(color);
  const own = (Math.max(...channels) + Math.min(...channels)) / 2;
  // HSL: at a given saturation, the distance to the grey of that lightness follows this.
  const spread = (lightness: number) => 1 - Math.abs(2 * lightness - 1);
  const at = (lightness: number) =>
    hexOf(channels.map((c) => lightness + ((c - own) * spread(lightness)) / (spread(own) || 1)));
  for (let step = 0.01; step < 1; step += 0.01) {
    const found = [at(Math.max(0, own - step)), at(Math.min(1, own + step))].find(
      (candidate) => contrast(candidate) >= ratio,
    );
    if (found) return found;
  }
  return contrast('#000000') > contrast('#ffffff') ? '#000000' : '#ffffff';
}

/** A quarter of the colour on the background. Opaque: transparency would change once printed. */
export function tint(color: string, background: string): string {
  const mixed = [1, 3, 5].map((at) => {
    const channel = (hex: string) => Number.parseInt(hex.slice(at, at + 2), 16);
    const value = Math.round(0.25 * channel(color) + 0.75 * channel(background));
    return value.toString(16).padStart(2, '0');
  });
  return `#${mixed.join('')}`;
}
