import { formatIdSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { uuidSchema } from './envelope.ts';

/** How long an infographic stays in the bin. */
export const BIN_DAYS = 30;

export const binPageSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      id: uuidSchema,
      title: z.string(),
      format: formatIdSchema,
      deletedAt: z.iso.datetime(),
      // How many frozen editions it has. They keep it in the bin until its owner deletes it for good.
      editions: z.int().min(0),
      // Not before. Null: never, because of its editions.
      purgedAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type BinPage = z.infer<typeof binPageSchema>;
