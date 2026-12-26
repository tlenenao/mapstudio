import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type AppSettings,
  type ComposeImage,
  type ComposeMaps,
  type ComposeRequest,
  type ComposeResponse,
  composeRequestSchema,
  composeResponseSchema,
  type DataResult,
  type Definition,
  type Entity,
  type FrozenLayout,
  type Indicator,
  type JobFailure,
  type PageTheme,
  SKINS,
  type Skin,
  themeOf,
} from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import type { createCatalogue } from '../catalogue/store.ts';
import type { Config } from '../config.ts';
import { ApiFailure } from '../failure.ts';
import { bodyOf } from './body.ts';
import { BlockFailed, readFigures, refsOf } from './data.ts';
import { notedLease } from './lease.ts';
import { JobFailed } from './store.ts';
import type { JobRun } from './worker.ts';

export type MakeDeps = {
  catalogue: Pick<ReturnType<typeof createCatalogue>, 'offered' | 'read'>;
  config: Pick<Config, 'portalUrl' | 'trustedUrls' | 'timeZone' | 'renderUrl' | 'deployment'>;
  fetch: typeof fetch;
  now: () => Date;
  log: FastifyBaseLogger;
  /** Between two tries, while the renderer has no place. */
  waitMs?: number;
  /** Holds a request until its turn comes: the renderer has not begun to work on it. */
  inTurn?: <T>(ask: () => Promise<T>) => Promise<T>;
};
export type Made = Omit<ComposeResponse, 'definition'> & {
  definition: Definition;
  /** By block, its first indicator: aggregated and masked, as the page shows it. */
  results: Record<string, DataResult>;
};

// The renderer gives itself 20 seconds, once an A3 page, 60 seconds at most, has left its place.
const TIMEOUT_MS = 90_000;
// Its places are those of the exports: 5 minutes of them at most.
const TRIES = 150;
// As the editor does for a skin that is gone.
const FALLBACK = 'editorial@1';

/**
 * An accepted answer of the renderer, waited for while it has no place. `init`: made again for each try, as a stream is
 * read only once. `told`: the failure that a status stands for.
 */
export async function askRenderer(
  path: string,
  init: () => RequestInit,
  signal: AbortSignal,
  {
    fetch,
    config,
    waitMs = 2000,
    inTurn = (ask) => ask(),
  }: Pick<MakeDeps, 'fetch' | 'waitMs' | 'inTurn'> & { config: Pick<Config, 'renderUrl'> },
  told: Partial<Record<number, JobFailure>> = {},
): Promise<Response> {
  for (let left = TRIES; left > 0; left--) {
    const response = await inTurn(async () => {
      signal.throwIfAborted();
      return fetch(new URL(path, config.renderUrl), {
        ...{ method: 'POST', redirect: 'error', ...init() },
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
    }).catch(() => null);
    signal.throwIfAborted();
    if (response?.ok) return response;
    await response?.body?.cancel();
    if (response?.status !== 503) throw new JobFailed(told[response?.status ?? 0] ?? 'render');
    await sleep(waitMs, undefined, { signal });
  }
  throw new JobFailed('render');
}
/** An image of the page, read already. */
export type JobImage =
  | { id: string; type: 'image/png' | 'image/jpeg'; bytes: Uint8Array }
  | Extract<ComposeImage, { drawing: unknown }>;

async function composed(
  request: ComposeRequest,
  images: readonly JobImage[],
  signal: AbortSignal,
  deps: MakeDeps,
) {
  const files = new Map<string, Uint8Array>();
  const written = images.map((image) => {
    if ('drawing' in image) return image;
    const { bytes, ...rest } = image;
    const base64 = randomUUID();
    files.set(base64, bytes);
    return { ...rest, base64 };
  });
  const init = bodyOf({ ...request, ...(written.length > 0 && { images: written }) }, files);
  const response = await askRenderer('/compose', init, signal, deps);
  const { success, data } = composeResponseSchema.safeParse(await response.json().catch(() => null));
  signal.throwIfAborted();
  if (!success) throw new JobFailed('render');
  return data;
}

/** That of the page, with a skin of the organisation or of a person as well. */
async function themeIn(
  { parameters: { theme } }: Definition,
  { catalogue, log }: Pick<MakeDeps, 'catalogue' | 'log'>,
): Promise<PageTheme> {
  const known = themeOf(theme, SKINS);
  if (known) return known;
  const [id = '', version] = theme.split('@');
  const entry = await catalogue.read('skin', id, Number(version), log).catch((error) => {
    if (error instanceof ApiFailure) return null;
    throw error;
  });
  return (
    (entry?.content && themeOf(theme, [entry.content as Skin])) ?? (themeOf(FALLBACK, SKINS) as PageTheme)
  );
}

/** By reference, those that the blocks name. One that is missing is left out: its block will fail. */
export async function indicatorsOf(
  definition: Definition,
  { catalogue, log }: Pick<MakeDeps, 'catalogue' | 'log'>,
): Promise<Map<string, Indicator>> {
  const indicators = new Map<string, Indicator>();
  for (const ref of refsOf(definition)) {
    const [id = '', version] = ref.split('@');
    const entry = await catalogue.read('indicator', id, Number(version), log).catch((error) => {
      if (error instanceof ApiFailure) return null;
      throw error;
    });
    if (entry?.content) indicators.set(ref, entry.content as Indicator);
  }
  return indicators;
}

/**
 * A page made without a browser, with the token of the job. Nothing leaves for the renderer but the definition and the
 * figures that the page shows. No partial page: a block that fails stops it, and names itself.
 */
export async function makePage(
  {
    definition,
    layout,
    run,
    images = [],
    mapsOf,
    isList,
  }: {
    definition: Definition;
    layout: FrozenLayout | null;
    run: JobRun;
    images?: readonly JobImage[];
    /** Of a page with maps: what each shows by itself, and the place of the entity. */
    mapsOf?: (entity: Entity) => Promise<ComposeMaps>;
    isList?: boolean;
  },
  deps: MakeDeps,
): Promise<Made> {
  const { catalogue, config, log } = deps;
  const { signal } = run;
  const now = deps.now();
  const { lease, reasonOf } = notedLease(run.lease);
  try {
    await run.step(run.done, 'data');
    const { zonings, projection, licences, defaultLicence } = config.deployment;
    // Of the whole catalogue: a page alone does not say what its layers protect.
    const { thresholds, subjects } = await catalogue.offered(log);
    const settings: Pick<AppSettings, 'zonings' | 'projection' | 'thresholds' | 'timeZone'> = {
      ...{ zonings, projection, thresholds, timeZone: config.timeZone },
    };
    const indicators = await indicatorsOf(definition, deps);
    signal.throwIfAborted();
    const trustedUrls = [config.portalUrl, ...config.trustedUrls];
    const { results, entityName } = await readFigures(definition, {
      ...{ lease, trustedUrls, settings, indicators, now, signal },
    });

    const { entity } = definition.parameters;
    if (mapsOf) await run.step(run.done, 'maps');
    const maps = mapsOf && entity ? await mapsOf(entity) : undefined;

    await run.step(run.done, 'page');
    const request = composeRequestSchema.parse({
      ...{ definition, layout, results, timeZone: config.timeZone, isList, maps },
      theme: await themeIn(definition, deps),
      metadata: { author: run.author, date: now.toISOString(), revision: run.plan.revision },
      about: {
        indicators: [...indicators].map(([ref, { name, definition, sentence, dimensions }]) => ({
          ...{ ref, name, definition, sentence },
          dimensions: dimensions.map(({ id, zoning }) => ({ id, zoning })),
        })),
        subjects: subjects.map(({ id, name }) => ({ id, name })),
        ...{ entityName, licences, defaultLicence },
      },
    });
    const answer = await composed(request, images, signal, deps);
    return { ...answer, results: Object.fromEntries(results.map(({ block, result }) => [block, result])) };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof BlockFailed)
      log.warn({ job: run.id, block: error.block, reason: error.code }, 'page not made');
    throw reasonOf(error);
  }
}
