import { type NoticeDetail, type NoticeKind, type NoticeList, noticeDetailSchemas } from '@mapstudio/core';
import type { Kysely } from 'kysely';
import type { Database, Json } from '../database.ts';
import type { User } from '../identity.ts';

const SHOWN = 100;

export type NotificationTable = {
  id: string;
  person: string;
  kind: string;
  target: string | null;
  detail: Json<Record<string, string | number | boolean>>;
  created_at: Date;
  read_at: Date | null;
};

export type Notice = {
  [Kind in NoticeKind]: {
    id: string;
    person: string;
    kind: Kind;
    target: string | null;
    detail?: NoticeDetail[Kind];
    at: Date;
  };
}[NoticeKind];

/** In the transaction of what it tells. The screen writes the text from `kind`. */
export async function notify(db: Kysely<Database>, { detail = {}, at, ...notice }: Notice): Promise<void> {
  const kept = noticeDetailSchemas[notice.kind].parse(detail);
  await db
    .insertInto('notifications')
    .values({ ...notice, detail: JSON.stringify(kept), created_at: at })
    .execute();
}

export async function noticesOf(database: Kysely<Database>, { username }: User): Promise<NoticeList> {
  const rows = await database
    .selectFrom('notifications')
    .select(['id', 'kind', 'target', 'detail', 'created_at', 'read_at'])
    .where('person', '=', username)
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .limit(SHOWN)
    .execute();
  return {
    items: rows.map(({ created_at, read_at, ...row }) => ({
      ...row,
      createdAt: created_at.toISOString(),
      read: read_at !== null,
    })),
  };
}

/** Those of another person stay as they are, and nothing tells that they exist. */
export async function markRead(
  database: Kysely<Database>,
  { username }: User,
  ids: string[],
  at: Date,
): Promise<void> {
  await database
    .updateTable('notifications')
    .set({ read_at: at })
    .where('person', '=', username)
    .where('id', 'in', ids)
    .where('read_at', 'is', null)
    .execute();
}
