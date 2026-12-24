import { z } from 'zod';

export const idSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
// A versioned reference: "repairs@3".
export const refSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}@[1-9]\d{0,5}$/);
export const isoDateSchema = z.iso.date();
export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/);

// Millimetres from the top left corner of the trimmed page. y grows downwards.
export const rectSchema = z.strictObject({
  x: z.number().min(-2000).max(2000),
  y: z.number().min(-2000).max(2000),
  width: z.number().positive().max(2000),
  height: z.number().positive().max(2000),
});
export type Rect = z.infer<typeof rectSchema>;
