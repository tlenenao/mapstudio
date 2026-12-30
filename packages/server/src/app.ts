import fastifyStatic from '@fastify/static';
import type { AppConfig, AppSettings } from '@mapstudio/core';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Kysely } from 'kysely';
import { assetRoutes } from './assets/routes.ts';
import { createAssets } from './assets/store.ts';
import { assistantRoutes } from './assistant/routes.ts';
import { atlasKind } from './atlas/job.ts';
import { auditRoutes } from './audit.ts';
import { binRoutes } from './bin/routes.ts';
import { createBin } from './bin/store.ts';
import { catalogueRoutes } from './catalogue/routes.ts';
import { skinRoutes } from './catalogue/skins.ts';
import { createCatalogue } from './catalogue/store.ts';
import type { Config } from './config.ts';
import type { Database } from './database.ts';
import { definitionRoutes } from './definitions/routes.ts';
import { createStore, MAX_BYTES } from './definitions/store.ts';
import { release } from './exports/body.ts';
import { exportRoutes } from './exports/routes.ts';
import { ApiFailure, reasonOf } from './failure.ts';
import { createReaders } from './files/readers.ts';
import { fileRoutes } from './files/routes.ts';
import { createLayerReader } from './files/sources.ts';
import { createFiles } from './files/store.ts';
import { createIdentity } from './identity.ts';
import { eraseGrant } from './jobs/grants.ts';
import { createPrepare, jobRoutes } from './jobs/routes.ts';
import { createJobs, type Grants } from './jobs/store.ts';
import { createWorker, type JobKinds } from './jobs/worker.ts';
import { createJudge } from './maps/judge.ts';
import { createMapReader } from './maps/web-map.ts';
import { modelRoutes } from './models/routes.ts';
import { createModels } from './models/store.ts';
import { noticeRoutes } from './notifications/routes.ts';
import { createCounters } from './ops/counters.ts';
import { measureRoutes } from './ops/measures.ts';
import { opsRoutes } from './ops/routes.ts';
import { quotaRoutes } from './quotas/routes.ts';
import { createQuotas } from './quotas/store.ts';
import { createSecurity, serializers } from './security.ts';
import { seriesRoutes } from './series/routes.ts';
import { seriesKind } from './series/run.ts';
import { createSeries } from './series/store.ts';
import { styleRoutes } from './styles/routes.ts';
import { createStyles } from './styles/store.ts';
import { remember, transferRoutes } from './transfer.ts';

type Check = () => Promise<void>;

const TIMEOUT_MS = 2000;
// For each, the system holds up to 6 MB more, in the 300 MB of the service.
const DROPPED_AT_ONCE = 4;

async function withTimeout(check: Check): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('Dependency check timed out'), { code: 'TIMEOUT' })),
      TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([check(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

export type Dependencies = {
  ping: Check;
  render: Check;
  database: Kysely<Database>;
  config: Config;
  fetch: typeof fetch;
  now: () => Date;
  newId: () => string;
  /** What the long jobs make, in place of ours. */
  jobKinds?: JobKinds;
  /** The vault of their tokens. Without it, no long job. */
  grants?: Grants;
};

export function buildServer(dependencies: Dependencies, logger: object | false = false): FastifyInstance {
  const { config, now } = dependencies;
  const security = createSecurity(config);
  const app: FastifyInstance = Fastify({
    logger: logger && ({ ...logger, serializers } as FastifyServerOptions['logger'] & object),
    bodyLimit: MAX_BYTES,
    // Fastify removes the limit of Node on the time to receive a request.
    // 90 seconds in fact: Node only looks every 30.
    requestTimeout: 60_000,
    frameworkErrors: security.answerError,
    clientErrorHandler: security.answerClientError,
  });
  security.protect(app);
  // The body of a request refused before it is read is taken all the same: else, the client may not hear why.
  let dropping = 0;
  app.addHook('onSend', async ({ raw }, reply) => {
    if (raw.readableDidRead || raw.complete) return;
    // This one may not: its connection is closed.
    if (dropping >= DROPPED_AT_ONCE) return void reply.header('Connection', 'close');
    dropping++;
    raw.on('data', release).once('close', () => dropping--);
  });

  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    const stateOf = async (dependency: string, check: Check) => {
      try {
        await withTimeout(check);
        return 'ok';
      } catch (error) {
        request.log.warn({ dependency, reason: reasonOf(error) }, 'dependency down');
        return 'down';
      }
    };
    const [database, render] = await Promise.all([
      stateOf('database', dependencies.ping),
      stateOf('render', dependencies.render),
    ]);
    const status = database === 'ok' && render === 'ok' ? 'ok' : 'down';
    return reply.code(status === 'ok' ? 200 : 503).send({ status, database, render });
  });

  app.register(
    async (api) => {
      const portal = { ...config, fetch: dependencies.fetch, now };
      const readMap = createMapReader(portal);
      security.requireUser(api, createIdentity(portal), readMap, createLayerReader(portal), now);
      api.setNotFoundHandler(async () => {
        throw new ApiFailure('not-found');
      });
      api.get('/config', { config: { public: true } }, async (): Promise<AppConfig> => {
        return { portalUrl: config.portalUrl, clientId: config.clientId };
      });
      const catalogue = createCatalogue(dependencies);
      const { grants } = dependencies;
      const quotas = createQuotas(dependencies.database);
      const judge = createJudge(catalogue, config.deployment, now);
      const {
        jobKinds: kinds = grants
          ? {
              atlas: atlasKind({ ...dependencies, catalogue, quotas, judge, readMap, log: app.log }),
              series: seriesKind({ ...dependencies, catalogue, quotas, log: app.log }),
            }
          : {},
      } = dependencies;
      api.get('/settings', async ({ user, log }): Promise<AppSettings> => {
        const { trustedUrls, publicUrls, timeZone, deployment } = config;
        const assistant = config.assistant && {
          provider: config.assistant.provider === 'simulated' ? ('simulated' as const) : ('model' as const),
        };
        // Every opening of the application passes here: this person can be given the contents of another.
        await remember(dependencies.database, user);
        const offered = await catalogue.offered(log);
        const ownSkins = await catalogue.ownSkins(user, log);
        return {
          trustedUrls,
          publicUrls,
          timeZone,
          ...offered,
          ownSkins,
          ...deployment,
          rights: user.rights,
          assistant,
          jobs: !!grants && Object.keys(kinds).length > 0,
        };
      });
      const assets = createAssets({ ...dependencies, quotas });
      catalogueRoutes(api, catalogue, config.deployment, assets);
      skinRoutes(api, catalogue, dependencies.newId);
      const store = createStore(dependencies);
      definitionRoutes(api, store, judge);
      modelRoutes(api, createModels({ ...dependencies, store }), judge);
      styleRoutes(api, createStyles(dependencies));
      const counters = createCounters(dependencies, app.log);
      // The person of each export in progress. In memory: one process only (ADR-30).
      const running: string[] = [];
      api.register(exportRoutes(store, judge, dependencies, counters, running, quotas));
      api.register(assetRoutes(assets));
      measureRoutes(api, counters, dependencies);
      quotaRoutes(api, quotas, dependencies.now);
      opsRoutes(api, running, dependencies);
      if (config.assistant) assistantRoutes(api, config.assistant, dependencies);
      fileRoutes(api, createFiles(dependencies), store, createReaders(dependencies, catalogue));
      auditRoutes(api, dependencies.database);
      noticeRoutes(api, dependencies);
      binRoutes(api, createBin(dependencies));
      transferRoutes(api, dependencies, grants ? (trx, job) => grants.destroy(trx, job) : eraseGrant);
      const series = createSeries({ ...dependencies, quotas, catalogue, log: app.log });
      if (!grants) {
        seriesRoutes(api, series, null);
        const left = createJobs({ ...dependencies, destroy: eraseGrant });
        let retry: NodeJS.Timeout | undefined;
        let isClosing = false;
        // Until it is done: the tokens of these jobs must not stay in the database.
        const switchOff = async () => {
          try {
            const count = await left.switchOff();
            if (count > 0) app.log.warn({ jobs: count }, 'jobs stopped: JOBS_KEY is no longer set');
          } catch (error) {
            app.log.error({ reason: reasonOf(error) }, 'jobs not stopped: JOBS_KEY is no longer set');
            if (!isClosing) retry = setTimeout(switchOff, 60_000);
          }
        };
        app.addHook('onListen', switchOff);
        app.addHook('preClose', async () => {
          isClosing = true;
          clearTimeout(retry);
        });
        return jobRoutes(api, null);
      }
      const jobs = createJobs({ ...dependencies, destroy: (trx, job) => grants.destroy(trx, job) });
      const worker = createWorker({ jobs, lease: grants.lease, log: app.log, kinds });
      app.addHook('onListen', async () => worker.start());
      app.addHook('preClose', () => worker.stop());
      seriesRoutes(api, series, createPrepare({ jobs, grants }));
      jobRoutes(api, { jobs, grants, worker, kinds, store, judge, series });
    },
    { prefix: '/api' },
  );

  // One route for each file of the build, so that any other address is one of the application.
  // Sent in Brotli or gzip when the build wrote them (packages/app/compress.ts), but not under their own address.
  app.register(fastifyStatic, {
    root: config.appDir,
    wildcard: false,
    preCompressed: true,
    globIgnore: ['**/*.{br,gz}'],
  });
  const notFound = async () => {
    throw new ApiFailure('not-found');
  };
  app.setNotFoundHandler(async (request, reply) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return notFound();
    // The page to print belongs to the renderer. Whatever its case: the router of the page may ignore it.
    // A compressed file is no address of the application either, nor a file of the maps that is missing.
    // A malformed address never comes here: the router refuses it.
    const [path = ''] = request.url.split('?');
    if (/^\/(render|sdk|glyphs)(\/|$)|\.(br|gz)$/i.test(decodeURI(path))) return notFound();
    return reply.sendFile('index.html');
  });
  return app;
}
