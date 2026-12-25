import { bounded, idSchema } from '../schema/common.ts';
import { itemIdSchema, layerSettingSchema, layerUrlSchema } from '../schema/map.ts';
import { rendererSchema } from '../schema/renderer.ts';
import { labelSchema, styleSpecSchema } from '../schema/style.ts';
import { z } from '../schema/zod.ts';

const versionSchema = z.int().min(1).max(999_999);

/** A style kept for a layer, by the person who made it. */
export const mapStyleSchema = bounded(
  z
    .strictObject({
      id: idSchema,
      version: versionSchema,
      name: z.string().min(1).max(120),
      layer: layerUrlSchema,
      // Null: the renderer was written by an expert.
      spec: styleSpecSchema.nullable(),
      renderer: rendererSchema,
      labels: labelSchema.nullable(),
      // Of the Portal, whose members see the style. Empty: its author only.
      groups: z.array(itemIdSchema).max(20),
    })
    // A layer must be able to take it.
    .refine(
      ({ spec, renderer }) =>
        layerSettingSchema.shape.style.safeParse({ from: null, spec, renderer, edited: false }).success,
      { error: 'too many classes or categories', path: ['renderer'] },
    ),
);
export type MapStyle = z.infer<typeof mapStyleSchema>;

/** The styles that a person sees for a layer. `mine`: they may publish and retire it. */
export const styleListSchema = z.strictObject({
  items: z.array(z.strictObject({ style: mapStyleSchema, mine: z.boolean() })),
});
export type StyleList = z.infer<typeof styleListSchema>;
/** `base`: the last version, as the person read it. */
export const retireStyleSchema = z.strictObject({ base: versionSchema });
