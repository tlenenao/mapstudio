import { assetDrawingSchema, type Definition, MAX_COMPOSE_IMAGES_BYTES } from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { createAssets } from '../assets/store.ts';
import { imagesOf } from '../definitions/store.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import type { JobImage } from './make.ts';
import { JobFailed } from './store.ts';
import type { JobRun } from './worker.ts';

/** Those that the infographic of the author names, once each. They serve for all its pages: they are read once. */
export async function readImages(
  definition: Definition,
  { id: job, author, plan, signal }: Pick<JobRun, 'id' | 'author' | 'plan' | 'signal'>,
  deps: Parameters<typeof createAssets>[0] & { log: FastifyBaseLogger },
): Promise<JobImage[]> {
  const ids = [...new Set(imagesOf(definition))];
  if (ids.length === 0) return [];
  const assets = createAssets(deps);
  // A job has the rights of its author only, without those of their groups.
  const user = { username: author, groups: [] } as unknown as User;
  const refused = (failure: 'page' | 'heavy-images', reason: string) => {
    deps.log.warn({ job, reason }, 'images not taken');
    return new JobFailed(failure);
  };
  const found = [];
  let total = 0;
  for (const id of ids) {
    const asset = await assets
      .find(user, id)
      .catch(() => assets.findIn(user, plan.definition, id))
      .catch((error) => {
        throw error instanceof ApiFailure ? refused('page', 'NO_IMAGE') : error;
      });
    total += asset.size;
    if (total > MAX_COMPOSE_IMAGES_BYTES) throw refused('heavy-images', 'HEAVY_IMAGES');
    found.push({ id, ...asset });
  }
  const images: JobImage[] = [];
  for (const { id, type, size } of found) {
    signal.throwIfAborted();
    const bytes = Buffer.concat(await Array.fromAsync(assets.pieces(id, size)));
    images.push(
      type === 'application/json'
        ? { id, drawing: assetDrawingSchema.parse(JSON.parse(bytes.toString())) }
        : { id, type, bytes },
    );
  }
  return images;
}
