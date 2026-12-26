import {
  type CatalogueContent,
  type CatalogueKind,
  catalogueContentSchemas,
  catalogueKindSchema,
  type Indicator,
  idSchema,
  OWN_SKIN,
  pointerOf,
  publishRequestSchema,
  type Right,
  retireRequestSchema,
  SKINS,
  type Skin,
  signaturesToReview,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createAssets } from '../assets/store.ts';
import type { Deployment } from '../deployment.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { createCatalogue } from './store.ts';

const NEEDED: Record<CatalogueKind, Right> = {
  subject: 'indicators',
  indicator: 'indicators',
  skin: 'settings',
  'layer-policy': 'settings',
};
const kindSchema = z.object({ kind: catalogueKindSchema });
const entrySchema = kindSchema.extend({ id: idSchema });
const versionSchema = entrySchema.extend({
  version: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .transform(Number),
});
const readSchema = z.strictObject({ published: z.literal('true').optional() });
const kindOf = (request: FastifyRequest) => parse(kindSchema, request.params, 'not-found').kind;

type Path = readonly PropertyKey[];
const invalid = (path: Path) => new ApiFailure('invalid', { path: pointerOf(path) });

/** Each mention of a zoning by an indicator, with its place. */
const zoningsOf = ({ entityFields, dimensions, references }: Indicator): [string | null, Path][] => [
  ...Object.keys(entityFields).map((level): [string, Path] => [level, ['entityFields', level]]),
  ...dimensions.map(({ zoning }, i): [string | null, Path] => [zoning, ['dimensions', i, 'zoning']]),
  ...references.map(({ level }, i): [string | null, Path] => [level, ['references', i, 'level']]),
];

export function catalogueRoutes(
  app: FastifyInstance,
  catalogue: ReturnType<typeof createCatalogue>,
  { zonings }: Deployment,
  assets: Pick<ReturnType<typeof createAssets>, 'find'>,
): void {
  /** The path of what a publication may not hold, though it can be read. */
  function problemOf(kind: CatalogueKind, content: CatalogueContent[CatalogueKind]): Path | undefined {
    // The application has its own ones, under the same references.
    if (kind === 'skin')
      return content.id.startsWith(OWN_SKIN) || SKINS.some(({ id }) => id === content.id)
        ? ['id']
        : undefined;
    if (kind !== 'indicator') return;
    const indicator = content as Indicator;
    // Null in a file written before the subjects.
    if (indicator.subject === null) return ['subject'];
    return zoningsOf(indicator).find(
      ([level]) => level !== null && !zonings.some(({ id }) => id === level),
    )?.[1];
  }

  // Before the body is read.
  const onRequest = async (request: FastifyRequest) => {
    if (!request.user.rights.includes(NEEDED[kindOf(request)])) throw new ApiFailure('forbidden');
  };

  // What the person in charge of the data allowed, and an indicator has changed since.
  app.get(
    '/signatures',
    {
      onRequest: async ({ user }) => {
        if (!user.rights.includes('settings')) throw new ApiFailure('forbidden');
      },
    },
    async ({ log }) => {
      const { policies, indicators } = await catalogue.protection(new Set(), log);
      return { items: signaturesToReview(policies, indicators) };
    },
  );
  app.get('/catalogue/:kind', async (request) => ({
    items: await catalogue.list(kindOf(request), request.log),
  }));
  app.get('/catalogue/:kind/:id/:version', async (request) => {
    const { kind, id, version } = parse(versionSchema, request.params, 'not-found');
    const asPublished = parse(readSchema, request.query).published !== undefined;
    // Nobody else needs it, and a page drawn with it would show what is hidden since.
    if (asPublished && !request.user.rights.includes(NEEDED[kind])) throw new ApiFailure('forbidden');
    const entry = await catalogue.read(kind, id, version, request.log, asPublished);
    return catalogue.withoutName(request.user, entry);
  });
  app.post('/catalogue/:kind', { onRequest }, async (request) => {
    const kind = kindOf(request);
    const result = publishRequestSchema<z.ZodType<CatalogueContent[CatalogueKind]>>(
      catalogueContentSchemas[kind],
    ).safeParse(request.body);
    // Only the path of the first problem: the messages of Zod may repeat a text.
    if (!result.success) throw invalid(result.error.issues[0]?.path ?? []);
    const { base, content } = result.data;
    // Never over the entry of another identifier.
    if (base && base.id !== content.id) throw invalid(['content', 'id']);
    const version = (base?.version ?? 0) + 1;
    const problem = content.version === version ? problemOf(kind, content) : ['version'];
    if (problem) throw invalid(['content', ...problem]);
    const { logo } = content as Partial<Skin>;
    // It opens to everyone: only an image of this person, or one that a skin already shows.
    if (kind === 'skin' && logo)
      await assets.find(request.user, logo).catch((error) => {
        throw error instanceof ApiFailure ? invalid(['content', 'logo']) : error;
      });
    return { version, retired: await catalogue.publish(request.user, kind, base?.version ?? null, content) };
  });
  app.post('/catalogue/:kind/:id/retire', { onRequest }, async (request) => {
    const { kind, id } = parse(entrySchema, request.params, 'not-found');
    const { base, retired } = parse(retireRequestSchema, request.body);
    await catalogue.retire(kind, id, base, retired);
    return { version: base, retired };
  });
}
