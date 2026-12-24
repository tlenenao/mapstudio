import { hexColorSchema, refSchema } from './common.ts';
import { z } from './zod.ts';

export const fontFamilySchema = z.enum(['Source Sans 3', 'Source Serif 4']);
export type FontFamily = z.infer<typeof fontFamilySchema>;

export const pageThemeSchema = z.strictObject({
  ref: refSchema,
  colors: z.strictObject({
    background: hexColorSchema,
    surface: hexColorSchema,
    text: hexColorSchema,
    muted: hexColorSchema,
    line: hexColorSchema,
    primary: hexColorSchema,
    onPrimary: hexColorSchema,
    accent: hexColorSchema,
    good: hexColorSchema,
    bad: hexColorSchema,
  }),
  // Data series, in order. Each reaches 3:1 against the background.
  series: z.array(hexColorSchema).length(8),
  fonts: z.strictObject({ title: fontFamilySchema, body: fontFamilySchema }),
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
};

function luminance(hex: string): number {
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
