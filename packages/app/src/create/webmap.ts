import {
  type AppSettings,
  createScale,
  protectedLayers,
  type RefusalKind,
  readAtOnce,
  seeWebMap,
  type WebMap,
  WebMapError,
  webMapProblems,
} from '@mapstudio/core';
import { createPortalClient, DataError, type PortalClient } from '@mapstudio/data';
import type { DataSession } from '../data/open.ts';

/** `title`: of a web map that can start a page. */
export type Checked = { title: string } | { refused: 'protected' | 'unknown' | 'too-large' | 'unread' };
type Client = Pick<PortalClient, 'item' | 'itemData'>;

/** Null: too large to be read. */
async function see({ item, itemData }: Client, id: string, signal: AbortSignal): Promise<WebMap | null> {
  const ask: Parameters<typeof seeWebMap>[0]['ask'] = async (path, read) => {
    const [, , one = '', isData] = path.split('/');
    const answer = isData
      ? // Not an object: nothing is there, or nothing that a map can hold.
        itemData(one, signal).catch((error) =>
          error instanceof DataError && error.code === 'unexpected' ? null : Promise.reject(error),
        )
      : item(one, signal);
    const data = await answer;
    createScale()(new TextEncoder().encode(JSON.stringify(data)));
    return readAtOnce(read(data));
  };
  const isNotShown = (error: unknown) =>
    error instanceof DataError && ['denied', 'query', 'unexpected'].includes(error.code);
  try {
    return await seeWebMap({ ask, now: () => performance.now(), isNotShown }, id);
  } catch (error) {
    if (error instanceof WebMapError && error.code === 'MAP_TOO_LARGE') return null;
    throw error;
  }
}
const reasonOf = (kind: RefusalKind) =>
  kind === 'protected' ? kind : kind === 'map-too-large' ? 'too-large' : 'unknown';

/**
 * Before a page shows it: anybody can forge an address, and a map of the Portal may draw what is hidden here. Read
 * and judged as the service does before it makes a file.
 */
export async function checkWebmap(
  client: Client,
  id: string,
  { indicators, policies, maps }: Pick<AppSettings, 'indicators' | 'policies' | 'maps'>,
  signal: AbortSignal,
): Promise<Checked> {
  try {
    const [{ title, type }, map] = await Promise.all([client.item(id, signal), see(client, id, signal)]);
    if (type !== 'Web Map') return { refused: 'unread' };
    const drawn = map ? [...map.layers, ...map.basemap] : 'map-too-large';
    const settings = { ...maps, protectedLayers: protectedLayers(indicators) };
    const kinds = [...webMapProblems(drawn, policies, settings)].map(({ kind }) => reasonOf(kind));
    // The surest reason first.
    const refused = kinds.find((kind) => kind === 'protected') ?? kinds[0];
    return refused ? { refused } : { title: String(title ?? '') };
  } catch {
    return { refused: 'unread' };
  }
}
export const clientOf = ({ auth, portalUrl, settings }: DataSession): PortalClient =>
  createPortalClient({ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] });
