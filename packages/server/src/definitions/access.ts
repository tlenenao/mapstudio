import type { Access } from '@mapstudio/core';
import { type Kysely, type RawBuilder, sql } from 'kysely';
import type { Database } from '../database.ts';
import type { User } from '../identity.ts';

export type Person = Pick<User, 'username' | 'groups'>;

/** The shares of the row of `definitions` with a group of this person. */
const sharesFor = ({ groups }: Person): RawBuilder<unknown> =>
  sql`definition_shares where definition_id = definitions.id and group_id = any(${groups}::text[])`;

/** Of the rows that this person reaches. */
export const accessIn = (person: Person): RawBuilder<Access> =>
  sql<Access>`case when definitions.owner = ${person.username} then 'own'
    when (select bool_or(can_edit) from ${sharesFor(person)}) then 'edit' else 'read' end`;

/** Those of the person, or those of the others that are shared with them. */
export const inScope = (person: Person, scope: 'mine' | 'shared'): RawBuilder<boolean> =>
  scope === 'mine'
    ? sql<boolean>`definitions.owner = ${person.username}`
    : sql<boolean>`definitions.owner <> ${person.username} and exists (select from ${sharesFor(person)})`;

/**
 * The only way to an infographic: what this person cannot reach does not exist. Never one of the bin. The rights are
 * read each time: a share withdrawn counts at once, a group left once `createIdentity` has forgotten it.
 */
export function reachable(
  db: Kysely<Database>,
  person: Person,
  id: string | RawBuilder<string>,
  access: Access,
) {
  const shared = sql<boolean>`exists (select from ${sharesFor(person)} and (${access === 'read'} or can_edit))`;
  return db
    .selectFrom('definitions')
    .where('definitions.id', '=', id)
    .where('definitions.deleted_at', 'is', null)
    .where((where) => {
      const owned = where('definitions.owner', '=', person.username);
      return access === 'own' ? owned : where.or([owned, shared]);
    });
}

/** Null: not reached at all. */
export async function accessOf(db: Kysely<Database>, person: Person, id: string): Promise<Access | null> {
  const row = await reachable(db, person, id, 'read')
    .select(accessIn(person).as('access'))
    .executeTakeFirst();
  return row?.access ?? null;
}
