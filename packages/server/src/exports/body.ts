import { IncomingMessage } from 'node:http';
import { type ExportOutput, type PrintTemplate, printTemplatesSchema } from '@mapstudio/core';
import { ApiFailure, parse } from '../failure.ts';

// Two bodies of 40 MB must fit in the 300 MB of the service (scripts/pdf-checks/run.mjs measures it). Fastify holds a
// body twice while it joins its pieces, and one accent makes a text of 80 MB of it.

/** Gives its memory back now: until it is cleaned, a body that nobody reads any more takes the room of another. */
export function release(body: Buffer | undefined): void {
  // Never a piece of a memory that others use. Once: a second time is an error.
  if (body?.length && body.length === body.buffer.byteLength) (body.buffer as ArrayBuffer).transfer(0);
}

const PIECE = 64 * 1024;
/** The body, or a part of it, for the renderer. The whole is released once it is sent. Copies: Node may still be sending one after `release`. */
export function piecesOf(body: Buffer, part = body): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(stream) {
      if (part.length === 0) return stream.error(new Error('released'));
      stream.enqueue(Buffer.from(part.subarray(at, at + PIECE)));
      at += PIECE;
      if (at < part.length) return;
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
const [QUOTE, ESCAPE, COMMA, LIST, OBJECT, LIST_END, OBJECT_END, COLON] = Buffer.from(
  '"\\,[{]}:',
) as unknown as number[];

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

const isSpace = (byte: number | undefined) => byte === 32 || (byte !== undefined && byte >= 9 && byte <= 13);
/**
 * The bytes of a member of the root object, without a copy, in a body that `outline` has read: it is JSON.
 * Of two with one name, the last one, as `JSON.parse` does.
 */
export function memberOf(body: Buffer, name: string): Buffer {
  let found: Buffer | null = null;
  let [depth, start, key] = [0, -1, ''];
  const end = (at: number) => {
    if (key === name) {
      while (isSpace(body[start])) start++;
      while (isSpace(body[at - 1])) at--;
      found = body.subarray(start, at);
    }
    start = -1;
  };
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    if (byte === QUOTE) {
      const from = i++;
      while (body[i] !== QUOTE) i += body[i] === ESCAPE ? 2 : 1;
      if (depth === 1 && start < 0) key = JSON.parse(body.toString('utf8', from, i + 1));
    } else if (byte === LIST || byte === OBJECT) depth++;
    else if (byte === LIST_END || byte === OBJECT_END) {
      if (--depth === 0 && start >= 0) end(i);
    } else if (depth === 1 && byte === COMMA) end(i);
    else if (depth === 1 && byte === COLON) start = i + 1;
  }
  if (!found) throw new ApiFailure('invalid');
  return found;
}

// Of all the pages. A heavy map has a template of 50,000 letters, and four of the heaviest (`MAX_TEMPLATE`) fit.
const MAX_PRINTS = 8.5 * 1024 * 1024;
/** What a request says (`outline`), and apart what its maps were printed from: the renderer has nothing to do with it. */
export function withPrints(body: Buffer): { asked: unknown; prints: PrintTemplate[] | null } {
  const asked = outline(body);
  if (typeof asked !== 'object' || asked === null || !('prints' in asked)) return { asked, prints: null };
  const { prints: _, ...others } = asked;
  // Read again as they are: `outline` shortens the long texts.
  const written = memberOf(body, 'prints');
  if (written.length > MAX_PRINTS) throw new ApiFailure('too-large');
  return { asked: others, prints: parse(printTemplatesSchema, JSON.parse(written.toString())) };
}

/** For the renderer. The document as it was received: the very bytes that are kept. */
export async function* askFor(
  output: ExportOutput,
  document: AsyncIterable<Uint8Array>,
  block?: string,
): AsyncGenerator<Uint8Array> {
  yield Buffer.from(`{"output":"${output}",${block === undefined ? '' : `"block":"${block}",`}"document":`);
  yield* document;
  yield Buffer.from('}');
}
