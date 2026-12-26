import { createHash, type KeyObject, randomBytes, timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { JobFailure } from '@mapstudio/core';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { Database } from '../database.ts';
import { createIdentity } from '../identity.ts';
import { seal, unseal } from './cipher.ts';
import { type Authorisation, type Grants, JobFailed, type Lease, LIMIT_MS, PREPARED_MS } from './store.ts';

export type JobGrantsTable = {
  job_id: string;
  cookie_hash: Buffer;
  state_hash: Buffer | null;
  secret: Buffer | null;
  expires_at: Date;
};

const MINUTE = 60_000;
// The two hours of a job, and a margin.
const ASKED_MINUTES = 130;
const EARLY_MS = 5 * MINUTE;
const TIMEOUT_MS = 10_000;
// Of the Portal. Beyond, the job fails.
const OUTAGE_MS = 20 * MINUTE;
const RETRY_MS = [1000, 3000, 10_000];
const LAST_RETRY_MS = 30_000;

const tokensSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  // Anything but a number: not told.
  refresh_token_expires_in: z.number().optional().catch(undefined),
});
type Tokens = z.infer<typeof tokensSchema>;
type Held = { token: string; renewAt: number; expiresAt: number };
/** The Portal said no. Any other error may pass. */
class Refused extends Error {}

const hash = (text: string) => createHash('sha256').update(text).digest();
const randomText = () => randomBytes(32).toString('base64url');

export const eraseGrant: Grants['destroy'] = async (trx, job) => {
  await trx.deleteFrom('job_grants').where('job_id', '=', job).execute();
};

/**
 * The vault of the tokens of the jobs. A refresh token is only written closed, an access token never.
 * Nothing is revoked at the Portal (ADR-70): it is not known whether that would end the session of the browser.
 */
export function createGrants({
  database,
  portalUrl,
  clientId,
  publicUrl,
  key,
  fetch,
  now,
  wait = (ms) => sleep(ms, undefined, { ref: false }),
}: {
  database: Kysely<Database>;
  portalUrl: string;
  clientId: string;
  /** Of this service, as browsers see it. */
  publicUrl: string;
  key: KeyObject;
  fetch: typeof globalThis.fetch;
  now: () => Date;
  wait?: (ms: number) => Promise<unknown>;
}): Grants {
  const endpoint = `${portalUrl}/sharing/rest/oauth2`;
  const redirectUri = `${publicUrl}/api/jobs/return`;
  const identify = createIdentity({ portalUrl, fetch, now, adminGroupId: null, dataGroupId: null });
  // ponytail: in memory, and one renewal at a time in this process only (ADR-30). In the database if there are two.
  const held = new Map<string, Held>();
  const renewing = new Map<string, Promise<Held>>();

  /** Its errors never hold what the Portal answered. */
  async function askTokens(params: Record<string, string>): Promise<Tokens> {
    const response = await fetch(`${endpoint}/token`, {
      method: 'POST',
      body: new URLSearchParams({ f: 'json', client_id: clientId, ...params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    if (response.status >= 500 || response.status === 429) {
      await response.body?.cancel();
      throw new Error('portal unavailable');
    }
    const body = await response.json().catch(() => null);
    const error = body?.error;
    if (error)
      throw error.code >= 500 || error.code === 429 ? new Error('portal unavailable') : new Refused();
    const tokens = tokensSchema.safeParse(body);
    // Without an error of the Portal, a proxy answered: not a refusal, whatever the status.
    if (!tokens.success) throw new Error('unexpected answer');
    return tokens.data;
  }
  // Called at the reception, and only once: the clock of the Portal does not count.
  function heldOf({ access_token: token, expires_in }: Tokens): Held {
    const [at, lifetime] = [now().getTime(), expires_in * 1000];
    return { token, expiresAt: at + lifetime, renewAt: at + lifetime - Math.min(EARLY_MS, lifetime / 2) };
  }

  /** Goes on while the Portal is down. Read again each time: once the job is over, its token is gone. */
  async function renew(job: string): Promise<Held> {
    const start = now().getTime();
    let received: { fresh: Held; refreshToken: string; author: string } | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        if (!received) {
          const row = await database
            .selectFrom('job_grants')
            .innerJoin('jobs', 'jobs.id', 'job_grants.job_id')
            .select(['secret', 'author'])
            .where('job_id', '=', job)
            .where('state_hash', 'is', null)
            .executeTakeFirst();
          if (!row?.secret) throw new JobFailed('session');
          const { author } = row;
          let former: string;
          try {
            former = unseal(key, { job, author }, row.secret);
          } catch {
            throw new JobFailed('session');
          }
          const tokens = await askTokens({ grant_type: 'refresh_token', refresh_token: former });
          received = { fresh: heldOf(tokens), refreshToken: tokens.refresh_token ?? former, author };
        }
        const { fresh, refreshToken, author } = received;
        const secret = seal(key, { job, author }, refreshToken);
        // Written before it is used: the Portal may already refuse the former one.
        await database.transaction().execute(async (trx) => {
          const written = await trx
            .updateTable('job_grants')
            .set({ secret })
            .where('job_id', '=', job)
            .returning('job_id')
            .executeTakeFirst();
          if (!written) throw new JobFailed('session');
          // The row is locked: if the job ends now, `destroy` comes after this.
          held.set(job, fresh);
        });
        // The database was down for longer than its life.
        if (now().getTime() >= fresh.expiresAt) {
          received = null;
          throw new Error('token over');
        }
        return fresh;
      } catch (error) {
        if (error instanceof Refused || error instanceof JobFailed || now().getTime() - start >= OUTAGE_MS) {
          held.delete(job);
          throw new JobFailed('session');
        }
        await wait(RETRY_MS[attempt] ?? LAST_RETRY_MS);
      }
    }
  }
  function renewOnce(job: string): Promise<Held> {
    const running = renewing.get(job);
    if (running) return running;
    const renewal = renew(job).finally(() => renewing.delete(job));
    renewing.set(job, renewal);
    return renewal;
  }
  async function freshToken(job: string): Promise<Held> {
    const known = held.get(job);
    const at = now().getTime();
    if (known && at < known.renewAt) return known;
    const renewal = renewOnce(job);
    // Nobody waits while the former one still works, a minute more at least. After a refusal it is no longer held.
    if (!known || at >= known.expiresAt - MINUTE) return renewal;
    renewal.catch(() => {});
    return known;
  }

  /** Those of a job that waits for its authorisation. */
  const waiting = (db = database) =>
    db
      .selectFrom('job_grants')
      .innerJoin('jobs', 'jobs.id', 'job_grants.job_id')
      .select(['job_id', 'author', 'cookie_hash'])
      .where('jobs.state', '=', 'prepared')
      .where('expires_at', '>=', now());
  const isOwn = (cookie: string | undefined, expected: Buffer) =>
    cookie !== undefined && timingSafeEqual(hash(cookie), expected);

  return {
    async prepare(trx, job) {
      const cookie = randomText();
      await trx
        .insertInto('job_grants')
        .values({
          ...{ job_id: job, cookie_hash: hash(cookie), state_hash: null, secret: null },
          expires_at: new Date(now().getTime() + PREPARED_MS),
        })
        .execute();
      return { cookie };
    },

    async begin(job, cookie) {
      const [state, verifier] = [randomText(), randomText()];
      const isOpen = await database.transaction().execute(async (trx) => {
        // Locked: queued meanwhile, its token must not be written over.
        const row = await waiting(trx).where('job_id', '=', job).forUpdate('jobs').executeTakeFirst();
        if (!row || !isOwn(cookie, row.cookie_hash)) return false;
        // Asked twice: only the last one can come back.
        await trx
          .updateTable('job_grants')
          .set({ state_hash: hash(state), secret: seal(key, { job, author: row.author }, verifier) })
          .where('job_id', '=', job)
          .execute();
        return true;
      });
      if (!isOpen) return null;
      const address = new URL(`${endpoint}/authorize`);
      address.search = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        state,
        code_challenge: hash(verifier).toString('base64url'),
        code_challenge_method: 'S256',
        expiration: String(ASKED_MINUTES),
      }).toString();
      return address.href;
    },

    async finish({ state, code }, cookieFor, jobs) {
      if (!state) return null;
      const state_hash = hash(state);
      const row = await waiting().select('secret').where('state_hash', '=', state_hash).executeTakeFirst();
      // Before the state is used: another browser must not spoil that of the author.
      if (!row?.secret || !isOwn(cookieFor(row.job_id), row.cookie_hash)) return null;
      const { job_id: job, author, secret } = row;
      const used = await database
        .updateTable('job_grants')
        .set({ state_hash: null, secret: null })
        .where('state_hash', '=', state_hash)
        .returning('job_id')
        .executeTakeFirst();
      if (!used) return null;
      const fail = async (failure: Extract<Authorisation['outcome'], JobFailure>): Promise<Authorisation> => {
        await jobs.end(job, { state: 'failed', failure }, { state: 'prepared' });
        return { job, outcome: failure };
      };
      if (!code) return fail('not-authorised');

      let tokens: Tokens;
      let username: string | undefined;
      try {
        const code_verifier = unseal(key, { job, author }, secret);
        const params = { grant_type: 'authorization_code', code, code_verifier, redirect_uri: redirectUri };
        tokens = await askTokens(params);
        username = (await identify(tokens.access_token))?.username;
      } catch (error) {
        // The job still waits: its author may open the link again.
        return error instanceof Refused ? fail('not-authorised') : { job, outcome: 'unavailable' };
      }
      if (username === undefined) return fail('not-authorised');
      if (username !== author) return fail('other-person');
      const { refresh_token: refreshToken, refresh_token_expires_in: seconds = 0 } = tokens;
      // Not told: nothing proves that it is enough.
      if (!refreshToken || seconds * 1000 < LIMIT_MS) return fail('too-short');
      const isQueued = await database.transaction().execute(async (trx) => {
        // First: `end` locks the job, then its grant.
        if (!(await jobs.queue(trx, job))) return false;
        await trx
          .updateTable('job_grants')
          .set({ secret: seal(key, { job, author }, refreshToken), state_hash: null })
          .where('job_id', '=', job)
          .execute();
        return true;
      });
      // The first token is dropped, and a new one asked for: nothing here to erase if the job is cancelled now.
      return isQueued ? { job, outcome: 'granted' } : null;
    },

    async lease(job): Promise<Lease> {
      // Each run reads the database again: the job may have been given to another person. After the renewal that a former
      // run asked for: joined, it would give the token of that run.
      await renewing.get(job)?.catch(() => {});
      held.delete(job);
      const only = ({ token }: Held) => ({ token });
      return {
        freshToken: async () => only(await freshToken(job)),
        async refresh(rejected) {
          const known = held.get(job);
          // Already renewed by another caller.
          if (rejected !== undefined && known && known.token !== rejected) return only(await freshToken(job));
          return only(await renewOnce(job));
        },
      };
    },

    async destroy(trx, job) {
      await eraseGrant(trx, job);
      held.delete(job);
    },
  };
}
