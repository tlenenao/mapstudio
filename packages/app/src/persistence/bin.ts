import { type BinPage, binPageSchema } from '@mapstudio/core';
import { ApiFailure, codeOf, type SignedRequest } from './api.ts';

export type Binned = BinPage['items'][number];
// That of the service.
export const PAGE = 50;
export type BinClient = {
  /** `before`: the date of the last one shown. */
  list(before?: string): Promise<Binned[]>;
  restore(id: string): Promise<void>;
  /** `editions`: how many the person was told of. With another number, it is refused as `in-use`. */
  deleteForever(id: string, editions: number): Promise<void>;
  /** What became of it, when an answer does not tell: still in the bin, back in the library, or neither. */
  find(id: string): Promise<Binned | 'library' | 'gone'>;
};

/** What the person deleted. `request`: that of `createRequest`. Rejects with an `ApiFailure` only. */
export function createBinClient(request: SignedRequest): BinClient {
  const list = async (before?: string) => {
    const response = await request('GET', `/api/bin${before ? `?${new URLSearchParams({ before })}` : ''}`);
    try {
      return binPageSchema.parse(await response.json()).items;
    } catch {
      // Not from the service: a proxy, an access point.
      throw new ApiFailure('unavailable');
    }
  };
  return {
    list,
    restore: async (id) => {
      await request('POST', `/api/bin/${id}/restore`);
    },
    deleteForever: async (id, editions) => {
      await request('DELETE', `/api/bin/${id}?${new URLSearchParams({ editions: String(editions) })}`);
    },
    async find(id) {
      for (let before: string | undefined; ; ) {
        const page = await list(before);
        const found = page.find((item) => item.id === id);
        if (found) return found;
        before = page.at(-1)?.deletedAt;
        if (page.length < PAGE) break;
      }
      try {
        await request('GET', `/api/definitions/${id}`);
        return 'library';
      } catch (error) {
        if (codeOf(error) === 'not-found') return 'gone';
        throw error;
      }
    },
  };
}
