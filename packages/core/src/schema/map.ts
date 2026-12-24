import { idSchema, refSchema, rotationSchema } from './common.ts';
import { periodSchema } from './data.ts';
import { fieldSchema } from './indicator.ts';
import { rendererSchema } from './renderer.ts';
import { labelSchema, MAX_CATEGORIES, MAX_CLASSES, styleSpecSchema } from './style.ts';
import { z } from './zod.ts';

// Identifier of an item of the target Portal.
export const itemIdSchema = z.string().regex(/^[0-9a-f]{32}$/);

// Host, port, folders, service, layer. Letters, digits, `_.~-` and the escapes of other letters: no user, no query.
// An escape that hides a sign of ASCII is refused, but for the space: `%3Ftoken%3D` is a query for a careless server.
const LAYER_URL =
  /^https:\/\/[a-z\d.-]+(?::\d{1,5})?(?:\/(?!\.{1,2}\/)(?:[\p{L}\p{N}_.~-]|%20|%[89a-f][\da-f])+)+\/(?:FeatureServer|MapServer)\/\d{1,9}$/iu;
export const layerUrlSchema = z.string().max(2000, { abort: true }).regex(LAYER_URL);

export const layerFilterSchema = z.strictObject({
  field: fieldSchema,
  test: z.discriminatedUnion('is', [
    z.strictObject({
      is: z.literal('one-of'),
      values: z
        .array(z.union([z.string().max(200), z.number()]))
        .min(1)
        .max(50),
    }),
    // Both included. Null: no bound on this side.
    z
      .strictObject({ is: z.literal('between'), from: z.number().nullable(), to: z.number().nullable() })
      .refine(({ from, to }) => from === null || to === null || from <= to, {
        error: 'from the lowest to the highest',
      }),
    // The entity and the period of the infographic: they follow it.
    z.strictObject({ is: z.literal('entity') }),
    // Null: that of the page.
    z.strictObject({ is: z.literal('period'), period: periodSchema.nullable() }),
  ]),
});
export type LayerFilter = z.infer<typeof layerFilterSchema>;

export const layerSettingSchema = z
  .strictObject({
    // Of the layer in the web map, or made here for an added one.
    key: z.string().min(1).max(100),
    // Null: a layer of the web map that is not a feature layer. It can only be shown, hidden, faded.
    url: layerUrlSchema.nullable(),
    added: z.boolean(),
    // Null: as in the web map.
    visible: z.boolean().nullable(),
    opacity: z.number().min(0).max(1).nullable(),
    filters: z.array(layerFilterSchema).max(5),
    // Null: the original drawing. `spec` null: the renderer was written by an expert.
    style: z
      .strictObject({
        from: refSchema.nullable(),
        spec: styleSpecSchema.nullable(),
        renderer: rendererSchema,
      })
      .refine(
        ({ spec, renderer }) =>
          !spec ||
          !(
            (renderer.type === 'classBreaks' && renderer.classBreakInfos.length > MAX_CLASSES) ||
            (renderer.type === 'uniqueValue' && renderer.uniqueValueInfos.length > MAX_CATEGORIES)
          ),
        { error: 'too many classes or categories', path: ['renderer'] },
      )
      .nullable(),
    labels: labelSchema.nullable(),
  })
  .refine(({ url, added, filters, style, labels }) => url || !(added || filters.length || style || labels), {
    error: 'only a feature layer can be added, filtered, drawn or labelled',
    path: ['url'],
  });
export type LayerSetting = z.infer<typeof layerSettingSchema>;

// The centre. `scale`: the nominal one, that the print service receives. For that of the ground, `groundFactor`.
export const mapExtentSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  wkid: z.int().positive(),
  scale: z.number().positive(),
});
export type MapExtent = z.infer<typeof mapExtentSchema>;

// What a map block holds, besides what every block has.
export const mapContentSchema = z.strictObject({
  // Null: a blank map, with its added layers only.
  webmap: itemIdSchema.nullable(),
  extent: z.union([z.literal('auto'), mapExtentSchema]),
  // Of the ground, in degrees. That of the block is in its placement.
  rotation: rotationSchema,
  projection: z.enum(['web-map', 'local']),
  // `same`: this map takes the extent of the other one. `inset`: the other one shows where this one is.
  link: z.strictObject({ block: idSchema, as: z.enum(['same', 'inset']) }).nullable(),
  basemap: z.strictObject({
    source: z.discriminatedUnion('from', [
      // The light one of the organisation.
      z.strictObject({ from: z.literal('default') }),
      z.strictObject({ from: z.literal('web-map') }),
      z.strictObject({ from: z.literal('item'), item: itemIdSchema }),
      z.strictObject({ from: z.literal('none') }),
    ]),
    opacity: z.number().min(0).max(1),
    grey: z.boolean(),
  }),
  // From the bottom to the top. A layer of the web map that is not here is as in the web map, under the others.
  layers: z
    .array(layerSettingSchema)
    .max(30)
    .superRefine((layers, context) => {
      const seen = new Set<string>();
      layers.forEach(({ key }, l) => {
        if (seen.has(key)) context.addIssue({ code: 'custom', message: 'duplicate key', path: [l, 'key'] });
        seen.add(key);
      });
    }),
  decor: z.strictObject({
    legend: z.enum(['below', 'right', 'none']),
    scaleBar: z.boolean(),
    north: z.boolean(),
    locator: z.boolean(),
  }),
});
export type MapContent = z.infer<typeof mapContentSchema>;

// Of the deployment.
export const mapSettingsSchema = z.strictObject({
  // Null: the print service of the organisation. Neither credentials nor a query, as for the layers.
  printUrl: z
    .url({ protocol: /^https$/ })
    .max(2000)
    .regex(/^[^\s?#@\\]+$/)
    .nullable(),
  basemap: itemIdSchema.nullable(),
  // On the print server AND served to the SDK. Empty: no labels.
  labelFonts: z.array(z.string().min(1).max(60)).max(10),
  freeColors: z.boolean(),
});
export type MapSettings = z.infer<typeof mapSettingsSchema>;
