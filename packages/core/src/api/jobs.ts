import { entitySchema, idSchema, MAX_MAPS, MAX_PAGES } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { request, revisionSchema, uuidSchema } from './envelope.ts';
import { EXPORT_WARNINGS, exportOutputSchema } from './export.ts';
import { seenMapSchema } from './maps.ts';

const TOKEN_KEY = /^(access_?|refresh_?)?token$/i;
// A key given twice: `JSON.parse` only shows the last one.
const TOKEN_TEXT = /[?&;]token=[^&;\s"]|"token"\s*:\s*(?!""|null)\S/i;
/** An object in JSON, without any token at any depth. Iterative: a recursion would overflow the stack. */
function isTokenless(template: string): boolean {
  const stack: unknown[] = [];
  const read = (text: string) => {
    if (TOKEN_TEXT.test(text)) return false;
    stack.push(JSON.parse(text));
    return true;
  };
  try {
    if (!read(template)) return false;
  } catch {
    return false;
  }
  if (typeof stack[0] !== 'object' || stack[0] === null || Array.isArray(stack[0])) return false;
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === 'string') {
      try {
        if (/^\s*[[{]/.test(value) ? !read(value) : TOKEN_TEXT.test(value)) return false;
      } catch {
        // A text that only looks like JSON.
      }
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, child] of Object.entries(value)) {
        if (TOKEN_KEY.test(key) && child !== '' && child !== null) return false;
        stack.push(child);
      }
    }
  }
  return true;
}
export const MAX_TEMPLATE = 1_000_000;
/** `template`: the `Web_Map_as_JSON` of the print service. */
export const printTemplateSchema = z.strictObject({
  block: idSchema,
  template: z
    .string()
    .max(MAX_TEMPLATE, { abort: true })
    .refine(isTokenless, { error: 'not JSON, or a token' }),
});
export type PrintTemplate = z.infer<typeof printTemplateSchema>;
/** One for each map that is drawn. */
export const printTemplatesSchema = z
  .array(printTemplateSchema)
  .max(MAX_PAGES * MAX_MAPS, { abort: true })
  .refine((prints) => new Set(prints.map(({ block }) => block)).size === prints.length, {
    error: 'duplicate block',
  });
/**
 * A map to print for each entity. Its template has every layer that the page may show, each with its range of scales,
 * that the service judges at the scale of each entity, and `NO_ROWS` in place of the filter that the entity decides.
 */
export const atlasPrintSchema = printTemplateSchema.extend({
  seen: seenMapSchema.refine((seen) => isTokenless(JSON.stringify(seen)), { error: 'a token' }),
});
export type AtlasPrint = z.infer<typeof atlasPrintSchema>;
/** At the end of the filter of such a layer: it shows nothing until the filter is known. */
export const NO_ROWS = '(1=0)';

export const atlasOutputSchema = z.enum(['pdf', 'zip']);
export type AtlasOutput = z.infer<typeof atlasOutputSchema>;

/** Beside the ordinary one. */
export const atlasPdfSchema = z.enum(['pdf-accessible', 'pdf-printer']);
export type AtlasPdf = z.infer<typeof atlasPdfSchema>;

/** With its summary and its index, an atlas of A4 pages is then one volume: see `planAtlas`. */
export const MAX_ATLAS_ENTITIES = 280;
/** Of an archive for a printer: each file has its own profile of colours, 0.8 MB, and all of them make 75 MB at most. */
export const MAX_PRINTER_FILES = 90;
/** Of a series: beyond, an atlas. */
export const MAX_SERIES_ENTITIES = 30;
const codesOf = (most: number) =>
  z
    .array(entitySchema.shape.code)
    .min(1)
    .max(most, { abort: true })
    .refine((codes) => new Set(codes).size === codes.length, { error: 'duplicate code' });
const common = {
  definition: uuidSchema,
  revision: revisionSchema,
  prints: z.array(printTemplateSchema).max(4, { abort: true }),
};
export const jobPlanSchema = request(
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('export'), ...common, output: exportOutputSchema }),
    z.strictObject({
      ...{ kind: z.literal('series'), definition: uuidSchema, revision: revisionSchema },
      level: idSchema,
      codes: codesOf(MAX_SERIES_ENTITIES),
      // The board that is there, whose pages of `codes` are made again: only the service writes it.
      retry: z.strictObject({ series: uuidSchema }).optional(),
    }),
    // One page for each entity, in one PDF or in a file of its own. Neither a name nor a figure: the job reads them, with its own token.
    z
      .strictObject({
        ...{ kind: z.literal('atlas'), definition: uuidSchema, revision: revisionSchema },
        level: idSchema,
        codes: codesOf(MAX_ATLAS_ENTITIES),
        order: z.enum(['name', 'code']),
        // Absent: one PDF. `zip`: one for each entity, without a cover, a summary nor an index.
        output: atlasOutputSchema.optional(),
        // Absent: the ordinary one. In an archive as well.
        pdf: atlasPdfSchema.optional(),
        // One for each map of the page. Absent: it has none.
        prints: z
          .array(atlasPrintSchema)
          .min(1)
          .max(4, { abort: true })
          .refine((prints) => new Set(prints.map(({ block }) => block)).size === prints.length, {
            error: 'duplicate block',
          })
          .optional(),
      })
      // A job has the print of a map, a PDF. An accessible one takes a drawing in SVG, that only the editor makes.
      .refine(({ pdf, prints }) => !(pdf === 'pdf-accessible' && prints), { error: 'a map' })
      .refine(
        ({ pdf, output, codes }) =>
          !(pdf === 'pdf-printer' && output === 'zip' && codes.length > MAX_PRINTER_FILES),
        { error: 'too many files for a printer' },
      ),
  ]),
);
export type JobPlan = z.infer<typeof jobPlanSchema>;

export const jobStateSchema = z.enum(['prepared', 'queued', 'running', 'done', 'failed', 'cancelled']);
export type JobState = z.infer<typeof jobStateSchema>;
export const jobStepSchema = z.enum(['data', 'maps', 'page', 'file']);
export type JobStep = z.infer<typeof jobStepSchema>;
export const jobFailureSchema = z.enum([
  // The person refused, or the Portal did.
  'not-authorised',
  // Another account than that of the author answered the Portal.
  'other-person',
  // The Portal does not grant the two hours of a job.
  'too-short',
  // Prepared, and not authorised in time.
  'expired',
  // The Portal no longer renews the token of the job.
  'session',
  'source',
  'print',
  'render',
  // Its process died three times.
  'lost',
  // Two hours have passed.
  'stopped',
  // The service was started again without the key of the long jobs.
  'switched-off',
  'too-many-rows',
  // The data have a threshold: no atlas can show them.
  'protected',
  // The infographic was changed after the job was asked for.
  'changed',
  // Something is missing on a page, or it would tell something false.
  'page',
  // A screen reader would not be told of all that a page shows.
  'not-accessible',
  // The PDF for a printer cannot take a page: too many drawings, or a map that it refuses.
  'not-printable',
  // Those of the page weigh too much together.
  'heavy-images',
  // An entity has no outline, or its zoning none at all: no map can be framed on it.
  'no-place',
  // A printed map is too heavy, or all those of a page together.
  'heavy-map',
  // The model of an atlas is one page: none of several is chosen, nor left out, in silence.
  'pages',
  // One file cannot hold all the pages.
  'too-large',
  // The exports of the day are spent.
  'export-quota',
  // No room for one more file of the person.
  'storage-quota',
  // No room for the images of the infographic among those of the person.
  'image-quota',
]);
export type JobFailure = z.infer<typeof jobFailureSchema>;
export const jobResultSchema = z.strictObject({
  file: uuidSchema.optional(),
  // Of a job that failed: the code of the entity whose page stopped it. Its name is never written.
  entity: entitySchema.shape.code.optional(),
  // What changed in the PDF for a printer, on one page at least.
  warnings: z.array(z.enum(EXPORT_WARNINGS)).min(1).optional(),
});
export type JobResult = z.infer<typeof jobResultSchema>;

export const jobViewSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(['export', 'series', 'atlas']),
  state: jobStateSchema,
  // That of the infographic when the job was asked for.
  title: z.string(),
  done: z.int().min(0),
  total: z.int().min(1),
  step: jobStepSchema.nullable(),
  failure: jobFailureSchema.nullable(),
  createdAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  result: jobResultSchema.nullable(),
  // The board that it fills, from its first page on.
  series: uuidSchema.nullable(),
});
export type JobView = z.infer<typeof jobViewSchema>;
/** `authorize`: the address to open, on this service. */
export const jobCreatedSchema = z.strictObject({ id: uuidSchema, authorize: z.string() });
export type JobCreated = z.infer<typeof jobCreatedSchema>;
