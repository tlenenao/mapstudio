import { bounded, computedDocumentSchema, dataResultSchema, idSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { request, revisionSchema, storedDefinitionSchema, uuidSchema } from './envelope.ts';
import { exportOutputSchema } from './export.ts';

// An edition: a page frozen with its figures. It never changes.

/** Of the figures of an edition, once written as JSON. */
export const MAX_RESULTS_BYTES = 2 * 1024 * 1024;

// Aggregated and already masked. A list, so that no block name is ever the key of an object.
export const editionResultsSchema = bounded(
  z
    .array(z.strictObject({ block: idSchema, result: dataResultSchema }))
    .max(200)
    .refine((results) => new Set(results.map(({ block }) => block)).size === results.length, {
      error: 'duplicate block',
    }),
);
export type EditionResults = z.infer<typeof editionResultsSchema>;

export const freezeRequestSchema = request(
  z.strictObject({
    name: z.string().trim().min(1).max(120),
    // Of the current revision.
    document: computedDocumentSchema,
    results: editionResultsSchema,
  }),
);
export type FreezeRequest = z.infer<typeof freezeRequestSchema>;

/** Another kind of file, made from the document of the edition. */
export const editionFileRequestSchema = request(z.strictObject({ output: exportOutputSchema }));
export type EditionFileRequest = z.infer<typeof editionFileRequestSchema>;

/** `document`: the computed document, as JSON. */
export const keptOutputSchema = z.enum(['document', ...exportOutputSchema.options]);
export type KeptOutput = z.infer<typeof keptOutputSchema>;

export const editionFileSchema = z.strictObject({
  id: uuidSchema,
  output: keptOutputSchema,
  // In bytes.
  size: z.int().positive(),
});
export type EditionFile = z.infer<typeof editionFileSchema>;

export const editionSummarySchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  revision: revisionSchema,
  createdAt: z.iso.datetime(),
  author: z.string(),
  files: z.array(editionFileSchema),
  // For a person it is shared with, who does not open it. `refused`: they do not read every layer whose figures it
  // shows. `unknown`: one of these layers did not answer, and may do so later.
  closed: z.enum(['refused', 'unknown']).optional(),
});
export type EditionSummary = z.infer<typeof editionSummarySchema>;

export const editionRecordSchema = z.strictObject({
  ...editionSummarySchema.shape,
  definitionId: uuidSchema,
  definition: storedDefinitionSchema,
  results: editionResultsSchema,
});
export type EditionRecord = z.infer<typeof editionRecordSchema>;

// Of the infographics whose refresh period has ended, the longest without an edition first. 50 at most.
export const refreshSchema = z.strictObject({
  id: uuidSchema,
  title: z.string(),
  every: z.enum(['month', 'quarter', 'half-year', 'year']),
  // Null: never frozen. The period then runs from the creation.
  lastEdition: z.strictObject({ id: uuidSchema, createdAt: z.iso.datetime() }).nullable(),
  // False: the period of the page is fixed. It is not due, and can be made to move.
  isRolling: z.boolean(),
});
export type Refresh = z.infer<typeof refreshSchema>;
