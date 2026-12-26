import { convert } from './units.ts';
import { z } from './zod.ts';

export const formatIdSchema = z.enum([
  'a4-portrait',
  'a4-landscape',
  'a3-portrait',
  'a3-landscape',
  'square',
  'story',
  'slide',
  'banner',
]);
export type FormatId = z.infer<typeof formatIdSchema>;
export type Format = { id: FormatId; medium: 'print' | 'screen'; width: number; height: number };

const print = (id: FormatId, width: number, height: number): Format => ({
  id,
  medium: 'print',
  width,
  height,
});
const screen = (id: FormatId, width: number, height: number): Format => ({
  id,
  medium: 'screen',
  width: convert(width, 'px', 'mm'),
  height: convert(height, 'px', 'mm'),
});

/** In a PDF for a printer: the width of the band around the bleed that holds the crop marks, in millimetres. */
export const MARKS = 7;

/** What a printer may cut, from each edge of the page, in millimetres. */
export const SAFE_ZONE = 5;

// Sizes in millimetres. Screen formats are defined in CSS pixels.
export const FORMATS: Record<FormatId, Format> = {
  'a4-portrait': print('a4-portrait', 210, 297),
  'a4-landscape': print('a4-landscape', 297, 210),
  'a3-portrait': print('a3-portrait', 297, 420),
  'a3-landscape': print('a3-landscape', 420, 297),
  square: screen('square', 1080, 1080),
  story: screen('story', 1080, 1920),
  slide: screen('slide', 1920, 1080),
  banner: screen('banner', 1500, 500),
};
