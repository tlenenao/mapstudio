import { randomUUID } from 'node:crypto';
import type { JobPlan } from '@mapstudio/core';
import type { Kysely } from 'kysely';
import type { Database } from '../database.ts';
import { createJobs, type Grants } from '../jobs/store.ts';

export const seriesOf = (definition: string, count = 20): JobPlan => ({
  ...{ kind: 'series', definition, revision: 1, prints: [] },
  entities: Array.from({ length: count }, (_, i) => ({
    ...{ entity: { level: 'zone', code: `Z${i + 1}` }, name: `Zone ${i + 1}`, extent: null },
  })),
});

/** In place of the vault. `destroyed`: the jobs whose token is gone. */
export function fakeGrants() {
  const destroyed: string[] = [];
  const grants = {
    destroyed,
    prepare: async () => ({ cookie: 'cookie' }),
    begin: async () => null,
    finish: async () => null,
    lease: async () => ({
      freshToken: async () => ({ token: 'token-of-the-job' }),
      refresh: async () => ({ token: 'token-of-the-job' }),
    }),
    destroy: async (_: unknown, job: string) => {
      destroyed.push(job);
    },
  };
  return grants satisfies Grants;
}

export function jobsFor(database: Kysely<Database>, now = () => new Date()) {
  const grants = fakeGrants();
  const jobs = createJobs({ database, now, newId: randomUUID, destroy: grants.destroy });
  return {
    grants,
    jobs,
    /** A job already authorised. */
    async queued(author: string, plan = seriesOf(randomUUID())): Promise<string> {
      const { id } = await jobs.create(author, plan, 'Titre', grants.prepare);
      await jobs.queue(database, id);
      return id;
    },
  };
}
