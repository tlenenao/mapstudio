import { bounded, hexColorSchema } from './common.ts';
import { textRunSchema } from './text.ts';
import { fontFamilySchema } from './theme.ts';
import { z } from './zod.ts';

// Apart from `computed.ts`: the application reads the saved lines, but only the service reads a computed document.

// Wide enough for a long text in a narrow column, far from the values that break a renderer.
// `abort`: a drawing holds thousands of them, and `validate` must stop at the first bad one.
export const abort = true;
export const coordinate = z.number().min(-100_000, { abort }).max(100_000, { abort });
export const size = z.number().min(0, { abort }).max(100_000, { abort });

// Millimetres, relative to the top left corner of the paragraph: moving a paragraph changes none of its lines.
export const frozenLineSchema = z.strictObject({
  runs: z.array(textRunSchema).min(1),
  x: coordinate,
  width: size,
  baseline: coordinate,
  wordSpacing: coordinate,
});
export type FrozenLine = z.infer<typeof frozenLineSchema>;

export const textStyleSchema = z.strictObject({
  family: fontFamilySchema,
  // Points.
  size: z.number().min(4).max(400),
  lineHeight: z.number().min(0.8).max(3),
  weight: z.union([z.literal(400), z.literal(700)]),
  color: hexColorSchema,
});
export type TextStyle = z.infer<typeof textStyleSchema>;

export const frozenParagraphSchema = z.strictObject({
  tag: z.enum(['h1', 'h2', 'p', 'li']),
  style: textStyleSchema,
  // Top of the paragraph in its block, and height.
  y: coordinate,
  height: size,
  lines: z.array(frozenLineSchema),
  // Fingerprint of the content, the style and the width: same key, same lines, never broken again.
  key: z.string().min(1).max(64),
});
export type FrozenParagraph = z.infer<typeof frozenParagraphSchema>;

// The lines already broken, saved next to the definition: reopening never breaks them again (ADR-32, ADR-68).
export const frozenLayoutSchema = bounded(
  z.strictObject({
    version: z.literal(1),
    paragraphs: z.array(frozenParagraphSchema.pick({ key: true, height: true, lines: true })).max(2000),
  }),
);
export type FrozenLayout = z.infer<typeof frozenLayoutSchema>;
