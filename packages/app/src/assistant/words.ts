import { type Entity, type Fact, fillHoles, plainText } from '@mapstudio/core';
import { panel as say } from '../texts/assistant.ts';

const sentencesOf = (text: string) => text.split(/\n|(?<=[.!?…]) /u);
/**
 * What the model says, as plain text. A figure is only written in a sentence of ours: elsewhere, its words could make
 * it false. `isProven`: every sentence is one of ours. Otherwise the screen says that nobody checked it.
 */
export function spoken(text: string, facts: ReadonlyMap<string, Fact>): { text: string; isProven: boolean } {
  let isProven = true;
  const lines = text.split('\n').map((line) =>
    line
      .split(/(?<=[.!?…]) /u)
      .map((sentence) => {
        const filled = fillHoles(sentence, facts);
        if ('written' in filled && filled.proven) return plainText(filled.written.text);
        isProven = false;
        // The last one may still be on its way.
        return sentence.replace(/\{[^{}]*\}?/g, '…');
      })
      .join(' '),
  );
  return { text: lines.join('\n'), isProven };
}

const provenIn = (text: string, facts: ReadonlyMap<string, Fact>) =>
  sentencesOf(text).filter((sentence) => spoken(sentence, facts).isProven);
/** The facts whose figures `spoken` shows. */
export const citedIn = (text: string, facts: ReadonlyMap<string, Fact>): readonly Fact[] => {
  const keys = provenIn(text, facts).flatMap((sentence) =>
    [...sentence.matchAll(/\{([^{}.]*)\./g)].map(([, key = '']) => key),
  );
  return [...new Set(keys)].flatMap((key) => facts.get(key) ?? []);
};

/**
 * The words of an answer. Without a fact of the page they would only be the opinion of a model: ours take their place.
 * `lack`: the model answered before the data of the page were there, or without some that failed.
 */
export function answered(
  text: string,
  facts: ReadonlyMap<string, Fact>,
  lack: 'early' | 'failed' | null = null,
): ReturnType<typeof spoken> {
  if (provenIn(text, facts).length > 0) return spoken(text, facts);
  return { text: lack ? say[lack] : say.noFact, isProven: true };
}

const MAX_ENTITIES = 20;
const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
/** Those whose whole name is in the request, the longest names first. */
export function entitiesNamed<T extends Entity & { name: string }>(request: string, entities: readonly T[]) {
  const asked = new Set(wordsOf(request));
  return entities
    .map((entity) => ({ entity, words: wordsOf(entity.name) }))
    .filter(({ words }) => words.length > 0 && words.every((word) => asked.has(word)))
    .sort((a, b) => b.words.length - a.words.length)
    .slice(0, MAX_ENTITIES)
    .map(({ entity }) => entity);
}
