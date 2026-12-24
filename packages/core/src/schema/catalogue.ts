import { idSchema } from './common.ts';
import { fieldSchema, layerSourceSchema } from './indicator.ts';
import { z } from './zod.ts';

export const subjectSchema = z.strictObject({
  id: idSchema,
  version: z.int().min(1).max(999_999),
  name: z.string().min(1).max(120),
  description: z.string().max(2000),
  icon: idSchema.nullable(),
});
export type Subject = z.infer<typeof subjectSchema>;

// A level at which the data are read, described by a layer that holds one row for each entity.
export const zoningSchema = z.strictObject({
  id: idSchema,
  singular: z.string().min(1).max(60),
  plural: z.string().min(1).max(60),
  source: layerSourceSchema,
  codeField: fieldSchema,
  nameField: fieldSchema,
  // The zoning above, and the field that holds the code of its entity.
  parent: z.strictObject({ zoning: idSchema, field: fieldSchema }).nullable(),
  // What a value may be divided by: `per` 1000 for a rate per thousand.
  denominators: z
    .array(
      z.strictObject({
        id: idSchema,
        name: z.string().min(1).max(120),
        field: fieldSchema,
        per: z.number().positive(),
        unit: z.string().max(40),
      }),
    )
    .max(100)
    .refine((denominators) => new Set(denominators.map(({ id }) => id)).size === denominators.length, {
      error: 'duplicate denominator id',
    }),
  hasShapes: z.boolean(),
});
export type Zoning = z.infer<typeof zoningSchema>;

export const licenceSchema = z.strictObject({
  // In an infographic, `default` means the default one.
  id: idSchema.refine((id) => id !== 'default', { error: 'reserved id' }),
  name: z.string().min(1).max(200),
});
export type Licence = z.infer<typeof licenceSchema>;
