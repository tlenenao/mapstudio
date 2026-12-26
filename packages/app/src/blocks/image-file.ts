import type { SvgNode } from '@mapstudio/core';
import { ImageRefusal, preparedImage } from '../page/pixels.ts';
import { ApiFailure } from '../persistence/api.ts';
import { objectTexts } from '../texts/objects.ts';

const say = objectTexts.image;

/** A refusal that is said as it is. */
class Said extends Error {}
/** What is sent of a file, and what is said of it. */
export async function readImage(file: File): Promise<{ asset: Blob | SvgNode; note: string }> {
  // A drawing is known by its name or its type, and never shown as a file.
  if (file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name))
    return { asset: await preparedImage(file), note: '' };
  // On demand: most images are photographs.
  const { readSvg } = await import('./svg-file.ts').catch(() => {
    throw new Said(say.failures.offline);
  });
  const read = readSvg(await file.text());
  if ('problem' in read) throw new Said(say.drawing[read.problem]);
  return { asset: read.drawing, note: read.ignored.length > 0 ? say.ignored : '' };
}
export function imageRefusalOf(error: unknown): string {
  if (error instanceof Said) return error.message;
  if (error instanceof ImageRefusal) return error.code === 'too-large' ? say.tooLarge : say.unreadable;
  if (!(error instanceof ApiFailure)) return say.unreadable;
  return Object.hasOwn(say.failures, error.code)
    ? say.failures[error.code as keyof typeof say.failures]
    : say.refused;
}
