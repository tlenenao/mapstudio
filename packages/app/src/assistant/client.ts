import { turnEventSchema } from '@mapstudio/core';
import { ApiFailure, codeOf, type SignedRequest } from '../persistence/api.ts';
import type { Ask } from './turns.ts';

// The longest answer is some 100 KB in JSON; the rest is for its words, sent in small pieces.
const MAX_BYTES = 1_000_000;

/** The whole lines, whatever the pieces of the network. The last one may lack its line feed. */
async function* linesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let rest = '';
  for await (const piece of body) {
    size += piece.length;
    if (size > MAX_BYTES) throw new ApiFailure('unavailable');
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
  yield rest + decoder.decode();
}

/** The service takes one call at a time, and may not know yet that the one before was stopped. */
export const BUSY_MS = 1500;
/** Asks the service. Rejects when the answer is not whole, or not from the service. */
export const createAsk =
  (request: SignedRequest): Ask =>
  async (turn, onSay, signal) => {
    const send = () => request('POST', '/api/assistant/turns', { body: turn, signal });
    const { body } = await send().catch(async (error) => {
      if (codeOf(error) !== 'busy') throw error;
      await new Promise((resolve) => setTimeout(resolve, BUSY_MS));
      signal.throwIfAborted();
      return send();
    });
    if (!body) throw new ApiFailure('unavailable');
    // Leaving the loop, in any way, closes the connection.
    for await (const line of linesOf(body)) {
      signal.throwIfAborted();
      if (!line.trim()) continue;
      const event = turnEventSchema.parse(JSON.parse(line));
      if ('text' in event) return event.text;
      if ('error' in event) throw new ApiFailure(event.error);
      onSay(event.say);
    }
    throw new ApiFailure('unavailable');
  };
