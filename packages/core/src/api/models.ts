import { answersSchema, modelAskSchema } from '../models/index.ts';
import { formatIdSchema, withinLimits } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { request, revisionSchema, storedDefinitionSchema, uuidSchema } from './envelope.ts';
import { groupIdSchema } from './sharing.ts';

// Versions of a model are counted as the revisions of an infographic.
const versionSchema = revisionSchema;
const asksSchema = z
  .array(modelAskSchema)
  .max(modelAskSchema.options.length)
  .refine((asks) => new Set(asks).size === asks.length, { error: 'asked twice' });

/** `definition`: the infographic that it is made from, as it was at this revision. The service takes its values out. */
export const saveModelSchema = request(
  z.strictObject({
    definition: uuidSchema,
    revision: revisionSchema,
    name: z.string().trim().min(1).max(120, { abort: true }).refine(withinLimits),
    description: z.string().trim().max(500, { abort: true }).refine(withinLimits),
    asks: asksSchema,
  }),
);
export type SaveModel = z.infer<typeof saveModelSchema>;
export const savedModelSchema = z.strictObject({ id: uuidSchema, version: versionSchema });
export type SavedModel = z.infer<typeof savedModelSchema>;

/** `version`: the one that was checked, for a model given to everyone. */
export const modelScopeSchema = request(
  z.discriminatedUnion('scope', [
    z.strictObject({ scope: z.literal('personal') }),
    z.strictObject({ scope: z.literal('group'), group: groupIdSchema }),
    z.strictObject({ scope: z.literal('organisation'), version: versionSchema }),
  ]),
);
export type ModelScope = z.infer<typeof modelScopeSchema>;

export const modelSummarySchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  description: z.string(),
  asks: z.array(modelAskSchema),
  format: formatIdSchema,
  // The last one: no other is given.
  version: versionSchema,
  updatedAt: z.iso.datetime(),
  owner: z.string(),
  scope: z.enum(['personal', 'group', 'organisation']),
  group: groupIdSchema.nullable(),
  /** The person who asks may publish a version, share it and delete it. */
  canEdit: z.boolean(),
});
export type ModelSummary = z.infer<typeof modelSummarySchema>;
export const modelListSchema = z.strictObject({ items: z.array(modelSummarySchema) });
export const modelRecordSchema = modelSummarySchema.extend({ definition: storedDefinitionSchema });
export type ModelRecord = z.infer<typeof modelRecordSchema>;

export const useModelSchema = request(z.strictObject({ version: versionSchema, answers: answersSchema }));
export type UseModel = z.infer<typeof useModelSchema>;

/** The model that an infographic was made from. Null: none, or none that the person who asks can reach. */
export const modelOriginSchema = z.strictObject({
  model: z
    .strictObject({
      id: uuidSchema,
      name: z.string(),
      // The one that the infographic follows, or that its author left aside.
      version: versionSchema,
      // The one that the page was made from, or last took, and its answers then.
      taken: versionSchema,
      latest: versionSchema,
      answers: answersSchema,
      /** What was taken: what the person did since is told from it. Null: nothing newer. */
      base: storedDefinitionSchema.nullable(),
    })
    .nullable(),
});
export type ModelOrigin = z.infer<typeof modelOriginSchema>;
/** As in the origin. The infographic itself changes as by any other act. `taken` before `version`: left aside, and not told again. */
export const followModelSchema = request(
  z
    .strictObject({ version: versionSchema, taken: versionSchema, answers: answersSchema })
    .refine(({ version, taken }) => taken <= version, { path: ['taken'] }),
);
export type FollowModel = z.infer<typeof followModelSchema>;
