import { computedDocumentSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { request } from './envelope.ts';

// Apart from `index.ts`: the application sends these requests, and does not carry their schema.

// A page with its maps does not fit in the 2 MB of the other requests. For the service and the renderer alike.
export const MAX_EXPORT_BYTES = 40 * 1024 * 1024;
export const exportOutputSchema = z.enum(['pdf', 'png', 'svg', 'pdf-accessible', 'pdf-printer']);
export type ExportOutput = z.infer<typeof exportOutputSchema>;
export const exportRequestSchema = request(
  z.strictObject({ output: exportOutputSchema, document: computedDocumentSchema }),
);
export type ExportRequest = z.infer<typeof exportRequestSchema>;
