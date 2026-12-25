import { globSync } from 'node:fs';
import { basename } from 'node:path';
import { measuresRequestSchema } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import type { Dependencies } from '../app.ts';
import { parse } from '../failure.ts';
import type { Counters } from './counters.ts';

// 50 measures and 10 errors take 7 KB.
const MAX_BODY_BYTES = 16 * 1024;
// For everyone. The rest is only counted.
const LINES_PER_HOUR = 100;

/** What browsers tell of their speed and of their errors. The person is checked, then forgotten. */
export function measureRoutes(
  app: FastifyInstance,
  counters: Counters,
  { config, now }: Pick<Dependencies, 'config' | 'now'>,
): void {
  // Those of the build: any other name could be a word that someone wrote.
  const files = new Set(globSync('assets/*.js', { cwd: config.appDir }).map((path) => basename(path)));
  let hour = 0;
  let lines = 0;

  app.post('/measures', { bodyLimit: MAX_BODY_BYTES }, async ({ body, log }, reply) => {
    const { measures, errors } = parse(measuresRequestSchema, body);
    const current = Math.floor(now().getTime() / 3_600_000);
    if (current !== hour) [hour, lines] = [current, 0];
    for (const { screen, file, line, column } of errors)
      if (++lines <= LINES_PER_HOUR)
        log.warn({ screen, file: file && files.has(file) ? file : null, line, column }, 'browser error');
    await counters.addAll([...errors.map(({ screen }) => ({ name: `error-${screen}` })), ...measures]);
    return reply.code(204).send();
  });
}
