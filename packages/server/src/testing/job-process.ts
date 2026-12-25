// A process that makes the pages of a series, then stops in the middle of the eighth: to be killed.
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../database.ts';
import { createWorker } from '../jobs/worker.ts';
import { jobsFor } from './jobs.ts';

const { pool, database } = openDatabase(process.argv[2] ?? '');
const { jobs, grants } = jobsFor(database);
createWorker({
  jobs,
  lease: grants.lease,
  log: { info() {}, warn() {}, error() {} },
  tickMs: 50,
  kinds: {
    series: async ({ id, done, step }) => {
      for (let page = done + 1; page <= 7; page++) {
        await pool.query('insert into pages values ($1, $2, $3)', [randomUUID(), id, page]);
        await step(page, 'page');
      }
      return new Promise(() => {});
    },
  },
}).start();
