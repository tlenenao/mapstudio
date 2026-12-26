import { type NoticeDetail, type NoticeKind, type NoticeList, noticeDetailSchemas } from '@mapstudio/core';
import { type Kysely, sql } from 'kysely';
import type { Database, Json } from '../database.ts';
import type { User } from '../identity.ts';
import { boardOf } from '../jobs/store.ts';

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

export async function noticesOf(
  database: Kysely<Database>,
  { username }: User,
  now: Date,
): Promise<NoticeList> {
  const rows = await database
    .selectFrom('notifications as n')
    .leftJoin('jobs', (join) => join.onRef('jobs.id', '=', 'n.target').on('jobs.author', '=', username))
    // Only one that `GET /files/:id` would give.
    .leftJoin('files', (join) =>
      join
        .on(sql<boolean>`files.id = (jobs.result ->> 'file')::uuid`)
        .on('files.owner', '=', username)
        .on('files.sha256', 'is not', null)
        .on((on) => on.or([on('files.expires_at', 'is', null), on('files.expires_at', '>', now)]))
        .on(
          sql<boolean>`(files.definition_id is null or exists (select from definitions
            where id = files.definition_id and owner = ${username} and deleted_at is null))`,
        ),
    )
    .select(['n.id', 'n.kind', 'n.target', 'n.detail', 'n.created_at', 'n.read_at'])
    .select(['jobs.title', 'files.id as file', boardOf.as('series')])
    .where('n.person', '=', username)
    .orderBy('n.created_at', 'desc')
    .orderBy('n.id')
    .limit(SHOWN)
    .execute();
  return {
    items: rows.map(({ created_at, read_at, title, file, series, ...row }) => ({
      ...row,
      result: title === null ? null : { title, file, series },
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
