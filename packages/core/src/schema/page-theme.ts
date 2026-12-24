import { hexColorSchema, refSchema } from './common.ts';
import { fontFamilySchema } from './theme.ts';
import { z } from './zod.ts';

// Apart from `theme.ts`, as in `result.ts`: only its type reaches the application.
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
