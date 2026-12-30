import { type JobCreated, type Series, seriesSchema } from '@mapstudio/core';
import { ApiFailure, type SignedRequest } from './api.ts';
import { createdIn } from './jobs.ts';

const PICTURE_MS = 30_000;

export type SeriesClient = {
  read(id: string): Promise<Series>;
  /** The picture of a page that was made. */
  thumbnail(id: string, n: number, signal: AbortSignal): Promise<Blob>;
  /** A job that makes this page again, or all those that are missing. Rejects with `in-use` when they are there. */
  retry(id: string, n: number | 'all'): Promise<JobCreated>;
};

/** `request`: that of `createRequest`. Rejects with an `ApiFailure` only. */
export function createSeriesClient(request: SignedRequest): SeriesClient {
  const at = (id: string) => `/api/series/${encodeURIComponent(id)}`;
  return {
    async read(id) {
      const response = await request('GET', at(id));
      try {
        return seriesSchema.parse(await response.json());
      } catch {
        throw new ApiFailure('unavailable');
      }
    },
    async thumbnail(id, n, signal) {
      const response = await request('GET', `${at(id)}/items/${n}/thumbnail`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(PICTURE_MS)]),
      });
      return response.blob().catch(() => {
        throw new ApiFailure('offline');
      });
    },
    retry: async (id, n) =>
      createdIn(await request('POST', `${at(id)}${n === 'all' ? '' : `/items/${n}`}/retry`)),
  };
}
