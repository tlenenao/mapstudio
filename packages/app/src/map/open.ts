import { createPortalContents } from '@mapstudio/data';
import type { DataSession } from '../data/open.ts';
import type { MapProblem } from '../texts/map.ts';
import { createCalm } from './calm.ts';
import { createLive } from './live.ts';
import { createPrints } from './prints.ts';

export { hideLayer, mapBlock, pickMap } from './block.ts';
export { LiveMap, placeOf as stateOf } from './LiveMap.tsx';
export { MapPicker } from './MapPicker.tsx';
export { MapSettings } from './MapSettings.tsx';
export { placeOf } from './place.ts';
export { mayReopen, warningsOf } from './warnings.ts';

export type MapSession = Pick<DataSession, 'auth' | 'portalUrl' | 'settings' | 'data' | 'renew'>;
export type Maps = typeof import('@mapstudio/map');
// Told by its code only: the message of the browser may hold an address.
const failure = (code: MapProblem) => Object.assign(new Error(code), { code });

let last: { auth: MapSession['auth']; maps: Promise<Maps> } | null = null;
/**
 * The SDK, started for this person. It weighs more than the editor: only once a map is to be drawn. Without
 * `onProblem`: as it was already started, for the maps of the page go on being told of theirs.
 */
export async function mapsOf(
  session: MapSession,
  onProblem?: (problem: { font: string | null }) => void,
): Promise<Maps> {
  if (!onProblem && last?.auth === session.auth) return last.maps;
  const mine = { auth: session.auth, maps: startedFor(session, onProblem) };
  last = mine;
  // Another try may work.
  mine.maps.catch(() => {
    if (last === mine) last = null;
  });
  return mine.maps;
}
async function startedFor(
  { auth, portalUrl, settings: { trustedUrls, publicUrls } }: MapSession,
  onProblem?: (problem: { font: string | null }) => void,
): Promise<Maps> {
  if (!new OffscreenCanvas(1, 1).getContext('webgl2')) throw failure('no-webgl');
  const maps = await import('@mapstudio/map').catch(() => Promise.reject(failure('sdk-missing')));
  if (!('openMap' in maps)) throw failure('absent');
  await maps.startMaps({
    ...{ auth, portalUrl, trustedUrls, publicUrls, ...(onProblem && { onProblem }) },
    ...{ assetsUrl: '/sdk/', fontsUrl: '/glyphs/' },
  });
  return maps;
}

// The files of fonts that the server does not have. Told once, until the page is loaded again.
let absent: readonly string[] = [];
const waiting = new Set<() => void>();
const fonts = {
  subscribe(listener: () => void): () => void {
    waiting.add(listener);
    return () => void waiting.delete(listener);
  },
  /** As the SDK names them: `noto-sans-bold`. */
  lacks: (font: string, isBold: boolean): boolean =>
    absent.includes(`${font.toLowerCase().replaceAll(' ', '-')}-${isBold ? 'bold' : 'regular'}`),
};

export type OpenMaps = ReturnType<typeof openPageMaps>;
/** The maps of one page, until `close`. */
export function openPageMaps(session: MapSession) {
  let started: Promise<Maps> | null = null;
  const start = () => {
    started ??= mapsOf(session, ({ font }) => {
      if (font) {
        absent = [...absent, font];
        for (const listener of waiting) listener();
      }
      live.refresh();
    }).catch((error) => {
      // Another try may work.
      started = null;
      throw error;
    });
    return started;
  };
  const calm = createCalm(document, () => performance.now());
  const live = createLive({
    maps: { openMap: async (...given) => (await start()).openMap(...given) },
    calm,
  });
  const { auth, portalUrl, settings } = session;
  const contents = createPortalContents({
    ...{ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] },
    ...settings.maps,
  });
  const prints = createPrints({
    ...{ live, settings, locks: navigator.locks },
    // Null on a server that is not trusted: the map holds the tokens of its layers.
    service: async (signal) => (await contents.readGallery(signal)).printUrl,
    printMap: async (...given) => (await start()).printMap(...given),
  });
  let wasAway = false;
  const stopListening = auth.subscribe(() => {
    const isAway = auth.getState().status !== 'signed-in';
    if (wasAway && !isAway) void live.reopenFailed();
    wasAway = isAway;
  });
  return {
    ...{ live, calm, fonts, prints },
    /** The SDK, once it has started. */
    start,
    close(): void {
      stopListening();
      live.close();
      calm.close();
    },
  };
}
