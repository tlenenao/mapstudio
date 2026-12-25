import { IncomingMessage } from 'node:http';
import { ApiFailure } from '../failure.ts';

// Two bodies of 40 MB must fit in the 300 MB of the service (scripts/pdf-checks/run.mjs measures it). Fastify holds a
// body twice while it joins its pieces, and one accent makes a text of 80 MB of it.

/** Gives its memory back now: until it is cleaned, a body that nobody reads any more takes the room of another. */
export function release(body: Buffer | undefined): void {
  // Never a piece of a memory that others use. Once: a second time is an error.
  if (body?.length && body.length === body.buffer.byteLength) (body.buffer as ArrayBuffer).transfer(0);
}

const PIECE = 64 * 1024;
/** The body for the renderer, released once it is sent. Copies: Node may still be sending one after `release`. */
export function piecesOf(body: Buffer): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(stream) {
      if (body.length === 0) return stream.error(new Error('released'));
      stream.enqueue(Buffer.from(body.subarray(at, at + PIECE)));
      at += PIECE;
      if (at < body.length) return;
      release(body);
      stream.close();
    },
  });
}

/** The body, held only once. Its size must be told, as browsers and proxies that wait for the whole body do. */
export async function readOnce(
  stream: AsyncIterable<Buffer>,
  length: string | undefined,
  limit: number,
): Promise<Buffer> {
  const size = Number(length ?? Number.NaN);
  if (!Number.isInteger(size) || size < 0) throw new ApiFailure('invalid');
  if (size > limit) throw new ApiFailure('too-large');
  const body = Buffer.allocUnsafeSlow(size);
  let read = 0;
  try {
    for await (const part of stream) {
      if (read + part.length > size) throw new ApiFailure('invalid');
      body.set(part, read);
      read += part.length;
      // Node gives each piece of a request a memory of its own. Another stream may still need its pieces.
      if (stream instanceof IncomingMessage) release(part);
    }
    // Never the rest of the memory that was there.
    if (read !== size) throw new ApiFailure('invalid');
    return body;
  } catch (error) {
    release(body);
    throw error;
  }
}

// The longest text of a document, but for its files: the path of a drawing.
const LONGEST_TEXT = 200_000;
// Without the longer ones. The documents of scripts/pdf-checks take less than 0.02 MB.
const MAX_REST = 8 * 1024 * 1024;
// A document of 50,000 values (`bounded`) has at most one comma and one bracket for each, and the request a few more.
const MAX_MARKS = 100_100;
const [QUOTE, ESCAPE, COMMA, LIST, OBJECT] = Buffer.from('"\\,[{') as unknown as number[];

/** What a request says, its files replaced by a few letters. The renderer reads and checks them. */
export function outline(body: Buffer): unknown {
  const pieces: Buffer[] = [];
  let [kept, marks, start] = [0, 0, -1];
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    if (start >= 0) {
      if (byte === ESCAPE) i++;
      else if (byte === QUOTE) {
        if (i - start - 1 > LONGEST_TEXT) {
          pieces.push(body.subarray(kept, start + 1), Buffer.from('AAAA'));
          kept = i;
        }
        start = -1;
      }
    } else if (byte === QUOTE) start = i;
    else if (byte === COMMA || byte === LIST || byte === OBJECT) marks++;
  }
  pieces.push(body.subarray(kept));
  const rest = pieces.reduce((sum, { length }) => sum + length, 0);
  if (rest > MAX_REST || marks > MAX_MARKS) throw new ApiFailure('invalid');
  try {
    return JSON.parse(Buffer.concat(pieces).toString());
  } catch {
    // Its message repeats the text.
    throw new ApiFailure('invalid');
  }
}
