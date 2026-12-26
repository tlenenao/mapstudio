// What the services exchange about a policy: the rules themselves are only read with the maps.
import { idSchema } from '../schema/common.ts';
import { fieldSchema } from '../schema/indicator.ts';
import { layerUrlSchema } from '../schema/map.ts';
import { styleTypeSchema } from '../schema/style.ts';
import { z } from '../schema/zod.ts';

// What the person in charge of the data allows for a layer. Null: no limit.
export const layerPolicySchema = z.strictObject({
  id: idSchema,
  version: z.int().min(1).max(999_999),
  layer: layerUrlSchema,
  types: z.array(styleTypeSchema).max(20).nullable(),
  palettes: z
    .array(z.enum(['sequential', 'diverging', 'series', 'custom']))
    .max(10)
    .nullable(),
  // Points.
  size: z
    .strictObject({ min: z.number().min(0), max: z.number().min(0) })
    .refine(({ min, max }) => min <= max, { error: 'from the smallest to the largest' })
    .nullable(),
  labelFields: z.array(fieldSchema).max(500).nullable(),
  filterFields: z.array(fieldSchema).max(500).nullable(),
  expert: z.boolean(),
  // The indicators that hide small numbers of this layer, and although which its rows may be drawn. Signed for
  // a threshold, or a lower one. An indicator that is not here, or that hides more since, closes the layer again.
  showsProtected: z
    .array(z.strictObject({ indicator: idSchema, threshold: z.int().min(3).max(1000) }))
    .max(200),
});
export type LayerPolicy = z.infer<typeof layerPolicySchema>;

// A layer that this indicator reads while it hides the numbers under its threshold.
export const protectedLayerSchema = z.strictObject({
  url: z.string(),
  indicator: z.string(),
  name: z.string(),
  threshold: z.int(),
});
export type ProtectedLayer = z.infer<typeof protectedLayerSchema>;

/** A signature that no longer opens what it was given for. */
export const signatureSchema = z.strictObject({
  policy: idSchema,
  layer: layerUrlSchema,
  indicator: idSchema,
  name: z.string(),
  // The threshold that was signed for, and that of the indicator now.
  signed: z.int(),
  threshold: z.int(),
  // `source`: no version of the indicator reads this layer.
  reason: z.enum(['threshold', 'source']),
});
export type Signature = z.infer<typeof signatureSchema>;

// Those of `PolicyProblem`, in policy.ts. `map-not-seen`: the Portal did not show the map, and something is protected.
// `map-too-large`: the same, for good. `too-many-maps`: in one page.
// `too-long`: with `map-refused`, too many drawings for the PDF of a printer.
export const refusalKindSchema = z.enum([
  ...(['type', 'palette', 'size', 'label', 'filter', 'expert', 'protected'] as const),
  ...(['unknown-source', 'other-layer', 'unreadable-source', 'map-not-seen'] as const),
  ...(['map-too-large', 'too-many-maps', 'too-long'] as const),
]);
export type RefusalKind = z.infer<typeof refusalKindSchema>;
