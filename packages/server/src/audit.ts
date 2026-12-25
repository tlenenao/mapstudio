import {
  type AuditAction,
  type AuditDetail,
  type AuditPage,
  auditActionSchema,
  auditDetailSchemas,
} from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import type { Generated, Kysely } from 'kysely';
import { z } from 'zod';
import type { Database, Json } from './database.ts';
import { ApiFailure, parse } from './failure.ts';

const PAGE = 100;

export type AuditTable = {
  id: Generated<string>;
  at: Date;
  actor: string;
  action: string;
  target: string | null;
  detail: Json<Record<string, string | number | boolean>>;
};

export type AuditEntry = {
  [Action in AuditAction]: {
    at: Date;
    actor: string;
    action: Action;
    /** An identifier. */
    target: string | null;
    detail?: AuditDetail[Action];
  };
}[AuditAction];

/** In the transaction of the act, so that neither stays without the other. Rejects a detail that its schema refuses. */
export async function audit(db: Kysely<Database>, { detail = {}, ...entry }: AuditEntry): Promise<void> {
  const kept = auditDetailSchemas[entry.action].parse(detail);
  await db
    .insertInto('audit')
    .values({ ...entry, detail: JSON.stringify(kept) })
    .execute();
}

const querySchema = z.strictObject({
  // The identifier of the last line of the page before.
  before: z
    .string()
    .regex(/^[1-9]\d{0,17}$/)
    .optional(),
  action: auditActionSchema.optional(),
});

/** Only to read: no route writes a line, nor removes one. */
export function auditRoutes(app: FastifyInstance, database: Kysely<Database>): void {
  app.get('/audit', async ({ user, query }): Promise<AuditPage> => {
    if (!user.rights.includes('settings')) throw new ApiFailure('forbidden');
    const { before, action } = parse(querySchema, query);
    let lines = database.selectFrom('audit').selectAll().orderBy('id', 'desc').limit(PAGE);
    if (before) lines = lines.where('id', '<', before);
    if (action) lines = lines.where('action', '=', action);
    const rows = await lines.execute();
    return { items: rows.map(({ at, ...row }) => ({ ...row, at: at.toISOString() })) };
  });
}
