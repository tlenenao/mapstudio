import { z } from 'zod';
import { hexColorSchema, idSchema, rectSchema } from './common.ts';
import { formatIdSchema } from './format.ts';
import { textRunSchema } from './text.ts';
import { fontFamilySchema, pageThemeSchema } from './theme.ts';

// Millimetres, relative to the top left corner of the paragraph: moving a paragraph changes none of its lines.
export const frozenLineSchema = z.strictObject({
  runs: z.array(textRunSchema).min(1),
  x: z.number(),
  width: z.number().min(0),
  baseline: z.number(),
  wordSpacing: z.number(),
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
  y: z.number(),
  height: z.number().min(0),
  lines: z.array(frozenLineSchema),
  // Fingerprint of the content, the style and the width: same key, same lines, never broken again.
  key: z.string().min(1).max(64),
});
export type FrozenParagraph = z.infer<typeof frozenParagraphSchema>;

// The lines already broken, saved next to the definition: reopening never breaks them again (ADR-32, ADR-68).
export const frozenLayoutSchema = z.strictObject({
  version: z.literal(1),
  paragraphs: z.array(frozenParagraphSchema.pick({ key: true, height: true, lines: true })).max(2000),
});
export type FrozenLayout = z.infer<typeof frozenLayoutSchema>;

// A drawing: closed list of elements and attributes, so that a document can never carry a script.
const svgTagSchema = z.enum(['svg', 'g', 'path', 'rect', 'circle', 'line', 'text', 'tspan']);
const number = z.number();
const paint = z.union([hexColorSchema, z.literal('none')]);
const text = (pattern: RegExp) => z.string().max(200_000).regex(pattern);
const numbers = text(/^[-+\d.eE, ]+$/);
// Every value has a known shape. Filtering `url(` instead would miss its CSS escapes.
const svgAttributesSchema = z
  .strictObject({
    x: number,
    y: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    cx: number,
    cy: number,
    r: number,
    width: number,
    height: number,
    d: text(/^[MmLlHhVvCcSsQqTtAaZz\d.eE+\-, ]*$/),
    viewBox: numbers,
    transform: text(/^(?:(?:translate|rotate|scale|matrix)\([-+\d.eE, ]+\) ?)+$/),
    fill: paint,
    stroke: paint,
    'stroke-width': number,
    'stroke-dasharray': numbers,
    'stroke-linejoin': z.enum(['miter', 'round', 'bevel']),
    'stroke-linecap': z.enum(['butt', 'round', 'square']),
    'font-family': fontFamilySchema,
    'font-size': number,
    'font-weight': z.union([z.literal(400), z.literal(700)]),
    'text-anchor': z.enum(['start', 'middle', 'end']),
    'word-spacing': number,
  })
  .partial();
export type SvgTag = z.infer<typeof svgTagSchema>;
export type SvgAttributes = z.infer<typeof svgAttributesSchema>;
export type SvgNode = {
  tag: SvgTag;
  attributes: SvgAttributes;
  children: (SvgNode | string)[];
};
export const svgNodeSchema: z.ZodType<SvgNode> = z.strictObject({
  tag: svgTagSchema,
  attributes: svgAttributesSchema,
  children: z.array(z.union([z.string(), z.lazy(() => svgNodeSchema)])),
});

const contentSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('text'), paragraphs: z.array(frozenParagraphSchema) }),
  // `caption` is laid out above the drawing. Its height is included in the rectangle of the block.
  z.strictObject({
    kind: z.literal('drawing'),
    caption: z.array(frozenParagraphSchema),
    drawing: svgNodeSchema,
    drawingRect: rectSchema,
  }),
  // The frame is painted with `background`, then the file is laid over it at its own size.
  // One file per use: PDF for the overlay, SVG for the accessible page and the SVG export. Null: not available.
  z.strictObject({
    kind: z.literal('map'),
    files: z.strictObject({ pdf: idSchema.nullable(), svg: idSchema.nullable() }),
    background: hexColorSchema,
  }),
  z.strictObject({ kind: z.literal('shape'), shape: z.enum(['rectangle', 'line']), fill: hexColorSchema }),
]);

export const computedBlockSchema = z.strictObject({
  id: idSchema,
  // Trimmed page coordinates.
  rect: rectSchema,
  rotation: z.number(),
  // Null: decorative, or text that speaks for itself.
  alt: z.string().min(1).max(2000).nullable(),
  content: contentSchema,
});
export type ComputedBlock = z.infer<typeof computedBlockSchema>;

export const computedPageSchema = z.strictObject({
  format: formatIdSchema,
  // Painting order, which is also the reading order.
  blocks: z.array(computedBlockSchema).max(200),
});
export type ComputedPage = z.infer<typeof computedPageSchema>;

export const computedDocumentSchema = z.strictObject({
  version: z.literal(1),
  title: z.string().min(1).max(200),
  language: z.literal('fr'),
  bleed: z.number().min(0).max(10),
  theme: pageThemeSchema,
  // Exactly one page until multi-page documents exist, as in the definition.
  pages: z.array(computedPageSchema).length(1),
  files: z
    .array(
      z.strictObject({
        id: idSchema,
        type: z.enum(['application/pdf', 'image/svg+xml']),
        base64: z.base64(),
      }),
    )
    .max(20),
  metadata: z.strictObject({ author: z.string().max(200), date: z.iso.datetime(), revision: z.int().min(1) }),
});
export type ComputedDocument = z.infer<typeof computedDocumentSchema>;
