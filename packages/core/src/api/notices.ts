import { z } from '../schema/zod.ts';
import { revisionSchema, uuidSchema } from './envelope.ts';
import { exportOutputSchema } from './export.ts';
import { quotaKindSchema } from './quotas.ts';

// The audit tells who, what and when: identifiers, numbers and codes. Never a title, a value, an address or a token.
// So each act has a closed detail, without any free text.

const groupSchema = z.string().regex(/^[0-9a-f]{32}$/);
const accountSchema = z.string().min(1).max(256);
const countSchema = z.int().min(0);
const momentSchema = z.iso.datetime();

/** What leaves a trace: an export, or an atlas of one file for each entity. */
export const tracedOutputSchema = z.enum([...exportOutputSchema.options, 'zip']);
export type TracedOutput = z.infer<typeof tracedOutputSchema>;

export const auditDetailSchemas = {
  export: z.strictObject({ output: tracedOutputSchema, revision: revisionSchema }),
  share: z.strictObject({ group: groupSchema, canEdit: z.boolean() }),
  unshare: z.strictObject({ group: groupSchema }),
  edition: z.strictObject({ revision: revisionSchema }),
  series: z.strictObject({ pages: countSchema }),
  'model-share': z.strictObject({ group: groupSchema }),
  // Of the organisation: given to everyone at this version, taken back from them, put in the bin.
  'model-promote': z.strictObject({ version: revisionSchema }),
  'model-withdraw': z.strictObject({ version: revisionSchema }),
  'model-delete': z.strictObject({ version: revisionSchema }),
  transfer: z.strictObject({ from: accountSchema, to: accountSchema }),
  // `editions`: how many frozen editions went with the infographic.
  'delete-forever': z.strictObject({ editions: countSchema }),
  // `username`: empty for everyone, as in the request.
  quota: z.strictObject({ kind: quotaKindSchema, username: z.string().max(128), value: countSchema }),
  'quota-remove': z.strictObject({ kind: quotaKindSchema, username: z.string().max(128) }),
};
export type AuditAction = keyof typeof auditDetailSchemas;
export type AuditDetail = { [Action in AuditAction]: z.infer<(typeof auditDetailSchemas)[Action]> };
export const auditActionSchema = z.enum(Object.keys(auditDetailSchemas) as [AuditAction, ...AuditAction[]]);

// Read as it was written, perhaps by another version of the service.
const storedDetailSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));

export const auditPageSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      // A number larger than those of JavaScript. That of the last line opens the next page.
      id: z.string(),
      at: momentSchema,
      actor: z.string(),
      action: z.string(),
      target: uuidSchema.nullable(),
      detail: storedDetailSchema,
    }),
  ),
});
export type AuditPage = z.infer<typeof auditPageSchema>;

export const noticeDetailSchemas = {
  'job-done': z.strictObject({}),
  // A code, which the screen puts into words.
  'job-failed': z.strictObject({
    failure: z
      .string()
      .regex(/^[a-z]+(-[a-z]+)*$/)
      .max(40),
  }),
  'transferred-to-you': z.strictObject({ definitions: countSchema }),
  // `to`: who has them now.
  'transferred-from-you': z.strictObject({ to: accountSchema }),
};
export type NoticeKind = keyof typeof noticeDetailSchemas;
export type NoticeDetail = { [Kind in NoticeKind]: z.infer<(typeof noticeDetailSchemas)[Kind]> };
export const noticeKindSchema = z.enum(Object.keys(noticeDetailSchemas) as [NoticeKind, ...NoticeKind[]]);

export const noticeListSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      id: uuidSchema,
      kind: z.string(),
      target: uuidSchema.nullable(),
      detail: storedDetailSchema,
      createdAt: momentSchema,
      read: z.boolean(),
      // Of a job that is still there: its title, and its file or its board as long as the person has them. Read at each
      // request, and never written in the notice.
      result: z
        .strictObject({ title: z.string(), file: uuidSchema.nullable(), series: uuidSchema.nullable() })
        .nullable(),
    }),
  ),
});
export type NoticeList = z.infer<typeof noticeListSchema>;

export const readNoticesSchema = z.strictObject({ ids: z.array(uuidSchema).min(1).max(100) });
