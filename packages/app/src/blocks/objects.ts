// The pictograms, images, shapes and QR codes, in the definition. On demand, with their settings.
import {
  type BlockOf,
  blockSchema,
  type Definition,
  type Grid,
  type Indicator,
  type PageTheme,
  pageOf,
  type Rect,
  type SlotId,
  slotFor,
  templateIn,
} from '@mapstudio/core';
import { insertBlock } from '../editor/placement.ts';
import { iconFor } from '../icons/icons.ts';
import { ICON_IDS } from '../icons/ids.ts';
import type { ObjectBlock } from '../page/objects.ts';
import { objectTexts } from '../texts/objects.ts';
import { append } from './data-blocks.ts';

export type ObjectKind = ObjectBlock['type'];
type Crop = BlockOf<'image'>['crop'];
type Size = Pick<Rect, 'width' | 'height'>;

const SLOTS = { pictogram: 'side', image: 'main', shape: 'main', qr: 'side' } satisfies Record<
  ObjectKind,
  SlotId
>;
/** `icon`: the first choice of a pictogram. `url`: that of a QR code, which nobody else than the author gives. */
export function objectBlock(
  kind: ObjectKind,
  id: string,
  { icon, url }: { icon: string; url: string },
): ObjectBlock {
  // `locked` without a text: it is to be described. `auto`: an ornament.
  const common: Pick<ObjectBlock, 'id' | 'mode' | 'alt' | 'placement' | 'group'> = {
    ...{ id, mode: 'auto', alt: null, group: null },
    placement: { mode: 'grid', slot: SLOTS[kind], order: 0, span: null },
  };
  switch (kind) {
    case 'pictogram':
      return { ...common, type: kind, icon, tint: 'primary' };
    case 'image':
      return {
        ...{ ...common, mode: 'locked', type: kind, asset: null },
        ...{ crop: { x: 0, y: 0, width: 1, height: 1 }, tone: 'original' },
      };
    case 'shape':
      return { ...common, type: kind, shape: 'rectangle', paint: { kind: 'solid', color: null } };
    case 'qr':
      return { ...common, type: kind, url };
  }
}
/** A shape goes first in its slot: it is painted before the others, thus behind them. */
export function insertObject(draft: Definition, block: ObjectBlock, page = 0): void {
  if (block.type !== 'shape' || block.placement.mode !== 'grid') {
    append(draft, block, page);
    return;
  }
  const template = templateIn(draft);
  const { placement } = block;
  const slot =
    template.wants.length > 0 ? slotFor(template, block, pageOf(draft, page).blocks) : placement.slot;
  insertBlock(draft, { ...block, placement: { ...placement, slot, order: 0 } }, page);
}

type Named = { id: string; name: string; icon: string | null };
/** What the page is about: the first of its indicators that has or suggests a pictogram, then its subject. */
export async function firstIcon(
  definition: Definition,
  indicators: readonly (Named & Pick<Indicator, 'version' | 'keywords'>)[],
  subjects: readonly Named[],
  page = 0,
): Promise<string> {
  const used = pageOf(definition, page).blocks.flatMap((block) =>
    'data' in block && block.data.from === 'catalogue' ? [block.data.request.indicator] : [],
  );
  const about = [
    ...indicators.filter(({ id, version }) => used.includes(`${id}@${version}`)),
    ...subjects
      .filter(({ id }) => id === definition.parameters.subject)
      .map((one) => ({ ...one, keywords: [] })),
  ];
  for (const { icon, name, keywords } of about) {
    // The catalogue may name one that is not here.
    const found = icon && ICON_IDS.includes(icon) ? icon : await iconFor([...keywords, name]);
    if (found) return found;
  }
  return 'star';
}

// What `qrOf` can draw: an accented letter takes two bytes or more. Not in the schema: the page would not open.
const MAX_QR_BYTES = 560;
/** What was typed, as an address that a page may hold. Null: it is not the one of a web page. */
export function addressOf(typed: string): string | null {
  const text = typed.trim();
  // « javascript: », « mailto: »: only a name with a dot is taken for that of a site.
  const url =
    /^https?:\/\//i.test(text) || !/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:[/?#]|$)/u.test(text)
      ? text
      : `https://${text}`;
  if (/\s/.test(url) || new TextEncoder().encode(url).length > MAX_QR_BYTES) return null;
  const block = objectBlock('qr', 'new', { icon: '', url });
  return blockSchema.safeParse(block).success ? url : null;
}

const LEAST = 0.02;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
// Enough for one pixel of the largest image, and short in the definition.
const short = (value: number) => Math.round(value * 1e5) / 1e5;
const tidy = ({ x, y, width, height }: Crop): Crop => {
  const [w, h] = [short(clamp(width, LEAST, 1)), short(clamp(height, LEAST, 1))];
  return { x: short(clamp(x, 0, 1 - w)), y: short(clamp(y, 0, 1 - h)), width: w, height: h };
};
/** All in shares of the image. */
export const moved = (crop: Crop, dx: number, dy: number): Crop =>
  tidy({ ...crop, x: crop.x + dx, y: crop.y + dy });
/** By its right and lower edges. */
export const resized = (crop: Crop, dx: number, dy: number): Crop =>
  tidy({
    ...crop,
    width: clamp(crop.width + dx, LEAST, 1 - crop.x),
    height: clamp(crop.height + dy, LEAST, 1 - crop.y),
  });
/** Around its middle. Less than 1: closer. */
export function zoomed({ x, y, width, height }: Crop, by: number): Crop {
  const [w, h] = [Math.min(1, width * by), Math.min(1, height * by)];
  return tidy({ x: x + (width - w) / 2, y: y + (height - h) / 2, width: w, height: h });
}
/** The largest part of the crop that has the proportions of the frame. */
export function filling(image: Size, frame: Size, crop: Crop): Crop {
  const wanted = (frame.width / frame.height) * (image.height / image.width);
  const width = Math.min(crop.width, crop.height * wanted);
  const height = width / wanted;
  return tidy({
    ...{ x: crop.x + (crop.width - width) / 2, y: crop.y + (crop.height - height) / 2, width, height },
  });
}
export const between = (x1: number, y1: number, x2: number, y2: number): Crop => {
  const [x, y] = [clamp(Math.min(x1, x2), 0, 1), clamp(Math.min(y1, y2), 0, 1)];
  return tidy({ x, y, width: clamp(Math.max(x1, x2), 0, 1) - x, height: clamp(Math.max(y1, y2), 0, 1) - y });
};

/** The cells that a smaller frame holds. */
export const cellsFor = ({ gutter, cellWidth, cellHeight }: Grid, { width, height }: Size) => ({
  cols: Math.max(1, Math.floor((width + gutter) / (cellWidth + gutter) + 0.01)),
  rows: Math.max(1, Math.floor((height + gutter) / (cellHeight + gutter) + 0.01)),
});

const { colors: names, automatic, other } = objectTexts.shape;
/** Of the skin: none is mixed by hand. `current`: that of a former skin stays, until another one is chosen. */
export function paintColors(
  { colors }: PageTheme,
  current: string | null,
): { value: string; label: string }[] {
  const all = new Map<string, string>([['', automatic]]);
  for (const [key, label] of Object.entries(names)) {
    const color = colors[key as keyof typeof names];
    if (!all.has(color)) all.set(color, label);
  }
  if (current !== null && !all.has(current)) all.set(current, other);
  return [...all].map(([value, label]) => ({ value, label }));
}
