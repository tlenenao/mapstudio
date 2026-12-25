import { z } from '../schema/zod.ts';
import { request } from './envelope.ts';

// Closed lists and numbers only: no word of a person nor of a page can come this way.

/** In milliseconds. Each budget is one of them: the share that keeps it is exact. */
export const EDGES = [
  50, 100, 200, 300, 500, 1000, 1500, 2000, 4000, 5000, 10_000, 15_000, 30_000, 60_000,
] as const;
/** The rank in EDGES, counted from 1, of the first edge that is not under `ms`. One more: beyond the last. 0: no duration. */
export function bucketOf(ms?: number): number {
  if (ms === undefined) return 0;
  const rank = EDGES.findIndex((edge) => ms <= edge);
  return (rank < 0 ? EDGES.length : rank) + 1;
}

export const measureNameSchema = z.enum([
  ...['open', 'first-map', 'interaction', 'feedback', 'cached', 'query'],
  ...['map-style', 'first-variant', 'variants'],
] as const);
export type MeasureName = z.infer<typeof measureNameSchema>;
/** The time given to each one, in milliseconds. */
export const BUDGETS: Record<MeasureName, (typeof EDGES)[number]> = {
  ...{ open: 2000, 'first-map': 4000, interaction: 200, feedback: 100, cached: 300, query: 1500 },
  ...{ 'map-style': 500, 'first-variant': 2000, variants: 5000 },
};

/** Where an error of our own code happened. Never its message, which may hold a text of the page. */
export const errorSchema = z.strictObject({
  screen: z.enum(['library', 'editor', 'admin', 'other']),
  file: z
    .string()
    .regex(/^[\w.-]{1,100}\.js$/)
    .nullable(),
  line: z.int().min(0).max(9_999_999),
  column: z.int().min(0).max(9_999_999),
});

export const measuresRequestSchema = request(
  z.strictObject({
    measures: z
      .array(z.strictObject({ name: measureNameSchema, ms: z.number().min(0).max(600_000) }))
      .max(50),
    errors: z.array(errorSchema).max(10),
  }),
);
export type MeasuresRequest = z.infer<typeof measuresRequestSchema>;
