import type { MapSymbol, Renderer, VisualVariable } from '@mapstudio/core';
import { hexOf, rgbOf } from '@mapstudio/core';

/** The symbols of a drawing that can be changed one by one, themselves and not copies. None: it is not made of them. */
export function symbolsOf(renderer: Renderer): { label: string; symbol: MapSymbol }[] {
  if (renderer.type === 'heatmap' || renderer.type === 'dotDensity') return [];
  if (renderer.type === 'simple') return [{ label: renderer.label ?? '', symbol: renderer.symbol }];
  const infos =
    renderer.type === 'uniqueValue'
      ? renderer.uniqueValueInfos.map(({ label, value, symbol }) => ({ label: label || value, symbol }))
      : renderer.classBreakInfos.map(({ label, classMaxValue, symbol }) => ({
          ...{ label: label || `${classMaxValue}`, symbol },
        }));
  const { defaultSymbol, defaultLabel } = renderer;
  return defaultSymbol ? [...infos, { label: defaultLabel ?? '', symbol: defaultSymbol }] : infos;
}
/** Whether a variable decides that, whatever the symbol says. */
export const follows = (renderer: Renderer, type: VisualVariable['type']): boolean =>
  'visualVariables' in renderer && !!renderer.visualVariables?.some((variable) => variable.type === type);

const OPAQUE = 255;
export const paint = (symbol: MapSymbol, hex: string): void => {
  symbol.color = [...rgbOf(hex), symbol.color?.[3] ?? OPAQUE];
};
/** Percent. Without a colour there is nothing to see. */
export const transparencyOf = ({ color }: MapSymbol): number =>
  color ? Math.round(100 * (1 - color[3] / OPAQUE)) : 100;
export const fade = (symbol: MapSymbol, percent: number): void => {
  if (symbol.color) symbol.color[3] = Math.round(OPAQUE * (1 - percent / 100));
};
/** Points: of a circle, or the width of a line. Null: an area has none. */
export const sizeOf = (symbol: MapSymbol): number | null =>
  symbol.type === 'esriSMS' ? symbol.size : symbol.type === 'esriSLS' ? symbol.width : null;
export const resize = (symbol: MapSymbol, points: number): void => {
  if (symbol.type === 'esriSMS') symbol.size = points;
  if (symbol.type === 'esriSLS') symbol.width = points;
};
/** Null: none is drawn. */
export function outlineOf(symbol: MapSymbol): { color: string; width: number } | null {
  const outline = symbol.type === 'esriSLS' ? null : symbol.outline;
  if (!outline?.color || !outline.width || outline.style === 'esriSLSNull') return null;
  return { color: hexOf(outline.color), width: outline.width };
}
export function setOutline(symbol: MapSymbol, outline: { color: string; width: number } | null): void {
  if (symbol.type === 'esriSLS') return;
  if (!outline) {
    delete symbol.outline;
    return;
  }
  const { style = 'esriSLSSolid', color } = symbol.outline ?? {};
  symbol.outline = {
    ...{ type: 'esriSLS', style: style === 'esriSLSNull' ? 'esriSLSSolid' : style, width: outline.width },
    color: [...rgbOf(outline.color), color?.[3] || OPAQUE],
  };
}
