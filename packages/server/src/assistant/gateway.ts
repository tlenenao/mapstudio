import type { AssistContext, Problem } from '@mapstudio/core';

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
