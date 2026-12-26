import {
  type AuditAction,
  type AuditPage,
  auditPageSchema,
  type TransferCounts,
  transferCountsSchema,
} from '@mapstudio/core';
import { ApiFailure, type RequestOptions, type SignedRequest } from '../persistence/api.ts';

export type AuditLine = AuditPage['items'][number];
/** Rejects with an `ApiFailure` only. */
export type Accounts = {
  /** What that person has. */
  count(from: string): Promise<TransferCounts>;
  /** Everything, or nothing. `counts`: what was announced; `conflict` if it has changed. Resolves with what was given. */
  transfer(from: string, to: string, counts: TransferCounts): Promise<TransferCounts>;
  /** The last first. `before`: the identifier of the last line shown. */
  audit(action: AuditAction | null, before?: string): Promise<AuditLine[]>;
};

export function createAccounts(request: SignedRequest): Accounts {
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    options?: RequestOptions,
  ): Promise<T> {
    const response = await request(method, path, options);
    try {
      return schema.parse(await response.json());
    } catch {
      // Not from the service: a proxy, an access point.
      throw new ApiFailure('unavailable');
    }
  }
  return {
    count: (from) => ask(transferCountsSchema, 'GET', `/api/transfer?${new URLSearchParams({ from })}`),
    transfer: (from, to, counts) =>
      ask(transferCountsSchema, 'POST', '/api/transfer', { body: { from, to, counts } }),
    audit: async (action, before) => {
      const query = new URLSearchParams({ ...(action && { action }), ...(before && { before }) });
      return (await ask(auditPageSchema, 'GET', `/api/audit${query.size > 0 ? `?${query}` : ''}`)).items;
    },
  };
}
