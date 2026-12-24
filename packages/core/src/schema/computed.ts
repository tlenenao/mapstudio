import { bounded, hexColorSchema, idSchema, rectSchema, rotationSchema } from './common.ts';
import { formatIdSchema } from './format.ts';
import { textRunSchema } from './text.ts';
import { fontFamilySchema, pageThemeSchema } from './theme.ts';
import { z } from './zod.ts';

// Wide enough for a long text in a narrow column, far from the values that break a renderer.
// `abort`: a drawing holds thousands of them, and `validate` must stop at the first bad one.
const abort = true;
const coordinate = z.number().min(-100_000, { abort }).max(100_000, { abort });
const size = z.number().min(0, { abort }).max(100_000, { abort });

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

// A drawing: closed list of elements and attributes, so that a document can never carry a script.
const svgTagSchema = z.enum(['svg', 'g', 'path', 'rect', 'circle', 'line', 'text', 'tspan']);
const paint = z.union([hexColorSchema, z.literal('none')]);
const text = (pattern: RegExp) => z.string().max(200_000, { abort }).regex(pattern, { abort });
const numbers = text(/^[-+\d.eE, ]+$/);
// Every value has a known shape. Filtering `url(` instead would miss its CSS escapes.
const svgAttributesSchema = z
  .strictObject({
    x: coordinate,
    y: coordinate,
    x1: coordinate,
    y1: coordinate,
    x2: coordinate,
    y2: coordinate,
    cx: coordinate,
    cy: coordinate,
    r: size,
    width: size,
    height: size,
    d: text(/^[MmLlHhVvCcSsQqTtAaZz\d.eE+\-, ]*$/),
    viewBox: numbers,
    transform: text(/^(?:(?:translate|rotate|scale|matrix)\([-+\d.eE, ]+\) ?)+$/),
    fill: paint,
    stroke: paint,
    'stroke-width': size,
    'stroke-dasharray': numbers,
    'stroke-linejoin': z.enum(['miter', 'round', 'bevel']),
    'stroke-linecap': z.enum(['butt', 'round', 'square']),
    // Quoted: without quotes, a name with a number is not valid CSS, and the browser ignores it.
    'font-family': z.templateLiteral(["'", fontFamilySchema, "'"]),
    'font-size': size,
    'font-weight': z.union([z.literal(400), z.literal(700)]),
    'text-anchor': z.enum(['start', 'middle', 'end']),
    'word-spacing': coordinate,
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
    drawing: svgNodeSchema.refine((node) => node.tag === 'svg', { error: 'the root must be svg' }),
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
  rotation: rotationSchema,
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

export const computedDocumentSchema = bounded(
  z
    .strictObject({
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
            base64: z.base64().min(1),
          }),
        )
        .max(20),
      metadata: z.strictObject({
        author: z.string().max(200),
        date: z.iso.datetime(),
        revision: z.int().min(1),
      }),
    })
    .superRefine((document, context) => {
      const issue = (message: string, path: (string | number)[]) =>
        context.addIssue({ code: 'custom', message, path });
      const types = new Map<string, string>();
      document.files.forEach((file, f) => {
        if (types.has(file.id)) issue('duplicate file id', ['files', f, 'id']);
        types.set(file.id, file.type);
      });
      const seen = new Set<string>();
      const used = new Set<string>();
      document.pages.forEach((page, p) => {
        page.blocks.forEach(({ id, content }, b) => {
          const path = ['pages', p, 'blocks', b];
          if (seen.has(id)) issue('duplicate block id', [...path, 'id']);
          seen.add(id);
          if (content.kind !== 'map') return;
          const { pdf, svg } = content.files;
          const check = (use: 'pdf' | 'svg', file: string | null, type: string) => {
            if (file === null) return;
            const at = [...path, 'content', 'files', use];
            if (types.get(file) !== type) issue('file missing or of another type', at);
            // Each use is read and written again: `files` is what bounds the cost of a document.
            if (used.has(file)) issue('file of another block', at);
            used.add(file);
          };
          check('pdf', pdf, 'application/pdf');
          check('svg', svg, 'image/svg+xml');
        });
      });
    }),
);
export type ComputedDocument = z.infer<typeof computedDocumentSchema>;
