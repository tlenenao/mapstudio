import { type Refresh, refreshSchema } from '@mapstudio/core';
import { ApiFailure, type SignedRequest } from './api.ts';

/** What the person has to refresh. Apart from the editions: the library asks for nothing more. */
export async function readRefreshes(request: SignedRequest, signal: AbortSignal): Promise<Refresh[]> {
  const response = await request('GET', '/api/refreshes', { signal });
  try {
    return refreshSchema.array().parse((await response.json()).items);
  } catch {
    // Not from the service: a proxy, an access point.
    throw new ApiFailure('unavailable');
  }
}
