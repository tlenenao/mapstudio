import type { Block, PageTheme } from '../schema/index.ts';

// OKLab: a distance in it is close to the one that is seen. https://bottosson.github.io/posts/oklab/
type Lab = readonly [l: number, a: number, b: number];
function labOf(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

// Below, a colour reads as a grey.
const NEUTRAL = 0.04;
// Degrees. Closer hues read as shades of one colour.
const SAME_HUE = 30;
/** How many hues a person would count. */
export function huesIn(colors: Iterable<string>): number {
  const hues = [...new Set(colors)]
    .map(labOf)
    .filter(([, a, b]) => Math.hypot(a, b) >= NEUTRAL)
    .map(([, a, b]) => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360)
    .sort((a, b) => a - b);
  // From the widest gap: a group must not be cut where the circle starts again.
  const gaps = hues.map((hue, i) => (hue - (hues.at(i - 1) as number) + 360) % 360);
  const first = Math.max(0, gaps.indexOf(Math.max(...gaps)));
  let count = 0;
  let start = -Infinity;
  for (let i = 0; i < hues.length; i++) {
    const hue = (hues[(first + i) % hues.length] as number) + (first + i >= hues.length ? 360 : 0);
    if (hue - start < SAME_HUE) continue;
    count++;
    start = hue;
  }
  return count;
}

export const paletteOf = ({ colors, series, neutrals, palettes }: PageTheme): string[] => [
  ...new Set([
    ...Object.values(colors),
    ...series,
    ...neutrals,
    ...palettes.sequential,
    ...palettes.diverging,
  ]),
];
/** Those of the theme, from the closest to the farthest. */
export function closestIn(theme: PageTheme, color: string): string[] {
  const own = labOf(color);
  const distance = (other: string) =>
    Math.hypot(...labOf(other).map((value, i) => value - (own[i] as number)));
  return paletteOf(theme)
    .map((other) => ({ other, far: distance(other) }))
    .sort((a, b) => a.far - b.far)
    .map(({ other }) => other);
}

/** The colours that a person chose: only the shapes let them. The others come from the theme. */
export function chosenIn(block: Block): string[] {
  if (block.type !== 'shape') return [];
  const { paint } = block;
  return (paint.kind === 'gradient' ? [paint.from, paint.to] : [paint.color]).filter(
    (color) => color !== null,
  );
}
/** Changes them in a draft. Null: back to the theme. */
export function recolor(block: Block, change: (color: string) => string | null): void {
  if (block.type !== 'shape') return;
  const { paint } = block;
  if (paint.kind === 'gradient') {
    if (paint.from) paint.from = change(paint.from);
    if (paint.to) paint.to = change(paint.to);
  } else if (paint.color) paint.color = change(paint.color);
}
