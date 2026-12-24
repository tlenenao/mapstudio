import { DataError } from '../planner/plan.ts';
import { createPortalRequester, type Json } from '../runtime/request.ts';
import type { TokenSource } from '../runtime/token.ts';

export type PortalDeps = {
  tokens: TokenSource;
  // The portal among them: without it, it is asked without a token.
  trustedUrls: readonly string[];
  portalUrl: string;
};
export type PortalQuery = {
  /** All of them must be true. Their values are data: they are escaped here. */
  is: Readonly<Partial<Record<'type' | 'owner' | 'group' | 'typekeywords' | 'tags', string>>>;
  /** What the person wrote, searched as one phrase. Empty: everything, the latest first. */
  text: string;
  num: number;
};
/** The answers are those of the portal, not checked beyond their outer shape. */
export type PortalClient = {
  search(query: PortalQuery, signal: AbortSignal): Promise<Json[]>;
  item(id: string, signal: AbortSignal): Promise<Json>;
  /** Only for an item whose data is a JSON object. */
  itemData(id: string, signal: AbortSignal): Promise<Json>;
  /** `/portals/self`: the settings of the organisation. */
  organisation(signal: AbortSignal): Promise<Json>;
  /** `/community/self`: the person, with the groups. */
  person(signal: AbortSignal): Promise<Json>;
  /** `query` is that of a setting of the portal, sent as it is: never a text that a person wrote. */
  groups(query: string, num: number, signal: AbortSignal): Promise<Json[]>;
  picture(id: string, thumbnail: string, signal: AbortSignal): Promise<Blob>;
};

const MAX_TEXT = 100;
const ID = /^[0-9a-f]{32}$/;
export const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
/** A name directly in the folder of the thumbnails: neither a longer path nor parameters. */
export const isThumbnail = (value: unknown): value is string =>
  typeof value === 'string' && /^thumbnail\/(?!\.{1,2}$)[^/\\?#]+$/.test(value);

/** In quotes, the operators of the search are plain characters, but for these two. */
const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;
/** Well formed: half a character cannot be written in an address. */
const cleaned = (text: string) =>
  text
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, MAX_TEXT)
    .toWellFormed();

function resultsOf({ results }: Json): Json[] {
  if (!Array.isArray(results)) throw new DataError('unexpected');
  return results.filter((result) => typeof result === 'object' && result !== null);
}

export function createPortalClient({ tokens, trustedUrls, portalUrl }: PortalDeps): PortalClient {
  const send = createPortalRequester(tokens, trustedUrls, portalUrl);
  const pathOf = (id: string) => {
    if (!isId(id)) throw new DataError('unexpected');
    return `/content/items/${id}`;
  };
  return {
    async search({ is, text, num }, signal) {
      const phrase = cleaned(text);
      const conditions = Object.entries(is).map(([field, value]) => `${field}:${quoted(value)}`);
      if (phrase) conditions.push(quoted(phrase));
      const params = {
        q: conditions.join(' AND '),
        num: String(num),
        ...(phrase ? {} : { sortField: 'modified', sortOrder: 'desc' }),
      };
      return resultsOf(await send.json('/search', params, signal));
    },
    item: async (id, signal) => send.json(pathOf(id), {}, signal),
    itemData: async (id, signal) => send.json(`${pathOf(id)}/data`, {}, signal),
    organisation: (signal) => send.json('/portals/self', {}, signal),
    person: (signal) => send.json('/community/self', {}, signal),
    groups: async (query, num, signal) =>
      resultsOf(await send.json('/community/groups', { q: query, num: String(num) }, signal)),
    async picture(id, thumbnail, signal) {
      if (!isThumbnail(thumbnail)) throw new DataError('unexpected');
      return send.picture(`${pathOf(id)}/info/${thumbnail}`, signal);
    },
  };
}
