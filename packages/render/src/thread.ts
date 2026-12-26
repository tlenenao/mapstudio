import { type ChildProcess, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { isUint8Array } from 'node:util/types';
import { DefaultSerializer, Deserializer } from 'node:v8';

const MAX_HEAP_MB = 256;

// A message: the size of its head, its head, then its files as they are, so that no copy of them is made to send them.
type View = Uint8Array<ArrayBuffer>;
class Writer extends DefaultSerializer {
  readonly files: View[] = [];
  _writeHostObject(file: View): void {
    if (!isUint8Array(file)) throw new TypeError('Only plain values and files can be sent');
    this.writeUint32(file.length);
    this.files.push(file);
  }
}
class Reader extends Deserializer {
  readonly files: View[] = [];
  _readHostObject(): View {
    const file = new Uint8Array(this.readUint32());
    this.files.push(file);
    return file;
  }
}
/** Resolves once everything has left. Rejects if nobody reads. */
async function send(to: Writable, message: unknown): Promise<void> {
  const writer = new Writer();
  writer.writeHeader();
  writer.writeValue(message);
  const head = writer.releaseBuffer();
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  for (const part of [size, head, ...writer.files])
    await new Promise<void>((resolve, reject) =>
      to.write(part, (error) => (error ? reject(error) : resolve())),
    );
}
async function receive<Message>(from: Readable): Promise<Message> {
  const chunks = from[Symbol.asyncIterator]();
  let rest: Uint8Array = new Uint8Array();
  const fill = async <Bytes extends Uint8Array>(bytes: Bytes): Promise<Bytes> => {
    for (let at = 0; at < bytes.length; ) {
      if (rest.length === 0) {
        const { done, value } = await chunks.next();
        if (done) throw new Error('A message cut short');
        rest = value;
      }
      const some = rest.subarray(0, bytes.length - at);
      bytes.set(some, at);
      at += some.length;
      rest = rest.subarray(some.length);
    }
    return bytes;
  };
  const size = await fill(Buffer.alloc(4));
  const reader = new Reader(await fill(Buffer.alloc(size.readUInt32LE())));
  reader.readHeader();
  const message = reader.readValue();
  for (const file of reader.files) await fill(file);
  return message;
}

type Failure = { message: string; code?: string; statusCode?: number; block?: string };
type Answer<Result> = { result: Result } | { failure: Failure };

/**
 * Gives `input` to the function `apart` of `module`, in a process of its own, and gives its result. A thread is not
 * enough: Node can end the whole process when the heap of a thread is full. The process has a limit on its memory, no
 * variable of ours, and nothing that it says is read: it could hold a piece of a file. `signal` is the only limit on
 * its time: rejects with its reason, once the process has ended.
 */
export async function runThread<Result>(
  module: string,
  input: unknown,
  signal: AbortSignal,
  // `refuse`: what to say of an error of this code, if there is something better. A process that was killed, by its own
  // memory or by the system, has the code that Node gives to a thread. `transfer`: empty here once sent.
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
  const child = spawn(
    process.execPath,
    [`--max-old-space-size=${MAX_HEAP_MB}`, fileURLToPath(import.meta.url), module],
    { env: {}, stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const ended = endOf(child);
  const stop = () => child.kill('SIGKILL');
  signal.addEventListener('abort', stop);
  try {
    // It may end before it has read everything: its end says why.
    send(child.stdin, input).then(
      () => {
        for (const buffer of transfer) buffer.transfer(0);
      },
      // Half a message would be waited for without end.
      // It has none when the system could not start it.
      () => child.stdin?.destroy(),
    );
    const answer = await receive<Answer<Result>>(child.stdout).catch(() => null);
    // What it could still say would fill the pipe, which then never closes.
    child.stdout?.destroy();
    if (answer) stop();
    const killed = await ended;
    signal.throwIfAborted();
    if (answer && 'result' in answer) return answer.result;
    if (!answer)
      throw (
        refuse(killed ? 'ERR_WORKER_OUT_OF_MEMORY' : undefined) ??
        new Error(`The process of ${label} stopped`)
      );
    const { message, ...more } = answer.failure;
    throw refuse(more.code) ?? Object.assign(new Error(message), more);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
/** Whether a signal ended it. */
function endOf(child: ChildProcess): Promise<boolean> {
  const { promise, resolve, reject } = Promise.withResolvers<boolean>();
  child.once('error', reject);
  child.once('close', (_code, killed) => resolve(killed !== null));
  child.stdin?.on('error', () => {});
  // Said by the one who waits for it, later.
  promise.catch(() => {});
  return promise;
}

async function main(module: string): Promise<void> {
  // The first that the system ends when the memory of the container is full.
  try {
    writeFileSync('/proc/self/oom_score_adj', '1000');
  } catch {
    // Not on Linux.
  }
  const { apart } = await import(module);
  const answer: Answer<unknown> = await receive(process.stdin)
    .then(apart)
    .then(
      (result) => ({ result }),
      ({ message, code, statusCode, block }) => ({ failure: { message, code, statusCode, block } }),
    );
  await send(process.stdout, answer);
}
// Not awaited here: `module` imports this file, and would wait for its end.
if (import.meta.main) void main(process.argv[2] as string);
