import { DataError } from '../planner/plan.ts';
import { type Json, objectOf } from '../runtime/request.ts';
import { isId, isThumbnail, type PortalClient } from './client.ts';

export type PortalItem = {
  id: string;
  /** Empty when the portal gives none: the screen says so in its own words. */
  title: string;
  owner: string;
  /** For `thumbnailOf`, not an address. */
  thumbnail: string | null;
  /** Of the service. Null for a web map. */
  url: string | null;
};
export type ItemSearch = { kind: 'web-map' | 'feature-layer' | 'basemap'; text: string; mine: boolean };
export type PortalGroup = { id: string; title: string };

const RESULTS = 30;
// A background is a web map of the gallery.
const TYPES = { 'web-map': 'Web Map', 'feature-layer': 'Feature Service', basemap: 'Web Map' };

const textOf = (...values: unknown[]) =>
  values.find((value): value is string => typeof value === 'string' && value.trim() !== '') ?? '';
const isWebAddress = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:$/.test(URL.parse(value)?.protocol ?? '');

/** Null: not an item. */
export function itemOf({ id, title, name, owner, thumbnail, url }: Json): PortalItem | null {
  if (!isId(id)) return null;
  return {
    id,
    title: textOf(title, name),
    owner: textOf(owner),
    thumbnail: isThumbnail(thumbnail) ? thumbnail : null,
    url: isWebAddress(url) ? url : null,
  };
}
/** The search of the portal also finds types whose name is close. */
export const itemsOf = (results: readonly Json[], type: string): PortalItem[] =>
  results.flatMap((result) => (result.type === type ? (itemOf(result) ?? []) : []));

/** `galleryGroup`: that of the backgrounds, null when there is none. */
export function createItems(
  client: PortalClient,
  galleryGroup: (signal: AbortSignal) => Promise<string | null>,
) {
  return {
    async findItems({ kind, text, mine }: ItemSearch, signal: AbortSignal): Promise<PortalItem[]> {
      const [person, group] = await Promise.all([
        mine ? client.person(signal) : null,
        kind === 'basemap' ? galleryGroup(signal) : undefined,
      ]);
      if (group === null) return [];
      const owner = textOf(person?.username);
      // Without the name, the search would give the items of everyone.
      if (mine && !owner) throw new DataError('unexpected');
      const type = TYPES[kind];
      const is = { type, ...(group ? { group } : {}), ...(mine ? { owner } : {}) };
      return itemsOf(await client.search({ is, text, num: RESULTS }, signal), type);
    },
    async readGroups(signal: AbortSignal): Promise<PortalGroup[]> {
      const { groups } = await client.person(signal);
      if (!Array.isArray(groups)) return [];
      return groups.map(objectOf).flatMap(({ id, title }) => (isId(id) ? { id, title: textOf(title) } : []));
    },
    /** Null when it is absent or cannot be read, whatever the reason. Rejects only once aborted. */
    async thumbnailOf(
      { id, thumbnail }: Pick<PortalItem, 'id' | 'thumbnail'>,
      signal: AbortSignal,
    ): Promise<Blob | null> {
      if (thumbnail === null) return null;
      return client.picture(id, thumbnail, signal).catch((error) => {
        if (signal.aborted) throw error;
        return null;
      });
    },
  };
}
