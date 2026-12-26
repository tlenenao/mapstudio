import { layerThresholdSchema } from '../disclosure/threshold.ts';
import { formatIdSchema, frozenLayoutSchema, idSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { protectedLayerSchema, refusalKindSchema } from '../style/policy-schema.ts';
import { catalogueFields, deploymentFields, rightSchema } from './catalogue.ts';
import { revisionSchema, storedDefinitionSchema, timeZoneSchema, uuidSchema } from './envelope.ts';
import { accessSchema } from './sharing.ts';

export * from './assets.ts';
export * from './bin.ts';
export * from './catalogue.ts';
export * from './compose.ts';
export * from './editions.ts';
export * from './export.ts';
export * from './jobs.ts';
export * from './maps.ts';
export * from './measures.ts';
export * from './models.ts';
export * from './notices.ts';
export * from './ops.ts';
export * from './quotas.ts';
export * from './refresh.ts';
export * from './requests.ts';
export * from './series.ts';
export * from './sharing.ts';
export * from './styles.ts';
export * from './transfer.ts';

const momentSchema = z.iso.datetime();

// Public: just enough to sign in.
export const appConfigSchema = z.strictObject({ portalUrl: z.string(), clientId: z.string() });
export type AppConfig = z.infer<typeof appConfigSchema>;

// Once signed in: addresses of layers, filters and thresholds need not be public.
export const appSettingsSchema = z.strictObject({
  trustedUrls: z.array(z.string()),
  // Never sent a token: only the maps need to know them.
  publicUrls: z.array(z.string()),
  timeZone: timeZoneSchema,
  ...catalogueFields,
  // Of the person who asks, and offered to no one else.
  ownSkins: catalogueFields.skins,
  // Of the whole catalogue, for `withPageThreshold`: every version counts, those that are no longer offered too.
  thresholds: z.array(layerThresholdSchema),
  // The same for the maps, with the indicator to sign for.
  protectedLayers: z.array(protectedLayerSchema),
  ...deploymentFields,
  // Those of the person who asks.
  rights: z.array(rightSchema),
  // Null: off, and nothing on the screen speaks of it. `simulated`: no model answers.
  assistant: z.strictObject({ provider: z.enum(['simulated', 'model']) }).nullable(),
  // Whether this service takes long jobs.
  jobs: z.boolean(),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const definitionSummarySchema = z.strictObject({
  id: uuidSchema,
  title: z.string(),
  format: formatIdSchema,
  revision: revisionSchema,
  updatedAt: momentSchema,
  // Of the person who asks.
  access: accessSchema,
  owner: z.string(),
  /** With a group, at least. */
  shared: z.boolean(),
});
export type DefinitionSummary = z.infer<typeof definitionSummarySchema>;

// Of a version: the identifier of its infographic, its own revision, and the moment it was named.
export const definitionRecordSchema = z.strictObject({
  id: uuidSchema,
  revision: revisionSchema,
  updatedAt: momentSchema,
  definition: storedDefinitionSchema,
  layout: frozenLayoutSchema.nullable(),
  access: accessSchema,
  owner: z.string(),
  // Who else changes it now. Null: nobody, or the person who asks.
  editor: z.string().nullable(),
  editingSince: momentSchema.nullable(),
});
export type DefinitionRecord = z.infer<typeof definitionRecordSchema>;

export const changeResponseSchema = z.strictObject({ revision: revisionSchema });
export type ChangeResponse = z.infer<typeof changeResponseSchema>;

export const versionSummarySchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  revision: revisionSchema,
  // The username of who named it.
  author: z.string(),
  createdAt: momentSchema,
});
export type VersionSummary = z.infer<typeof versionSummarySchema>;

export const lockResponseSchema = z.strictObject({
  holder: z.enum(['you', 'other-tab']),
  expiresAt: momentSchema,
});
export type LockResponse = z.infer<typeof lockResponseSchema>;

export const apiErrorCodeSchema = z.enum([
  'invalid',
  'unauthenticated',
  // Signed in, but without the right to do this.
  'forbidden',
  // The infographic is shared with the person, but this edition may show a layer that they cannot read.
  'no-source-access',
  'not-found',
  'conflict',
  // Something else still needs it: it only goes when the person asks for both.
  'in-use',
  'locked',
  'too-large',
  'quota',
  'unavailable',
  // What is stored under this identifier can no longer be read: it would fail again.
  'unreadable',
  // The exports of the day are spent.
  'export-quota',
  // The series of the day are spent.
  'series-quota',
  // The calls of the assistant of the day are spent.
  'assistant-quota',
  // No room for one more image of the person: too many megabytes, which a quota sets, or too many images.
  'asset-quota',
  'asset-count',
  // No room for one more file of the person.
  'storage-quota',
  // Too many exports, or calls of the assistant, at this moment: try again soon.
  'busy',
  // The page took too long to make: it would again.
  'export-timeout',
  // A kind of file that this version of the service cannot make, or an image that it does not take.
  'unsupported',
  // The file of a map cannot be laid on the page: it would fail again.
  'map-refused',
  // The person already has a job in progress.
  'job-running',
  // This service takes no long job: it has no key to keep their tokens.
  'jobs-off',
  // A layer of a map is not drawn as its policy allows, or may show what an indicator hides.
  'style-refused',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
// `revision`: the current one, with `conflict` only. `block`: that of the map, with `map-refused`, if it is known, and
// `style-refused`. With `invalid`, that of an image which the infographic does not show, for a model.
export const apiErrorSchema = z.strictObject({
  error: apiErrorCodeSchema,
  // A JSON Pointer. With `invalid`, of what is refused in the body. With `style-refused`, inside the block:
  // `/layers/2/style/spec/type`, or `/webmap` and `/basemap` for what they bring.
  path: z.string().optional(),
  revision: revisionSchema.optional(),
  block: idSchema.optional(),
  // Why, with `style-refused`, and with `map-refused` if it is `too-long`.
  kind: refusalKindSchema.optional(),
  // With `style-refused` only: the key of the layer in its web map, if there is one.
  layer: z.string().max(100).optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
