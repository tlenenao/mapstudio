import { createPortalContents, type PortalContents } from '@mapstudio/data';
import type { DataSession } from './open.ts';

/** What the Portal has for this person. */
export const contentsOf = ({
  auth,
  portalUrl,
  settings,
}: Pick<DataSession, 'auth' | 'portalUrl' | 'settings'>): PortalContents =>
  createPortalContents({
    ...{ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] },
    // Only for the backgrounds, which nobody asks for yet.
    ...{ basemap: null, printUrl: null },
  });
