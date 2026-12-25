import { figuresIn, type Reply } from '@mapstudio/core';
import type { Provider } from './gateway.ts';
import type { Recording } from './recordings.ts';

// Limits of a question in the schema of the answer.
const MAX_CHOICES = 5;
const MAX_CHOICE = 80;

const keyOf = (request: string, step: number, repaired: boolean) => {
  const words = request
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  return JSON.stringify([words, step, repaired]);
};

/** Always gives the same answers, without a model or a network. An unknown request gets a question. */
export function createSimulated(recordings: readonly Recording[]): Provider {
  const texts = new Map(
    recordings.map(({ request, step, repaired, text }) => [keyOf(request, step, repaired), text]),
  );
  const choices = recordings
    .filter(({ step, repaired }) => step === 1 && !repaired)
    .map(({ request }) => request)
    // A choice with a number that the person did not write would be refused.
    .filter((request) => request.length <= MAX_CHOICE && figuresIn(request).length === 0)
    .slice(0, MAX_CHOICES);
  const unknown: Reply = {
    say: 'Le modèle simulé ne connaît pas cette demande.',
    result:
      choices.length > 1
        ? { kind: 'ask', question: 'Laquelle de ces demandes voulez-vous essayer ?', choices }
        : { kind: 'answer' },
  };

  return {
    ...{ name: 'simulated', model: 'recordings' },
    async *ask({ turn: { request, step, repair } }, signal) {
      const text = texts.get(keyOf(request, step, repair !== null)) ?? JSON.stringify(unknown);
      // Two cuts early enough for the explanation to come in pieces.
      const cuts = [0, 20, 40, text.length];
      for (const [i, end] of cuts.slice(1).entries()) {
        signal.throwIfAborted();
        yield text.slice(cuts[i], end);
      }
      return null;
    },
  };
}
