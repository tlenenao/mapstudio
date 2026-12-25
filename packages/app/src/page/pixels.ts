// The pixels of an image, as the page needs them. Only the functions of the canvas need a browser.
import {
  type BlockOf,
  convert,
  luminance,
  MAX_ASSET_BYTES,
  MAX_ASSET_PIXELS,
  type Rect,
} from '@mapstudio/core';

export type Crop = BlockOf<'image'>['crop'];
type Size = Pick<Rect, 'width' | 'height'>;
/** Of the page printed. */
const DPI = 300;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
/** `from`: what is kept of the image, in its pixels. `to`: the pixels sent, never more than that. `frame` in millimetres. */
export function cutOf(image: Size, crop: Crop, frame: Size): { from: Rect; to: Size } {
  const along = (start: number, length: number, all: number) => {
    const first = clamp(Math.round(start * all), 0, all - 1);
    return [first, clamp(Math.round((start + length) * all) - first, 1, all - first)] as const;
  };
  const [x, width] = along(crop.x, crop.width, image.width);
  const [y, height] = along(crop.y, crop.height, image.height);
  const from = { x, y, width, height };
  const scale = Math.min(1, DPI / densityOf(from, frame));
  const pixels = (length: number) => Math.max(1, Math.round(length * scale));
  return { from, to: { width: pixels(width), height: pixels(height) } };
}
/** Dots per inch, shown whole in this frame. */
export const densityOf = ({ width, height }: Size, frame: Size): number =>
  Math.max(width / convert(frame.width, 'mm', 'pt'), height / convert(frame.height, 'mm', 'pt')) * 72;

const light = (level: number) => {
  const c = level / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const level = (share: number) =>
  Math.round(255 * (share <= 0.0031308 ? 12.92 * share : 1.055 * share ** (1 / 2.4) - 0.055));
const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/** By level of grey: the shade of this colour that is as light, on the way from black to it, then to white. */
function shadesOf(color: string): [number, number, number][] {
  const own = luminance(color);
  const parts = channels(color).map(light);
  return Array.from({ length: 256 }, (_, grey) => {
    const wanted = light(grey);
    const to = (part: number) =>
      level(wanted <= own ? (part * wanted) / (own || 1) : part + ((1 - part) * (wanted - own)) / (1 - own));
    return parts.map(to) as [number, number, number];
  });
}
/** For a drawing, whose colours are written. */
export function toneOf(color: string): (hex: string) => string {
  const shades = shadesOf(color);
  return (hex) =>
    `#${(shades[level(luminance(hex))] ?? [0, 0, 0]).map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

/** What is painted, and whether something shows through it. */
function toned(context: OffscreenCanvasRenderingContext2D, { width, height }: Size, color: string | null) {
  const pixels = context.getImageData(0, 0, width, height);
  const { data } = pixels;
  const shades = color && shadesOf(color);
  const lights = Array.from({ length: 256 }, (_, i) => light(i));
  let isOpaque = true;
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3] !== 255) isOpaque = false;
    if (!shades) continue;
    const [r, g, b] = [data[at] as number, data[at + 1] as number, data[at + 2] as number];
    const sum =
      0.2126 * (lights[r] as number) + 0.7152 * (lights[g] as number) + 0.0722 * (lights[b] as number);
    data.set(shades[level(sum)] as [number, number, number], at);
  }
  if (shades) context.putImageData(pixels, 0, 0);
  return isOpaque;
}
async function painted(image: ImageBitmap, from: Rect, to: Size, color: string | null): Promise<Blob> {
  const canvas = new OffscreenCanvas(to.width, to.height);
  const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, from.x, from.y, from.width, from.height, 0, 0, to.width, to.height);
  const isOpaque = toned(context, to, color);
  return canvas.convertToBlob(isOpaque ? { type: 'image/jpeg', quality: 0.9 } : { type: 'image/png' });
}

export type Pixels = Size & {
  type: 'image/png' | 'image/jpeg';
  base64: string;
  // Dots per inch on the page, of those that the image has.
  density: number;
};
/** The part of an image that a frame shows, at its size, in one tint or as it is. `frame` in millimetres. */
export async function imageFor(asset: Blob, frame: Size, crop: Crop, color: string | null): Promise<Pixels> {
  const image = await createImageBitmap(asset);
  try {
    const { from, to } = cutOf(image, crop, frame);
    const file = await painted(image, from, to, color);
    const base64 = new Uint8Array(await file.arrayBuffer()).toBase64();
    return { ...to, type: file.type as Pixels['type'], base64, density: densityOf(from, frame) };
  } finally {
    image.close();
  }
}

// Of a page of A3 at 300 dots per inch.
const LONGEST = 5000;
// Before anything of it is decoded.
const MAX_FILE_BYTES = 60 * 1024 * 1024;
export class ImageRefusal extends Error {
  readonly code: 'unreadable' | 'too-large';
  constructor(code: 'unreadable' | 'too-large') {
    super(code);
    this.code = code;
  }
}
/** Its size, from its first bytes: a small file may hold more pixels than the memory. */
async function sizeOf(file: Blob): Promise<Size> {
  const image = new Image();
  const address = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new ImageRefusal('unreadable'));
      image.src = address;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(address);
  }
}
/**
 * The file that is sent: painted again, upright, without anything that came with it (place, author, device). It may
 * be smaller, never larger.
 */
export async function preparedImage(file: Blob): Promise<Blob> {
  if (file.size > MAX_FILE_BYTES) throw new ImageRefusal('too-large');
  const { width, height } = await sizeOf(file);
  if (width * height === 0) throw new ImageRefusal('unreadable');
  if (width * height > 3 * MAX_ASSET_PIXELS) throw new ImageRefusal('too-large');
  // Turned as its camera says: the default of this function.
  const image = await createImageBitmap(file).catch(() => Promise.reject(new ImageRefusal('unreadable')));
  try {
    let scale = Math.min(
      1,
      LONGEST / Math.max(image.width, image.height),
      Math.sqrt(MAX_ASSET_PIXELS / (image.width * image.height)),
    );
    for (;;) {
      const pixels = (length: number) => Math.max(1, Math.floor(length * scale));
      const to = { width: pixels(image.width), height: pixels(image.height) };
      const sent = await painted(image, { x: 0, y: 0, width: image.width, height: image.height }, to, null);
      if (sent.size <= MAX_ASSET_BYTES) return sent;
      scale *= 0.7;
    }
  } finally {
    image.close();
  }
}
