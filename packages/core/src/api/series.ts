import { z } from '../schema/zod.ts';
import { uuidSchema } from './envelope.ts';
import { jobFailureSchema } from './jobs.ts';

/** In one day, for one person. A page made again does not count. */
export const MAX_SERIES_A_DAY = 3;
/** Its board, with the pictures of its pages. The infographics stay. */
export const SERIES_DAYS = 90;

/** `waiting`: not made, perhaps because the job was cancelled. `review`: made, and to be looked at. */
export const seriesStateSchema = z.enum(['waiting', 'ready', 'review', 'failed']);
export type SeriesState = z.infer<typeof seriesStateSchema>;

export const seriesProblemSchema = z.strictObject({
  // '' for the page itself.
  block: z.string().max(64),
  // One of the editor, or `other-entity`: a fixed text names the entity of the original; or `lost-image`: it is gone.
  kind: z.string().max(40),
  detail: z.string().max(500),
});
export type SeriesProblem = z.infer<typeof seriesProblemSchema>;

export const seriesItemSchema = z.strictObject({
  n: z.int().min(1),
  name: z.string(),
  state: seriesStateSchema,
  // Its infographic. Null: not made, or deleted since.
  definition: uuidSchema.nullable(),
  // Of a failed one. `no-data`: its data have nothing about it.
  failure: z.enum([...jobFailureSchema.options, 'no-data']).nullable(),
  problems: z.array(seriesProblemSchema),
  hasThumbnail: z.boolean(),
});
export type SeriesItem = z.infer<typeof seriesItemSchema>;

/** `id`: also that of the job that makes it. */
export const seriesSchema = z.strictObject({
  id: uuidSchema,
  title: z.string(),
  createdAt: z.iso.datetime(),
  items: z.array(seriesItemSchema),
  // Of today, for this person: each page that is exported counts.
  exportsLeft: z.int().min(0),
});
export type Series = z.infer<typeof seriesSchema>;
