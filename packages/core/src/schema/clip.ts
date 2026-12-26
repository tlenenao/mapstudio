import { bounded, idSchema } from './common.ts';
import { blockSchema, MAX_TABLES, SCHEMA_VERSION, typedTableSchema } from './definition.ts';
import { z } from './zod.ts';

/** Blocks on their way from one page to another, by the clipboard: anyone can have written it. */
export const clipSchema = bounded(
  z.strictObject({
    version: z.literal(SCHEMA_VERSION),
    // The infographic they come from. Null: it is not stored.
    from: idSchema.nullable(),
    blocks: z.array(blockSchema).min(1).max(200),
    // Those that the blocks show.
    tables: z.array(typedTableSchema).max(MAX_TABLES),
  }),
);
export type Clip = z.infer<typeof clipSchema>;
