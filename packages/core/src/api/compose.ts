import {
  bounded,
  computedDocumentSchema,
  dataResultSchema,
  definitionSchema,
  frozenLayoutSchema,
  idSchema,
  indicatorSchema,
  licenceSchema,
  MAX_ZONES,
  mapExtentSchema,
  pageThemeSchema,
  refSchema,
  subjectSchema,
  withinLimits,
  writtenSchema,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { assetDrawingSchema } from './assets.ts';
import { timeZoneSchema } from './envelope.ts';
import { seenMapSchema } from './maps.ts';

// Apart from `index.ts`, as in `export.ts`: between the service and the renderer, and the page that it opens.

// The contours of a map are most of them, three for each point: four maps of 2 MB, or one of 5 MB, as the application
// reads them.
const MAX_COMPOSE_VALUES = 1_500_000;
// Of a name, a label or a source: that of the longest text beside the page, in a composed document.
const MAX_TEXT = 2000;

const zoneShapesSchema = z.strictObject({
  zoning: idSchema,
  zones: z
    .array(
      z.strictObject({
        code: z.string(),
        name: z.string(),
        rings: z.array(z.array(z.tuple([z.number(), z.number()])).min(1)),
      }),
    )
    .max(MAX_ZONES),
});

const blockResultSchema = z.strictObject({
  block: idSchema,
  result: bounded(dataResultSchema),
  // Of the other indicators of the block, in their order.
  others: z.array(bounded(dataResultSchema)).max(20),
  reference: bounded(dataResultSchema).nullable(),
  shapes: zoneShapesSchema.nullable(),
});

/** Of the images of a page as they were imported, all together. With twice as much beside the heaviest contours, the
 * renderer fills its memory. */
export const MAX_COMPOSE_IMAGES_BYTES = 8 * 1024 * 1024;
/** An image that the page names: its bytes, or a drawing that is already clean. */
export const composeImageSchema = z.union([
  z.strictObject({
    ...{ id: idSchema, type: z.enum(['image/png', 'image/jpeg']) },
    base64: z.base64().min(1),
  }),
  z.strictObject({ id: idSchema, drawing: assetDrawingSchema }),
]);
export type ComposeImage = z.infer<typeof composeImageSchema>;

const side = z.number().min(-1e9).max(1e9);
const composeMapsSchema = z.strictObject({
  // What each map says of itself. Its file is not there: it is printed once the page says where.
  seen: z
    .array(seenMapSchema.extend({ block: idSchema }))
    .min(1)
    .max(4),
  // Of the entity of the page: its extent, null without a contour, and its contour among its neighbours.
  place: z.strictObject({
    area: z
      .strictObject({ xmin: side, ymin: side, xmax: side, ymax: side, wkid: z.int().positive() })
      .nullable(),
    shapes: zoneShapesSchema.nullable(),
  }),
});
export type ComposeMaps = z.infer<typeof composeMapsSchema>;

const { name, definition, sentence } = indicatorSchema.shape;
/** A page to compose, with its figures: aggregated and already masked. Neither a row, nor a token, nor the address of a layer. */
export const composeRequestSchema = z
  .unknown()
  .refine((input) => withinLimits(input, MAX_COMPOSE_VALUES), { abort: true, error: 'too large' })
  .pipe(
    z.strictObject({
      definition: definitionSchema,
      // The lines saved with it: those whose text is the same are used as they are.
      layout: frozenLayoutSchema.nullable(),
      theme: pageThemeSchema,
      timeZone: timeZoneSchema,
      // Its own tables only list the pages of an atlas: they are not data, and have no source to cite.
      isList: z.boolean().optional(),
      metadata: writtenSchema,
      // One that is missing is said to be so on the page.
      images: z.array(composeImageSchema).max(20).optional(),
      // Of an atlas, whose maps are printed apart. Absent: a map stays an empty frame.
      maps: composeMapsSchema.optional(),
      results: z
        .unknown()
        .refine((input) => withinLimits(input, MAX_COMPOSE_VALUES, MAX_TEXT), {
          abort: true,
          error: 'too long',
        })
        .pipe(
          z
            .array(blockResultSchema)
            .max(200)
            .refine((results) => new Set(results.map(({ block }) => block)).size === results.length, {
              error: 'duplicate block',
            }),
        ),
      // For the texts that the page writes by itself: only what they name.
      about: z.strictObject({
        indicators: z
          .array(
            z.strictObject({
              ...{ ref: refSchema, name, definition, sentence },
              dimensions: z.array(z.strictObject({ id: idSchema, zoning: idSchema.nullable() })).max(100),
            }),
          )
          .max(1000),
        subjects: z.array(subjectSchema.pick({ id: true, name: true })).max(1000),
        // That of the page. Null: it has none.
        entityName: z.string().max(500).nullable(),
        licences: z.array(licenceSchema).max(100),
        defaultLicence: idSchema.nullable(),
      }),
    }),
  );
export type ComposeRequest = z.infer<typeof composeRequestSchema>;

export const composeResponseSchema = z.strictObject({
  // With the automatic texts as they are written on the page.
  definition: definitionSchema,
  document: computedDocumentSchema,
  layout: frozenLayoutSchema,
  problems: z
    .array(
      // `kind`: a problem of the editor. `block`: '' for the page itself.
      z.strictObject({ block: z.string().max(64), kind: z.string().max(40), detail: z.string() }),
    )
    .max(2000),
  // Of each map: where it is, null when its author chose it, and the filters of its layers, in SQL.
  maps: z
    .array(
      z.strictObject({
        ...{ block: idSchema, extent: mapExtentSchema.nullable() },
        filters: z
          .array(z.strictObject({ layer: z.string().max(2000), sql: z.string().max(100_000) }))
          .max(100),
      }),
    )
    .max(4)
    .optional(),
  // A PNG, 480 pixels wide.
  thumbnail: z.base64().max(1_000_000),
});
export type ComposeResponse = z.infer<typeof composeResponseSchema>;
