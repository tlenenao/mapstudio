import {
  CHARTER_SKIN,
  DEFAULT_THEME,
  type Definition,
  type PageTheme,
  SKINS,
  type Skin,
  skinSchema,
  themeOf,
} from '@mapstudio/core';
import { type BlockData, isData } from './data/bindings.ts';
import { slotAfterSlot } from './page/compose.ts';
import { ApiFailure, codeOf, type SignedRequest } from './persistence/api.ts';

/** That of a new page, and of one whose skin is gone. */
const FIRST_SKIN = 'editorial@1';
const refOf = ({ id, version }: Skin) => `${id}@${version}`;
const known = new Map(SKINS.map((skin) => [refOf(skin), skin]));
/** Those of the service: a reference always means the same skin. */
export const learnSkins = (skins: readonly Skin[]): void => {
  for (const skin of skins) known.set(refOf(skin), skin);
};
/** The logo of the organisation, an image of the service: that of its charter, the last one. */
export const logoOf = (skins: readonly Skin[]): string | undefined =>
  skins.find(({ id }) => id === CHARTER_SKIN)?.logo;
/** The charter of the organisation, those of the application, then the other ones that everyone finds. */
export const skinsOffered = (skins: readonly Skin[]): Skin[] => {
  const isCharter = ({ id }: Skin) => id === CHARTER_SKIN;
  return [...skins.filter(isCharter), ...SKINS, ...skins.filter((skin) => !isCharter(skin))];
};
export const skinOf = (ref: string): Skin | undefined => known.get(ref);
const built = new Map<string, PageTheme>();
/** The same object for the same reference. Null: no such skin. */
export function skinTheme(ref: string): PageTheme | null {
  const theme = built.get(ref) ?? themeOf(ref, [...known.values()]);
  if (theme) built.set(ref, theme);
  return theme;
}

/** `unknown`: the skin of the definition is gone, and another one is shown. The definition keeps its reference. */
export function pageThemeOf({ parameters }: Definition): { theme: PageTheme; unknown: boolean } {
  const theme = skinTheme(parameters.theme);
  return { theme: theme ?? (skinTheme(FIRST_SKIN) as PageTheme), unknown: theme === null };
}

/** The data of the page, each with the rank of its indicator: one indicator, one colour. */
export function ranked(
  definition: Definition,
  results: ReadonlyMap<string, BlockData>,
): ReadonlyMap<string, BlockData> {
  // Made before the skins: it keeps the one colour it had.
  if (definition.parameters.theme === DEFAULT_THEME.ref) return results;
  const ranks = new Map<string, number>();
  const all = new Map(results);
  for (const block of definition.pages.flatMap(slotAfterSlot)) {
    if (!isData(block) || block.data.from !== 'catalogue') continue;
    // Whatever its version.
    const [id = ''] = block.data.request.indicator.split('@');
    const rank = ranks.get(id) ?? ranks.size;
    ranks.set(id, rank);
    const data = results.get(block.id);
    if (data) all.set(block.id, { ...data, rank });
  }
  return all;
}

/**
 * Learns one that the settings do not offer: an earlier version, or the skin of someone else. Gone, or written by
 * another version of the service, it stays unknown. Rejects when nobody can say yet.
 */
export async function readSkin(request: SignedRequest, ref: string): Promise<void> {
  if (known.has(ref)) return;
  try {
    const response = await request('GET', `/api/catalogue/skin/${ref.replace('@', '/')}`, {
      signal: AbortSignal.timeout(10_000),
    });
    const answer = await response.json().catch(() => {
      throw new ApiFailure('unavailable');
    });
    const { data } = skinSchema.safeParse(answer?.content);
    if (data) learnSkins([data]);
  } catch (error) {
    const code = codeOf(error);
    if (code !== 'not-found' && code !== 'unreadable') throw error;
  }
}
