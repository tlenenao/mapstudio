import { Worker } from 'node:worker_threads';

// Without effect if Node is started with an option that sets the size of its heap.
const MAX_HEAP_MB = 256;

/**
 * Runs `module` in a thread of its own, with a limit on its memory, and gives its first message. `signal` is the only
 * limit on its time: rejects with its reason, once the thread has ended.
 */
export async function runThread<Result>(
  module: string,
  workerData: object,
  signal: AbortSignal,
  // `refuse`: what to say of an error of this code, if there is something better. `transfer`: what goes to the thread
  // without a copy, and is empty here afterwards.
  {
    label,
    refuse,
    transfer = [],
  }: {
    label: string;
    refuse: (code: string | undefined) => Error | undefined;
    transfer?: ArrayBuffer[];
  },
): Promise<Result> {
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<Result>();
  const worker = new Worker(new URL(module), {
    workerData,
    transferList: transfer,
    resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
  });
  const stopped = () => reject(signal.reason);
  signal.addEventListener('abort', stopped);
  worker.once('message', resolve);
  worker.once('error', (error: NodeJS.ErrnoException) => reject(refuse(error.code) ?? error));
  // Without effect after a result or an error.
  worker.once('exit', () => reject(new Error(`The thread of ${label} stopped`)));
  try {
    return await promise;
  } finally {
    signal.removeEventListener('abort', stopped);
    await worker.terminate();
  }
}
