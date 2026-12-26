import { licenceSchema, subjectSchema, zoningSchema } from '../schema/catalogue.ts';
import { bounded, idSchema, indicatorSchema } from '../schema/index.ts';
import { mapSettingsSchema } from '../schema/map-settings.ts';
import { z } from '../schema/zod.ts';
import { layerPolicySchema } from '../style/policy.ts';
import { charterSchema, skinSchema } from '../theme/skins.ts';

export const catalogueKindSchema = z.enum(['subject', 'indicator', 'skin', 'layer-policy']);
export type CatalogueKind = z.infer<typeof catalogueKindSchema>;
// `indicators`: publish subjects and indicators. `settings`: publish skins and the policies of the layers.
export const rightSchema = z.enum(['indicators', 'settings']);
export type Right = z.infer<typeof rightSchema>;

export const catalogueContentSchemas = {
  subject: bounded(subjectSchema),
  indicator: bounded(indicatorSchema),
  skin: skinSchema,
  'layer-policy': bounded(layerPolicySchema),
};
export type CatalogueContent = {
  [Kind in CatalogueKind]: z.infer<(typeof catalogueContentSchemas)[Kind]>;
};

const versionSchema = z.int().min(1).max(999_999);
export const catalogueEntrySchema = <T extends z.ZodType>(content: T) =>
  z.strictObject({
    kind: catalogueKindSchema,
    id: idSchema,
    version: versionSchema,
    retired: z.boolean(),
    createdAt: z.iso.datetime(),
    // A later version hides more: `content` has the threshold of that one.
    raisedThreshold: z.boolean(),
    // Null in a list: this version cannot be read. The next one repairs it.
    content: content.nullable(),
  });
export type CatalogueEntry<T> = {
  kind: CatalogueKind;
  id: string;
  version: number;
  retired: boolean;
  createdAt: string;
  raisedThreshold: boolean;
  content: T | null;
};
/** The threshold of a version that a page reads: a raised one applies at once, a lowered one does not. */
export const effectiveThreshold = (asked: number | null, latest: number | null): number | null =>
  Math.max(asked ?? 0, latest ?? 0) || null;
// `base`: the entry that the person edits, and its last version when they read it. Null: a new entry.
export const publishRequestSchema = <T extends z.ZodType>(content: T) =>
  z.strictObject({ base: z.strictObject({ id: idSchema, version: versionSchema }).nullable(), content });
export const retireRequestSchema = z.strictObject({ base: versionSchema, retired: z.boolean() });
/** To a publication and to a retirement. */
export const publishResponseSchema = z.strictObject({ version: versionSchema, retired: z.boolean() });

/** What the deployment decides, not the catalogue. */
export const deploymentFields = {
  zonings: bounded(z.array(zoningSchema).max(100)),
  licences: bounded(z.array(licenceSchema).max(100)),
  defaultLicence: idSchema.nullable(),
  // A number of the spatial references of ArcGIS. Null: that of the layer.
  projection: z.int().min(1).max(999_999).nullable(),
  charter: charterSchema.nullable(),
  maps: mapSettingsSchema,
};
// Each entry within the limits, not all together: a long catalogue must not take the settings down.
export const catalogueFields = {
  subjects: z.array(catalogueContentSchemas.subject),
  indicators: z.array(catalogueContentSchemas.indicator),
  skins: z.array(catalogueContentSchemas.skin),
  policies: z.array(catalogueContentSchemas['layer-policy']),
};
