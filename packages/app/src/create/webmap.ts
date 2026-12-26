import { type AppSettings, neutralLayer, policyProblems, protectedLayers } from '@mapstudio/core';
import { createPortalClient, type PortalClient } from '@mapstudio/data';
import type { DataSession } from '../data/open.ts';

type Rules = Pick<AppSettings, 'indicators' | 'policies' | 'maps'>;
type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);

// Links, pictures and drawings: no row is read from there.
const DRAWN = /^(popupInfo|drawingInfo|featureSet|templates|types|charts|thumbnailUrl)$/;
/** The addresses that a layer reads. */
function addressesIn(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return /url$/i.test(key) && value.trim() !== '' ? [value.trim()] : [];
  if (typeof value !== 'object' || value === null || DRAWN.test(key)) return [];
  return Object.entries(value).flatMap(([name, one]) => addressesIn(one, Array.isArray(value) ? key : name));
}
const layersIn = (layers: unknown): Json[] =>
  objects(layers).flatMap((layer) => (layer.layerType === 'GroupLayer' ? layersIn(layer.layers) : [layer]));

/**
 * Whether a web map draws a layer whose small numbers an indicator hides, or one that nobody can tell from it.
 * ponytail: from the addresses that the map writes. What is in another item is refused as unknown, and the service
 * judges the whole map again before a file is made.
 */
export function isProtected(
  data: Json,
  { indicators, policies, maps: { freeColors, labelFonts } }: Rules,
): boolean {
  const hidden = protectedLayers(indicators);
  if (hidden.length === 0) return false;
  const { baseMap } = data;
  const layers = [
    ...layersIn(data.operationalLayers),
    ...layersIn(isObject(baseMap) ? baseMap.baseMapLayers : []),
  ];
  return layers.some((layer) => {
    // Prepared tiles, not rows.
    if (layer.layerType === 'VectorTileLayer') return false;
    const found = addressesIn(layer).map((url) => url.replace(/(\/MapServer)\/\d+\/*$/i, '$1'));
    const isElsewhere = found.length === 0 && Boolean(layer.itemId);
    const facts = { url: null, sublayers: isElsewhere ? null : found };
    const limits = { freeColors, labelFonts, protectedLayers: hidden };
    return policyProblems({ setting: neutralLayer('', null), facts }, policies, limits).length > 0;
  });
}

/** `title`: of a web map that can start a page. */
export type Checked = { title: string } | { refused: 'protected' | 'unread' };
/** Before a page shows it: anybody can forge an address, and a map of the Portal may draw what is hidden here. */
export async function checkWebmap(
  { item, itemData }: Pick<PortalClient, 'item' | 'itemData'>,
  id: string,
  rules: Rules,
  signal: AbortSignal,
): Promise<Checked> {
  try {
    const [{ title, type }, data] = await Promise.all([item(id, signal), itemData(id, signal)]);
    if (type !== 'Web Map' || !Array.isArray(data.operationalLayers)) return { refused: 'unread' };
    return isProtected(data, rules) ? { refused: 'protected' } : { title: String(title ?? '') };
  } catch {
    return { refused: 'unread' };
  }
}
export const clientOf = ({ auth, portalUrl, settings }: DataSession): PortalClient =>
  createPortalClient({ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] });
