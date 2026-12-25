import type { ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';

/** The next process that this one starts, as soon as it runs. */
export function nextChild(): Promise<ChildProcess> {
  const { promise, resolve } = Promise.withResolvers<ChildProcess>();
  const seen = (message: unknown) => {
    unsubscribe('child_process', seen);
    const { process: child } = message as { process: ChildProcess };
    child.once('spawn', () => resolve(child));
  };
  subscribe('child_process', seen);
  return promise;
}
