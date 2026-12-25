import { z } from '../schema/zod.ts';
import { request } from './envelope.ts';

// `exports`: in one day. `storage-mb`: the images of one person.
export const quotaKindSchema = z.enum(['exports', 'storage-mb']);
export type QuotaKind = z.infer<typeof quotaKindSchema>;
/** Without any setting. */
export const QUOTAS: Record<QuotaKind, number> = { exports: 30, 'storage-mb': 200 };

// As it is, like the service itself: the case alone may tell two people apart. PostgreSQL refuses a null character.
const nameSchema = z
  .string()
  .max(128)
  .regex(/^\P{Cc}*$/u);
// 0 forbids.
const valueSchema = z.int().min(0).max(100_000);

/** `username`: empty for everyone. `value`: null goes back to the one of everyone, or without any setting. */
export const quotaRequestSchema = request(
  z.strictObject({ username: nameSchema, kind: quotaKindSchema, value: valueSchema.nullable() }),
);
export const quotasSchema = z.strictObject({
  defaults: z.record(quotaKindSchema, valueSchema),
  quotas: z.array(z.strictObject({ username: z.string(), kind: quotaKindSchema, value: valueSchema })),
});
export type Quotas = z.infer<typeof quotasSchema>;
