import { contrastRatio, type SvgNode } from '../schema/index.ts';

export { qrOf } from './encode.ts';

const MARGIN = 4;

/** Drawing of a QR code, its margin included. `size` is the side in millimetres: below 20, phones hardly read it. */
export function drawQr(modules: boolean[][], size: number, color: string, background: string): SvgNode {
  // Many readers do not find a light code on a dark background.
  const lighter = contrastRatio(background, '#000000') > contrastRatio(color, '#000000');
  if (!lighter || contrastRatio(color, background) < 4.5)
    throw new Error('A QR code needs a contrast of 4.5, dark on light');
  const side = modules.length + 2 * MARGIN;
  const d = modules.flatMap((row, y) =>
    [...row.map(Number).join('').matchAll(/1+/g)].map(
      ({ 0: { length }, index }) => `M${index + MARGIN} ${y + MARGIN}h${length}v1h-${length}z`,
    ),
  );
  return {
    tag: 'svg',
    attributes: { width: size, height: size, viewBox: `0 0 ${side} ${side}` },
    children: [
      { tag: 'rect', attributes: { x: 0, y: 0, width: side, height: side, fill: background }, children: [] },
      { tag: 'path', attributes: { d: d.join(''), fill: color }, children: [] },
    ],
  };
}
