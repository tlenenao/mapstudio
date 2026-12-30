import type { DataResult, RichText } from '@mapstudio/core';
import { texts } from '../texts.ts';

/** The day of the oldest moment. */
function dayOf(moments: readonly string[], timeZone: string): string {
  const oldest = Math.min(...moments.map((moment) => Date.parse(moment)));
  const day = new Intl.DateTimeFormat('fr', { dateStyle: 'long', timeZone }).format(oldest);
  return day.replace(/^1 /, '1er ');
}

/** Of a table typed on the page: the day itself, in no zone. */
export const typedDay = ({ source }: Pick<DataResult, 'source'>): string => dayOf([source.queriedAt], 'UTC');

/**
 * The text of an automatic block of sources: a line for each label, with the date of its data, never fresher than it is.
 * `mentions`: what holds for all of them.
 */
export function sourcesText(
  results: readonly (Pick<DataResult, 'source' | 'provisional' | 'typed'> &
    Partial<Pick<DataResult, 'filter' | 'name' | 'indicator'>>)[],
  timeZone: string,
  mentions: readonly string[] = [],
): RichText {
  const line = (texts: readonly string[]): RichText[number] => ({
    ...{ kind: 'body', align: 'left', runs: texts.map((text) => ({ text })) },
  });
  // The same table read by several blocks is one line.
  const typed = new Set(
    results.flatMap((one) => (one.typed ? texts.sources.typed(one.source.label, typedDay(one)) : [])),
  );
  const read = results.filter((one) => !one.typed);
  const asked = [...Map.groupBy(read, ({ source }) => source.label)].map(([label, them]) => {
    const cited = them.map(({ source }) => source);
    const updates = cited.flatMap(({ updatedAt }) => updatedAt ?? []);
    const { updated, queried } = texts.sources;
    return updates.length === cited.length
      ? updated(label, dayOf(updates, timeZone))
      : queried(
          label,
          dayOf(
            cited.map(({ queriedAt }) => queriedAt),
            timeZone,
          ),
        );
  });
  const entries = [...asked, ...typed];
  if (entries.length === 0) return [];
  const last = [
    ...new Set(
      results.flatMap(({ filter, name = '', indicator }) => [
        ...(filter ? [texts.sources.filtered(name)] : []),
        ...(indicator?.startsWith('own.') ? [texts.sources.own(name)] : []),
      ]),
    ),
    ...(results.some(({ provisional }) => provisional) ? [texts.blocks.mentions.provisional] : []),
    ...mentions,
  ];
  return [
    // More lines than a text can hold: one after the other.
    ...(entries.length > MAX_LINES
      ? [line(entries.map((entry) => `${entry} `))]
      : entries.map((entry) => line([entry]))),
    ...(last.length > 0 ? [line([last.map((one) => one.replace(/\.?$/, '.')).join(' ')])] : []),
  ];
}
const MAX_LINES = 50;
