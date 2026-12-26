import { type BinPage, binPageSchema } from '@mapstudio/core';
import { ApiFailure, codeOf, type SignedRequest } from './api.ts';

export type Binned = BinPage['items'][number];
export type BinClient = {
  /** `before`: the date of the last one shown. */
  list(before?: string): Promise<Binned[]>;
  restore(id: string): Promise<void>;
  /** One that is gone already counts as deleted. `withEditions`: the person was told that it has some. */
  deleteForever(id: string, withEditions: boolean): Promise<void>;
};

/** What the person deleted. `request`: that of `createRequest`. Rejects with an `ApiFailure` only. */
export const createBinClient = (request: SignedRequest): BinClient => ({
  list: async (before) => {
    const response = await request('GET', `/api/bin${before ? `?${new URLSearchParams({ before })}` : ''}`);
    try {
      return binPageSchema.parse(await response.json()).items;
    } catch {
      // Not from the service: a proxy, an access point.
      throw new ApiFailure('unavailable');
    }
  },
  restore: async (id) => {
    await request('POST', `/api/bin/${id}/restore`);
  },
  deleteForever: async (id, withEditions) => {
    await request('DELETE', `/api/bin/${id}${withEditions ? '?editions=delete' : ''}`).catch((error) => {
      if (codeOf(error) !== 'not-found') throw error;
    });
  },
});
