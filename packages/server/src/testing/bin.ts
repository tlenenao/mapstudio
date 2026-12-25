import { randomUUID } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import type { Database } from '../database.ts';

/** Its identifier. */
export async function addEdition(
  database: Kysely<Database>,
  definitionId: string,
  definition: unknown,
  results: unknown = {},
): Promise<string> {
  const id = randomUUID();
  await sql`insert into editions (id, definition_id, revision, name, author, definition, results, sources, created_at)
    values (${id}, ${definitionId}, 1, 'E', 'amber', ${JSON.stringify(definition)},
      ${JSON.stringify(results)}, '{}', now())`.execute(database);
  return id;
}
