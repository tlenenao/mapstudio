import { MAX_PATCHES, patchSchema } from '../history/patch-schema.ts';
import {
  computedDocumentSchema,
  type Definition,
  DefinitionError,
  formatIdSchema,
  frozenLayoutSchema,
  LIMITS_MESSAGE,
  parseDefinition,
  withinLimits,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { catalogueFields, deploymentFields, rightSchema } from './catalogue.ts';

export * from './catalogue.ts';

// One spelling: they are compared as text.
const uuidSchema = z.uuid().toLowerCase();
// The largest integer of a PostgreSQL column.
const revisionSchema = z.int().min(1).max(2_147_483_647);
const momentSchema = z.iso.datetime();
const textSchema = (max: number) => z.string().trim().min(1).max(max, { abort: true }).refine(withinLimits);

// A definition and a layout, each as large as allowed, and the envelope of MAX_PATCHES patches.
const MAX_REQUEST_VALUES = 105_000;
// First of all: 500 patches, each within the limits of one value, would exhaust the memory of the service.
const request = <T extends z.ZodType>(schema: T) =>
  z
    .unknown()
    .refine((input) => withinLimits(input, MAX_REQUEST_VALUES), { abort: true, error: LIMITS_MESSAGE })
    .pipe(schema);

// Not `definitionSchema`: an older definition is migrated, and a more recent one is named.
const storedDefinitionSchema = z.unknown().transform((input, context): Definition => {
  try {
    return parseDefinition(input);
  } catch (error) {
    if (!(error instanceof DefinitionError)) throw error;
    context.addIssue({ code: 'custom', message: error.code });
    return z.NEVER;
  }
});

// Public: just enough to sign in.
export const appConfigSchema = z.strictObject({ portalUrl: z.string(), clientId: z.string() });
export type AppConfig = z.infer<typeof appConfigSchema>;

const isTimeZone = (timeZone: string) => {
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    return false;
  }
};
// Once signed in: addresses of layers, filters and thresholds need not be public.
export const appSettingsSchema = z.strictObject({
  trustedUrls: z.array(z.string()),
  // An unknown one throws at each use.
  timeZone: z.string().refine(isTimeZone),
  ...catalogueFields,
  ...deploymentFields,
  // Those of the person who asks.
  rights: z.array(rightSchema),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const definitionSummarySchema = z.strictObject({
  id: uuidSchema,
  title: z.string(),
  format: formatIdSchema,
  revision: revisionSchema,
  updatedAt: momentSchema,
});
export type DefinitionSummary = z.infer<typeof definitionSummarySchema>;

// Of a version: the identifier of its infographic, its own revision, and the moment it was named.
export const definitionRecordSchema = z.strictObject({
  id: uuidSchema,
  revision: revisionSchema,
  updatedAt: momentSchema,
  definition: storedDefinitionSchema,
  layout: frozenLayoutSchema.nullable(),
});
export type DefinitionRecord = z.infer<typeof definitionRecordSchema>;

export const createRequestSchema = request(
  z.strictObject({ definition: storedDefinitionSchema, layout: frozenLayoutSchema.nullable() }),
);
export type CreateRequest = z.infer<typeof createRequestSchema>;

// The header `X-Tab`.
export const tabSchema = uuidSchema;

export const changeRequestSchema = request(
  z.strictObject({
    changeId: uuidSchema,
    baseRevision: revisionSchema,
    // Of the definition that the patches change. The first version of the application does not send it.
    schemaVersion: z.int().default(1),
    // 200 characters, and room for « Annuler : » or « Rétablir : ».
    label: textSchema(240),
    patches: z.array(patchSchema).min(1).max(MAX_PATCHES, { abort: true }),
    // Null: unchanged.
    layout: frozenLayoutSchema.nullable(),
  }),
);
export type ChangeRequest = z.infer<typeof changeRequestSchema>;
export const changeResponseSchema = z.strictObject({ revision: revisionSchema });
export type ChangeResponse = z.infer<typeof changeResponseSchema>;

export const versionRequestSchema = request(z.strictObject({ name: textSchema(120) }));
export type VersionRequest = z.infer<typeof versionRequestSchema>;
export const versionSummarySchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  revision: revisionSchema,
  createdAt: momentSchema,
});
export type VersionSummary = z.infer<typeof versionSummarySchema>;

export const lockRequestSchema = request(z.strictObject({ takeOver: z.boolean().optional() }));
export type LockRequest = z.infer<typeof lockRequestSchema>;
export const lockResponseSchema = z.strictObject({
  holder: z.enum(['you', 'other-tab']),
  expiresAt: momentSchema,
});
export type LockResponse = z.infer<typeof lockResponseSchema>;

// A page with its maps does not fit in the 2 MB of the other requests. For the service and the renderer alike.
export const MAX_EXPORT_BYTES = 40 * 1024 * 1024;
export const exportOutputSchema = z.enum(['pdf', 'png', 'svg', 'pdf-accessible', 'pdf-printer']);
export type ExportOutput = z.infer<typeof exportOutputSchema>;
export const exportRequestSchema = request(
  z.strictObject({ output: exportOutputSchema, document: computedDocumentSchema }),
);
export type ExportRequest = z.infer<typeof exportRequestSchema>;

export const apiErrorCodeSchema = z.enum([
  'invalid',
  'unauthenticated',
  // Signed in, but without the right to do this.
  'forbidden',
  'not-found',
  'conflict',
  'locked',
  'too-large',
  'quota',
  'unavailable',
  // What is stored under this identifier can no longer be read: it would fail again.
  'unreadable',
  // The exports of the day are spent.
  'export-quota',
  // Too many exports at this moment: try again soon.
  'busy',
  // The page took too long to make: it would again.
  'export-timeout',
  // A kind of file that this version of the service cannot make.
  'unsupported',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
// `revision`: the current one, with `conflict` only.
export const apiErrorSchema = z.strictObject({
  error: apiErrorCodeSchema,
  // Of what is refused in the body, with `invalid` only: a JSON Pointer.
  path: z.string().optional(),
  revision: revisionSchema.optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
