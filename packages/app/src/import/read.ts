import { ImportError, type ReadResult } from './cells.ts';
import type { Question } from './read.worker.ts';
import { type Ask, readWorkbook } from './xlsx.ts';

export {
  type Cell,
  headerOf,
  ImportError,
  numberOf,
  type ReadDetail,
  type ReadFailure,
  type ReadResult,
  type Sheet,
  typeColumns,
} from './cells.ts';
export { parseCsv, readPasted } from './csv.ts';

const MAX_FILE = 5_000_000;

/** Rejects with an `ImportError`, or with the reason of the signal. Nothing of the file leaves the browser. */
export async function readFile(file: File, signal: AbortSignal): Promise<ReadResult> {
  signal.throwIfAborted();
  if (file.size > MAX_FILE) throw new ImportError('too-large', 'file');
  const worker = new Worker(new URL('./read.worker.ts', import.meta.url), { type: 'module' });
  const done = new AbortController();
  // One question at a time.
  const ask: Ask = <T>(question: Question) =>
    new Promise<T>((resolve, reject) => {
      worker.onmessage = ({ data }) =>
        'value' in data ? resolve(data.value) : reject(new ImportError(data.code, data.detail));
      // The Worker answers its own errors: this one is that it did not load.
      worker.onerror = () => reject(new ImportError('unavailable'));
      worker.postMessage(question);
    });
  const pause = async () => {
    await scheduler.yield();
    signal.throwIfAborted();
  };
  const cancelled = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { signal: done.signal });
  });
  try {
    const reading = async () => (await ask<ReadResult | null>({ file })) ?? (await readWorkbook(ask, pause));
    return await Promise.race([reading(), cancelled]);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error instanceof ImportError ? error : new ImportError('damaged');
  } finally {
    done.abort();
    worker.terminate();
  }
}
