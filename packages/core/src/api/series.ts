import { z } from '../schema/zod.ts';
import { uuidSchema } from './envelope.ts';
import { jobFailureSchema } from './jobs.ts';

/** In one day, for one person. A page made again does not count. */
export const MAX_SERIES_A_DAY = 3;
/** Its board, with the pictures of its pages. The infographics stay. */
export const SERIES_DAYS = 90;

/**
 * `waiting`: its job goes on. `stopped`: its job ended before this page. `ready`: nothing to tell when it was made, its
 * maps not checked. `review`: made, and to be looked at.
 */
export const seriesStateSchema = z.enum(['waiting', 'stopped', 'ready', 'review', 'failed']);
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
  // Of a failed one: `no-data`, its data have nothing about it. Of a stopped one: that of its job, null if cancelled.
  failure: z.enum([...jobFailureSchema.options, 'no-data']).nullable(),
  problems: z.array(seriesProblemSchema),
  hasThumbnail: z.boolean(),
  // Its infographic was saved since: the rest is what it was when it was made.
  isChanged: z.boolean(),
});
export type SeriesItem = z.infer<typeof seriesItemSchema>;
/** Not made, and it may come: the series keeps its definition, so that some reasons would only come back. */
export const isMissing = ({ state, failure }: Pick<SeriesItem, 'state' | 'failure'>): boolean =>
  state === 'stopped' || (state === 'failed' && failure !== 'page' && failure !== 'too-many-rows');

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
