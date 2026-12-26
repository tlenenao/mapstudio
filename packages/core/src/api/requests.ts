import { patchSchema } from '../history/patch-schema.ts';
import { frozenLayoutSchema, MAX_PATCHES, withinLimits } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { request, revisionSchema, storedDefinitionSchema, uuidSchema } from './envelope.ts';

// Apart from `index.ts`, as in `export.ts`: the application sends these requests, and does not carry their schema.

const textSchema = (max: number) => z.string().trim().min(1).max(max, { abort: true }).refine(withinLimits);

export const createRequestSchema = request(
  z.strictObject({
    definition: storedDefinitionSchema,
    layout: frozenLayoutSchema.nullable(),
    // The infographic that it is a copy of: what its maps show there is not judged again.
    from: uuidSchema.optional(),
  }),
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
    // The assistant proposed it, and the person accepted it. An application that is already open does not say it.
    assistant: z.boolean().default(false),
    patches: z.array(patchSchema).min(1).max(MAX_PATCHES, { abort: true }),
    // Null: unchanged.
    layout: frozenLayoutSchema.nullable(),
  }),
);
export type ChangeRequest = z.infer<typeof changeRequestSchema>;

export const versionRequestSchema = request(z.strictObject({ name: textSchema(120) }));
export type VersionRequest = z.infer<typeof versionRequestSchema>;

export const lockRequestSchema = request(z.strictObject({ takeOver: z.boolean().optional() }));
export type LockRequest = z.infer<typeof lockRequestSchema>;
