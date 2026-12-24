import { bounded, svgNodeSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { uuidSchema } from './envelope.ts';

// The images of a person. A PNG or a JPEG travels as its bytes, a drawing as the JSON of an `SvgNode`: no SVG file.

export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
export const MAX_DRAWING_BYTES = 1024 * 1024;
/** In pixels, once decoded. */
export const MAX_ASSET_PIXELS = 40_000_000;

export const assetDrawingSchema = bounded(svgNodeSchema.refine(({ tag }) => tag === 'svg'));

export const assetResponseSchema = z.strictObject({
  id: uuidSchema,
  // In pixels. Of a drawing: those of its `viewBox`.
  width: z.number().positive(),
  height: z.number().positive(),
});
export type AssetResponse = z.infer<typeof assetResponseSchema>;
