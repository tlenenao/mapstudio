import { DataError } from '../planner/plan.ts';
import { exchange, objectOf, readFile, readJson, withToken } from '../runtime/request.ts';
import { createTokenGate, createTrust, type TokenSource } from '../runtime/token.ts';

// Of one map: 1.5 GB is all that the renderer has for a page.
export const MAX_PRINT_BYTES = 8 * 1024 * 1024;
const LONGEST = 60_000;
const PAUSE = 1000;

/** The PDF of a map. `webMapOf` writes it again when its token is renewed. Null: heavier than `MAX_PRINT_BYTES`. */
export type Printer = (
  url: string,
  webMapOf: (token: string) => string,
  signal: AbortSignal,
) => Promise<Uint8Array | null>;

/** Prints without the map SDK, on a trusted server only. */
export function createPrinter({
  tokens,
  trustedUrls,
  longest = LONGEST,
  pauseMs = PAUSE,
}: {
  tokens: TokenSource;
  trustedUrls: readonly string[];
  longest?: number;
  pauseMs?: number;
}): Printer {
  const gate = createTokenGate(tokens, trustedUrls);
  const isTrusted = createTrust(trustedUrls);

  return async (url, webMapOf, signal) => {
    if (!isTrusted(url)) throw new DataError('unexpected');
    const limit = AbortSignal.timeout(longest);
    const either = AbortSignal.any([signal, limit]);
    const get = (address: string, all = either) =>
      withToken(gate, address, {}, all, (params) =>
        exchange('GET', address, params, all, (response) => readJson(response), longest),
      );
    const send = (address: string) =>
      withToken(gate, address, { Format: 'PDF', Layout_Template: 'MAP_ONLY' }, either, (params) => {
        const all = { ...params, Web_Map_as_JSON: webMapOf(String(params.token)) };
        return exchange('POST', address, all, either, (response) => readJson(response), longest);
      });
    async function viaJob(): Promise<unknown> {
      const { jobId } = await send(`${url}/submitJob`);
      if (typeof jobId !== 'string' || !/^[\w-]+$/.test(jobId)) throw new DataError('unexpected');
      const job = `${url}/jobs/${jobId}`;
      let isOver = false;
      try {
        for (;;) {
          const { jobStatus } = await get(job);
          if (jobStatus === 'esriJobSucceeded') break;
          if (!/^esriJob(New|Submitted|Waiting|Executing)$/.test(String(jobStatus))) {
            isOver = true;
            throw new DataError('query');
          }
          await new Promise((resolve) => setTimeout(resolve, pauseMs));
        }
        isOver = true;
      } finally {
        // Not with the signal of the print, which may be over.
        if (!isOver) get(`${job}/cancel`, AbortSignal.timeout(pauseMs * 10)).catch(() => {});
      }
      return (await get(`${job}/results/Output_File`)).value;
    }
    try {
      const { executionType } = await get(url);
      let value: unknown;
      if (executionType === 'esriExecutionTypeSynchronous') {
        const { results } = await send(`${url}/execute`);
        value = objectOf(Array.isArray(results) ? results[0] : null).value;
      } else value = await viaJob();
      const file = objectOf(value).url;
      if (typeof file !== 'string' || !isTrusted(file)) throw new DataError('unexpected');
      return await withToken(gate, file, {}, either, (params) =>
        exchange('GET', file, params, either, (response) => readFile(response, MAX_PRINT_BYTES), longest),
      );
    } catch (error) {
      if (signal.aborted) throw new DataError('aborted');
      throw limit.aborted ? new DataError('timeout') : error;
    }
  };
}
