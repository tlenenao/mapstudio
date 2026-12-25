import { DEFAULT_THEME, type Definition, type PageTheme, pageOf, SKINS, themeOf } from '@mapstudio/core';
import type { BlockData } from './data/useBlockData.ts';
import { readingOrder } from './page/compose.ts';

const FALLBACK = 'editorial@1';
const built = new Map<string, PageTheme>();
/** The same object for the same reference. Null: no such skin. */
export function skinTheme(ref: string): PageTheme | null {
  const theme = built.get(ref) ?? themeOf(ref, SKINS);
  if (theme) built.set(ref, theme);
  return theme;
}

/** `unknown`: the skin of the definition is gone, and another one is shown. The definition keeps its reference. */
export function pageThemeOf({ parameters }: Definition): { theme: PageTheme; unknown: boolean } {
  const theme = skinTheme(parameters.theme);
  return { theme: theme ?? (skinTheme(FALLBACK) as PageTheme), unknown: theme === null };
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
  for (const block of readingOrder(pageOf(definition))) {
    if ((block.type !== 'kpi' && block.type !== 'chart') || block.data.from !== 'catalogue') continue;
    // Whatever its version.
    const [id = ''] = block.data.request.indicator.split('@');
    const rank = ranks.get(id) ?? ranks.size;
    ranks.set(id, rank);
    const data = results.get(block.id);
    if (data) all.set(block.id, { ...data, rank });
  }
  return all;
}
