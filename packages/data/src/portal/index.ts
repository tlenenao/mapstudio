import { findGalleryGroup, type Gallery, type GallerySettings, readGallery } from './basemaps.ts';
import { createPortalClient, type PortalDeps } from './client.ts';
import { createItems } from './items.ts';

export type { Gallery, GalleryProblem, GallerySettings } from './basemaps.ts';
export { createPortalClient, type PortalClient, type PortalDeps, type PortalQuery } from './client.ts';
export type { ItemSearch, PortalGroup, PortalItem } from './items.ts';
export { createPrinter, MAX_PRINT_BYTES, type Printer } from './print.ts';

export type PortalContentsDeps = PortalDeps & GallerySettings;
export type PortalContents = ReturnType<typeof createItems> & {
  readGallery(signal: AbortSignal): Promise<Gallery>;
};
/** The web maps, backgrounds, layers and groups that the person may see, read without the map SDK. */
export function createPortalContents(deps: PortalContentsDeps): PortalContents {
  const client = createPortalClient(deps);
  return {
    ...createItems(client, async (signal) =>
      findGalleryGroup(client, await client.organisation(signal), signal),
    ),
    readGallery: (signal) => readGallery(client, deps, deps.trustedUrls, signal),
  };
}
export { createPortalThemes, type PortalApp, type PortalTheme, type PortalThemes } from './themes.ts';
