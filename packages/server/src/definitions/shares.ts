import { pointerOf, type Share } from '@mapstudio/core';
import type { Kysely, Transaction } from 'kysely';
import { audit } from '../audit.ts';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { Person } from './access.ts';

export type SharesTable = { definition_id: string; group_id: string; can_edit: boolean; created_at: Date };

export async function sharesOf(db: Kysely<Database>, id: string): Promise<Share[]> {
  const rows = await db
    .selectFrom('definition_shares')
    .select(['group_id', 'can_edit'])
    .where('definition_id', '=', id)
    .orderBy('created_at')
    .orderBy('group_id')
    .execute();
  return rows.map(({ group_id, can_edit }) => ({ group: group_id, canEdit: can_edit }));
}

/** To call with the row of the infographic held. Without its lines in the audit, nothing changes. */
export async function replaceShares(
  trx: Transaction<Database>,
  { username: actor, groups }: Person,
  id: string,
  shares: readonly Share[],
  at: Date,
): Promise<Share[]> {
  const before = new Map((await sharesOf(trx, id)).map(({ group, canEdit }) => [group, canEdit]));
  // With a group that the person left, a share may stay or be lowered: they gave it when they were in.
  const stranger = shares.findIndex(({ group, canEdit }) => {
    const had = before.get(group);
    return !groups.includes(group) && (had === undefined || (canEdit && !had));
  });
  if (stranger >= 0) throw new ApiFailure('invalid', { path: pointerOf(['shares', stranger, 'group']) });
  let removed = trx.deleteFrom('definition_shares').where('definition_id', '=', id);
  if (shares.length > 0)
    removed = removed.where(
      'group_id',
      'not in',
      shares.map(({ group }) => group),
    );
  await removed.execute();
  if (shares.length > 0)
    await trx
      .insertInto('definition_shares')
      .values(
        shares.map(({ group, canEdit }) => ({
          ...{ definition_id: id, group_id: group, can_edit: canEdit, created_at: at },
        })),
      )
      .onConflict((conflict) =>
        conflict
          .columns(['definition_id', 'group_id'])
          .doUpdateSet(({ ref }) => ({ can_edit: ref('excluded.can_edit') })),
      )
      .execute();
  // One line for each share that moved. A right that changes is told as a share, with the new right.
  const line = { at, actor, target: id };
  const after = new Set(shares.map(({ group }) => group));
  for (const group of before.keys())
    if (!after.has(group)) await audit(trx, { ...line, action: 'unshare', detail: { group } });
  for (const { group, canEdit } of shares)
    if (before.get(group) !== canEdit)
      await audit(trx, { ...line, action: 'share', detail: { group, canEdit } });
  return sharesOf(trx, id);
}
