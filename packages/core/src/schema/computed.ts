import { bounded, hexColorSchema, idSchema, rectSchema, rotationSchema } from './common.ts';
import { formatIdSchema } from './format.ts';
import { abort, coordinate, frozenParagraphSchema, size } from './frozen.ts';
import { pageThemeSchema } from './page-theme.ts';
import { fontFamilySchema } from './theme.ts';
import { z } from './zod.ts';

// A drawing: closed list of elements and attributes, so that a document can never carry a script.
const svgTagSchema = z.enum(['svg', 'g', 'path', 'rect', 'circle', 'line', 'text', 'tspan', 'image']);
const paint = z.union([hexColorSchema, z.literal('none')]);
// A browser holds these numbers in 32 bits.
const holds = (value: string) =>
  (value.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).every(
    (number) => Math.fround(Number(number)) < Number.POSITIVE_INFINITY,
  );
const text = (pattern: RegExp) => z.string().max(200_000, { abort }).regex(pattern, { abort }).refine(holds);
const numbers = text(/^[-+\d.eE, ]+$/);
/** Four numbers, with two sides that a page can lay out. */
const isBox = (value: string) => {
  const box = value.split(' ').map(Number);
  const [, , width = 0, height = 0] = box;
  return (
    box.length === 4 &&
    box.every((number) => Math.abs(number) <= 100_000) &&
    width >= 0.001 &&
    height >= 0.001
  );
};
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
    viewBox: numbers.refine(isBox),
    transform: text(/^(?:(?:translate|rotate|scale|matrix)\([-+\d.eE, ]+\) ?)+$/),
    fill: paint,
    stroke: paint,
    'fill-rule': z.enum(['nonzero', 'evenodd']),
    'stroke-width': size,
    'stroke-dasharray': numbers,
    'stroke-linejoin': z.enum(['miter', 'round', 'bevel']),
    'stroke-miterlimit': z.number().min(1).max(100),
    'stroke-linecap': z.enum(['butt', 'round', 'square']),
    // Quoted: without quotes, a name with a number is not valid CSS, and the browser ignores it.
    'font-family': z.templateLiteral(["'", fontFamilySchema, "'"]),
    'font-size': size,
    'font-weight': z.union([z.literal(400), z.literal(700)]),
    'text-anchor': z.enum(['start', 'middle', 'end']),
    'word-spacing': coordinate,
    // Of an image: its own dots, never an address. Its header says that no dot has a transparency, and no chunk stands
    // between it and the dots.
    href: z
      .string()
      .max(200_000, { abort })
      .regex(
        /^data:image\/png;base64,iVBORw0KGgoAAAANSUhEUg[A-Za-z\d+/]{10}CAIAAA[A-Za-z\d+/]{12}lEQVR4[A-Za-z\d+/]+={0,2}$/,
        {
          abort,
        },
      ),
    // Of an image: the part that is seen, from its corner. Lines along its dots only.
    'clip-path': text(/^path\('[MHVZ\d., ]*'\)$/),
  })
  .partial();
export type SvgTag = z.infer<typeof svgTagSchema>;
export type SvgAttributes = z.infer<typeof svgAttributesSchema>;
export type SvgNode = {
  tag: SvgTag;
  attributes: SvgAttributes;
  children: (SvgNode | string)[];
};
export const svgNodeSchema: z.ZodType<SvgNode> = z
  .strictObject({
    tag: svgTagSchema,
    attributes: svgAttributesSchema,
    children: z.array(z.union([z.string(), z.lazy(() => svgNodeSchema)])),
  })
  .refine(({ tag, attributes }) => (tag === 'image') === (attributes.href !== undefined));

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
  // A PNG or a JPEG of the document, already cut, in its tint and at its size: laid whole in the middle of the block.
  z.strictObject({ kind: z.literal('image'), file: idSchema }),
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
  // For the outline and the summary.
  title: z.string().min(1).max(200),
  format: formatIdSchema,
  // Painting order, which is also the reading order.
  blocks: z.array(computedBlockSchema).max(200),
});
export type ComputedPage = z.infer<typeof computedPageSchema>;

/** Of a document, apart from its data. */
export const writtenSchema = z.strictObject({
  author: z.string().max(200),
  date: z.iso.datetime(),
  revision: z.int().min(1),
});
const currentSchema = bounded(
  z
    .strictObject({
      version: z.literal(2),
      title: z.string().min(1).max(200),
      language: z.literal('fr'),
      bleed: z.number().min(0).max(10),
      theme: pageThemeSchema,
      // More than a definition: an atlas is sent in lots.
      pages: z.array(computedPageSchema).min(1).max(10),
      files: z
        .array(
          z.strictObject({
            id: idSchema,
            type: z.enum(['application/pdf', 'image/svg+xml', 'image/png', 'image/jpeg']),
            base64: z.base64().min(1),
          }),
        )
        .max(40),
      metadata: writtenSchema.extend({
        // Of the data: each source once, and the oldest of their dates. Null: none has any.
        sources: z.array(z.string().min(1).max(300)).max(50),
        dataDate: z.iso.datetime().nullable(),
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
          if (content.kind === 'image' && !/^image\/(?:png|jpeg)$/.test(types.get(content.file) ?? ''))
            issue('file missing or of another type', [...path, 'content', 'file']);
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
type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
// Every value is written here, as in `migrate.ts`. A part of the wrong form is left as it is, for the schema to refuse.
const toVersion2 = ({ title, pages, metadata, ...rest }: Json): Json => ({
  ...{ ...rest, version: 2, title },
  pages: Array.isArray(pages) ? pages.map((page) => (isObject(page) ? { title, ...page } : page)) : pages,
  metadata: isObject(metadata) ? { sources: [], dataDate: null, ...metadata } : metadata,
});
/** The editions keep, for ever, documents of any version. */
export const computedDocumentSchema = z
  .unknown()
  .transform((input) => (isObject(input) && input.version === 1 ? toVersion2(input) : input))
  .pipe(currentSchema);
export type ComputedDocument = z.infer<typeof computedDocumentSchema>;
