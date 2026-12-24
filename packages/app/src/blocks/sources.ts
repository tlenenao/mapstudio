import type { DataResult, RichText } from '@mapstudio/core';
import { texts } from '../texts.ts';

type Source = DataResult['source'];

/** The day of the oldest moment. */
function dayOf(moments: readonly string[], timeZone: string): string {
  const oldest = Math.min(...moments.map((moment) => Date.parse(moment)));
  const day = new Intl.DateTimeFormat('fr', { dateStyle: 'long', timeZone }).format(oldest);
  return day.replace(/^1 /, '1er ');
}

/** The text of an automatic block of sources: each label once, with the date of its data, never fresher than it is. */
export function sourcesText(sources: readonly Source[], timeZone: string): RichText {
  const entries = [...Map.groupBy(sources, ({ label }) => label)].map(([label, cited]) => {
    const updates = cited.flatMap(({ updatedAt }) => updatedAt ?? []);
    return updates.length === cited.length
      ? texts.sources.updated(label, dayOf(updates, timeZone))
      : texts.sources.queried(
          label,
          dayOf(
            cited.map(({ queriedAt }) => queriedAt),
            timeZone,
          ),
        );
  });
  if (entries.length === 0) return [];
  // One run for each entry: a run holds 5,000 characters at most.
  const runs = entries.map((entry, i) => ({
    text: `${i === 0 ? texts.sources.start(entries.length) : ' ; '}${entry}${i === entries.length - 1 ? '.' : ''}`,
  }));
  return [{ kind: 'body', align: 'left', runs }];
}
