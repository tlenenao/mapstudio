import { isPlainAddress } from '@mapstudio/core';
import { DataError } from '../planner/plan.ts';
import { type Json, objectOf } from '../runtime/request.ts';
import { createTrust } from '../runtime/token.ts';
import { isId, type PortalClient } from './client.ts';
import { itemOf, itemsOf, type PortalItem } from './items.ts';

/** `no-group`: the organisation names none, or the person does not see it. The portal does not tell them apart. */
export type GalleryProblem = 'empty' | 'no-group' | DataError['code'];
export type Gallery = {
  default: PortalItem | null;
  items: PortalItem[];
  /** Null: none, or refused. */
  printUrl: string | null;
  /** There is an address, but not a plain https one on a trusted server. */
  printRefused: boolean;
  /** Why `items` is empty. */
  problem: GalleryProblem | null;
};
export type GallerySettings = {
  /** Those of the deployment. Null: as the organisation. */
  basemap: string | null;
  printUrl: string | null;
};

// The most that the portal gives at once.
const MAX_ITEMS = 100;
const TYPE = 'Web Map';

/** What the person cannot see is missing, and no more. A lost session or a cancellation is a failure of everything. */
function codeOf(error: unknown): DataError['code'] {
  if (error instanceof DataError && error.code !== 'aborted' && error.code !== 'token') return error.code;
  throw error;
}

export async function findGalleryGroup(
  client: PortalClient,
  organisation: Json,
  signal: AbortSignal,
): Promise<string | null> {
  const { useVectorBasemaps, vectorBasemapGalleryGroupQuery, basemapGalleryGroupQuery } = organisation;
  const query = (useVectorBasemaps === true && vectorBasemapGalleryGroupQuery) || basemapGalleryGroupQuery;
  if (typeof query !== 'string' || query === '') return null;
  const [group] = await client.groups(query, 1, signal);
  return isId(group?.id) ? group.id : null;
}

export async function readGallery(
  client: PortalClient,
  settings: GallerySettings,
  trustedUrls: readonly string[],
  signal: AbortSignal,
): Promise<Gallery> {
  const organisation = await client.organisation(signal);
  async function read(): Promise<Pick<Gallery, 'items' | 'problem'>> {
    try {
      const group = await findGalleryGroup(client, organisation, signal);
      if (group === null) return { items: [], problem: 'no-group' };
      const found = await client.search({ is: { type: TYPE, group }, text: '', num: MAX_ITEMS }, signal);
      const items = itemsOf(found, TYPE);
      return { items, problem: items.length > 0 ? null : 'empty' };
    } catch (error) {
      return { items: [], problem: codeOf(error) };
    }
  }
  const readItem = async (id: string) => {
    try {
      return itemOf(await client.item(id, signal));
    } catch (error) {
      codeOf(error);
      return null;
    }
  };
  const { useVectorBasemaps, defaultVectorBasemap, defaultBasemap } = organisation;
  const own = objectOf((useVectorBasemaps === true && defaultVectorBasemap) || defaultBasemap);
  const id = settings.basemap ?? own.id;
  const [{ items, problem }, item] = await Promise.all([read(), isId(id) ? readItem(id) : null]);
  // The portal documents a title for its default, but not always an identifier.
  const sameTitle = () => items.find(({ title }) => title !== '' && title === own.title) ?? null;

  const print = settings.printUrl ?? objectOf(objectOf(organisation.helperServices).printTask).url;
  const printUrl =
    typeof print === 'string' && isPlainAddress(print) && createTrust(trustedUrls)(print) ? print : null;
  return {
    default: item ?? (settings.basemap === null ? sameTitle() : null),
    items,
    printUrl,
    printRefused: printUrl === null && (print ?? '') !== '',
    problem,
  };
}
