import { type AssistContext, MAX_REPLY, type Problem, parseReply, replyJsonSchema } from '@mapstudio/core';
import { ApiFailure, reasonOf } from '../failure.ts';
import { messagesOf } from './prompt.ts';
import { createSayReader } from './stream.ts';

// No token, no header, no name of a person: there is no field for them.
export type Message = { role: 'system' | 'user' | 'assistant'; content: string };
export type Turn = {
  request: string;
  context: AssistContext;
  history: readonly { request: string; say: string }[];
  step: 1 | 2 | 3;
  repair: { answer: string; problems: readonly Problem[] } | null;
};
export type Usage = { input: number; output: number } | null;
export type ProviderCall = {
  turn: Turn;
  messages: readonly Message[];
  // Drawn from the context by `replyJsonSchema`.
  schema: object;
  temperature: number;
};
export type Provider = {
  name: 'simulated' | 'mistral-free' | 'ollama' | 'production';
  model: string;
  /** Pieces of the text of the model, as they come. */
  ask(call: ProviderCall, signal: AbortSignal): AsyncGenerator<string, Usage>;
};
export type Outcome = { text: string; usage: Usage; isValid: boolean };

const MAX_TIME = 20_000;
// Whoever writes sentences only has more freedom. The action comes with a later task.
const isWriting = (can: readonly string[]) => can.length === 1 && can[0] === 'write-text';

/**
 * One call of the provider. Yields the explanation as it comes, then returns the whole text as it was received: the
 * browser decides what to do with it, `isValid` is for the log.
 */
export async function* takeTurn(
  turn: Turn,
  provider: Provider,
  signal: AbortSignal,
): AsyncGenerator<string, Outcome> {
  signal.throwIfAborted();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new ApiFailure('unavailable', { reason: 'timeout' })), MAX_TIME);
  const either = AbortSignal.any([signal, stop.signal]);
  // A provider may not listen to its signal.
  const aborted = new Promise<never>((_, reject) => {
    either.addEventListener('abort', () => reject(either.reason), { once: true });
  });
  aborted.catch(() => {});

  const { context, request } = turn;
  const pieces = provider.ask(
    {
      ...{ turn, messages: messagesOf(turn), schema: replyJsonSchema(context) },
      temperature: isWriting(context.can) ? 0.4 : 0.1,
    },
    either,
  );
  const read = createSayReader(request, context.facts);
  let text = '';
  try {
    for (;;) {
      either.throwIfAborted();
      const next = await Promise.race([aborted, pieces.next()]);
      if (next.done) {
        return { text, usage: next.value, isValid: 'reply' in parseReply(text, context, request) };
      }
      text += next.value;
      if (text.length > MAX_REPLY) throw new ApiFailure('unavailable', { reason: 'too-long' });
      const said = read(next.value);
      if (said) yield said;
    }
  } catch (error) {
    if (signal.aborted || error instanceof ApiFailure) throw error;
    // Its message may hold an address or a key.
    throw new ApiFailure('unavailable', { reason: reasonOf(error) });
  } finally {
    clearTimeout(timer);
    stop.abort();
    // Not awaited: it may never answer.
    pieces.return(null).catch(() => {});
  }
}
