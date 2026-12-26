import { alertOf, writtenIn } from '../atlas/fixed.ts';
import type { Block, Definition } from '../schema/index.ts';

/** `alert`: it holds a figure, or the name of the place that the page is about. */
export type KeptText = { text: string; alert: ReturnType<ReturnType<typeof alertOf>> };

// The key links a setting to its layer in the web map: it cannot be replaced, and it often says a name.
const layersOf = (block: Block) =>
  block.type === 'map'
    ? block.layers.flatMap(({ key, style }) => [key, style?.spec?.title, style?.spec?.unit])
    : [];

/**
 * Every text of a person that a model still says, once each: to be read by them before anyone else does. `name`: that of
 * the entity of the page, null without one.
 */
export function keptTexts({ title, mentions, tables, pages }: Definition, name: string | null): KeptText[] {
  const alert = alertOf(name === null ? [] : [name]);
  const texts = [
    title.mode === 'locked' ? title.text : null,
    ...pages.flatMap(({ blocks }) => blocks.flatMap((block) => [...writtenIn(block), ...layersOf(block)])),
    mentions.note,
    ...tables.flatMap((table) => [table.name, ...table.columns.map((column) => column.name)]),
  ];
  const kept = new Set(texts.flatMap((text) => text?.trim() || []));
  return [...kept].map((text) => ({ text, alert: alert(text) }));
}
