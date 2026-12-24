import { type ComputedDocument, computedDocumentSchema } from '../schema/index.ts';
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

// Of the maps drawn in an accessible PDF. Two exports at once with 4 MB each take 949 of the 1536 MB of the renderer;
// with 8 MB, 1431: see the `pdf` job.
export const MAX_DRAWINGS_BYTES = 4 * 1024 * 1024;
/** The heaviest map, when the drawings are too heavy together. */
export function tooHeavyMap({ pages, files }: ComputedDocument): string | null {
  const maps = pages
    .flatMap(({ blocks }) => blocks)
    .flatMap(({ id, content }) => {
      const file = content.kind === 'map' && files.find((file) => file.id === content.files.svg);
      return file ? [{ id, bytes: (file.base64.length * 3) / 4 }] : [];
    })
    .sort((a, b) => b.bytes - a.bytes);
  return maps.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_DRAWINGS_BYTES ? (maps[0]?.id ?? null) : null;
}
