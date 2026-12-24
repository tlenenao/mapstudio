import { hexColorSchema, refSchema } from './common.ts';
import { z } from './zod.ts';

export const fontFamilySchema = z.enum(['Source Sans 3', 'Source Serif 4']);
export type FontFamily = z.infer<typeof fontFamilySchema>;

const strokeSchema = z.number().positive().max(5);
export const pageThemeSchema = z.strictObject({
  ref: refSchema,
  colors: z.strictObject({
    background: hexColorSchema,
    surface: hexColorSchema,
    text: hexColorSchema,
    muted: hexColorSchema,
    line: hexColorSchema,
    // For areas, under `onPrimary`: the colour of a charter as it is, perhaps too light for a line or a text.
    primary: hexColorSchema,
    onPrimary: hexColorSchema,
    accent: hexColorSchema,
    good: hexColorSchema,
    bad: hexColorSchema,
  }),
  // Data series, in order. Each reaches 3:1 against the background.
  series: z.array(hexColorSchema).length(8),
  fonts: z.strictObject({ title: fontFamilySchema, body: fontFamilySchema }),
  // From the lightest to the darkest, as they are in the charter: a line or a text needs `readable` first.
  neutrals: z.array(hexColorSchema).length(6),
  palettes: z.strictObject({
    sequential: z.array(hexColorSchema).length(5),
    diverging: z.array(hexColorSchema).length(7),
  }),
  // Millimetres.
  strokes: z.strictObject({ hairline: strokeSchema, line: strokeSchema, accent: strokeSchema }),
  radius: z.number().min(0).max(20),
  // Multiple of the gutter.
  space: z.number().min(1).max(1.5),
  // What is behind a block.
  panel: z.enum(['none', 'surface', 'solid']),
  titleWeight: z.union([z.literal(400), z.literal(700)]),
  // Share of the side of a pictogram.
  iconStroke: z.number().positive().max(0.25),
});
export type PageTheme = z.infer<typeof pageThemeSchema>;

export const DEFAULT_THEME: PageTheme = {
  ref: 'default@1',
  colors: {
    background: '#ffffff',
    surface: '#f3f5f7',
    text: '#000000',
    muted: '#525a63',
    line: '#c3cad1',
    primary: '#1f5a96',
    onPrimary: '#ffffff',
    accent: '#b4470f',
    good: '#1f7a45',
    bad: '#b3261e',
  },
  series: ['#1f5a96', '#b4470f', '#1f7a45', '#7a4fa3', '#8a6a00', '#a83268', '#1b7a85', '#5f6872'],
  fonts: { title: 'Source Serif 4', body: 'Source Sans 3' },
  neutrals: ['#f3f5f7', '#dde2e7', '#c3cad1', '#89939d', '#525a63', '#1b232b'],
  palettes: {
    sequential: ['#c6d4e1', '#9bb3cc', '#7193b7', '#4774a3', '#1d558e'],
    diverging: ['#8f380c', '#ad7357', '#c8ac9e', '#e5e5e6', '#a0b4c8', '#5f84ab', '#1d558e'],
  },
  // The widths that the charts draw.
  strokes: { hairline: 0.15, line: 0.25, accent: 0.5 },
  ...{ radius: 0, space: 1, panel: 'none', titleWeight: 700, iconStroke: 0.08 },
};

export function luminance(hex: string): number {
  const channel = (at: number) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

// WCAG 2.1 contrast ratio of two "#rrggbb" colours, from 1 to 21.
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
