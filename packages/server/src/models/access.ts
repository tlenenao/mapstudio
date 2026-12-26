import { type Kysely, sql } from 'kysely';
import type { Database } from '../database.ts';
import type { Person } from '../definitions/access.ts';

/** The models that this person can use. The only way to one: any other does not exist. Never one of the bin. */
export const readableModels = (db: Kysely<Database>, { username, groups }: Person) =>
  db
    .selectFrom('models')
    .where('models.deleted_at', 'is', null)
    .where(
      sql<boolean>`(models.owner = ${username} or models.scope = 'organisation'
        or models.group_id = any(${groups}::text[]))`,
    );
export const readable = (db: Kysely<Database>, person: Person, id: string) =>
  readableModels(db, person).where('models.id', '=', id);
