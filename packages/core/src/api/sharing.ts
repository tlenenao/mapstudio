import { itemIdSchema } from '../schema/map.ts';
import { z } from '../schema/zod.ts';
import { uuidSchema } from './envelope.ts';

/** What a person may do with an infographic. Each right holds those before it. */
export const accessSchema = z.enum(['read', 'edit', 'own']);
export type Access = z.infer<typeof accessSchema>;

/** Of the Portal. */
export const groupIdSchema = itemIdSchema;
export const shareSchema = z.strictObject({ group: groupIdSchema, canEdit: z.boolean() });
export type Share = z.infer<typeof shareSchema>;
/** All the shares of an infographic: sent whole, and answered whole. */
export const sharesSchema = z.strictObject({
  shares: z
    .array(shareSchema)
    .max(20, { abort: true })
    .superRefine((shares, context) => {
      const second = shares.findIndex(({ group }, i) => shares.findIndex((one) => one.group === group) < i);
      if (second >= 0)
        context.addIssue({ code: 'custom', message: 'a group named twice', path: [second, 'group'] });
    }),
});
export type Shares = z.infer<typeof sharesSchema>;

export const copyResponseSchema = z.strictObject({ id: uuidSchema });
export type CopyResponse = z.infer<typeof copyResponseSchema>;
