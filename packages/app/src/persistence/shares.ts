import type { Auth } from '@mapstudio/auth';
import { type Share, sharesSchema } from '@mapstudio/core';
import { ApiFailure, createRequest } from './api.ts';

export type SharesClient = {
  read(): Promise<Share[]>;
  /** All of them: what is not named is withdrawn. Resolves with what the service holds. */
  replace(shares: readonly Share[]): Promise<Share[]>;
};
/** Of one infographic, for its owner. Rejects with an `ApiFailure`. */
export function createSharesClient(auth: Auth, id: string): SharesClient {
  const request = createRequest({ auth, fetch, tab: crypto.randomUUID() });
  const ask = async (method: string, body?: unknown) => {
    const response = await request(method, `/api/definitions/${id}/shares`, body ? { body } : {});
    const parsed = sharesSchema.safeParse(await response.json().catch(() => null));
    // Not an answer of the service.
    if (!parsed.success) throw new ApiFailure('unavailable');
    return parsed.data.shares;
  };
  return { read: () => ask('GET'), replace: (shares) => ask('PUT', { shares }) };
}
