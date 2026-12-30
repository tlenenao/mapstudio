import type {
  ApiErrorCode,
  CatalogueKind,
  Definition,
  ExportOutput,
  FormatId,
  FrozenLayout,
  JsonPatch,
  QuotaKind,
} from '@mapstudio/core';
import { type ColumnType, Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { AuditTable } from './audit.ts';
import type { SharesTable } from './definitions/shares.ts';
import type { EditionTables } from './editions/store.ts';
import type { FileTables } from './files/store.ts';
import type { JobGrantsTable } from './jobs/grants.ts';
import type { JobsTable } from './jobs/store.ts';
import type { ModelTables } from './models/store.ts';
import type { NotificationTable } from './notifications/store.ts';
import type { SeriesTables } from './series/store.ts';

// Read as it was stored, perhaps by another version of the service: to be parsed before use.
// Written as text: the driver would turn a list into an array of PostgreSQL.
export type Json<T> = ColumnType<T, string, string>;

export type AssetType = 'image/png' | 'image/jpeg' | 'application/json';

export type Database = {
  definitions: {
    id: string;
    owner: string;
    revision: number;
    title: string;
    format: FormatId;
    definition: Json<unknown>;
    layout: ColumnType<FrozenLayout | null, string | null, string | null>;
    created_at: Date;
    updated_at: Date;
    deleted_at: Date | null;
  };
  definition_changes: {
    definition_id: string;
    revision: number;
    change_id: string;
    author: string;
    /** The author accepted what the assistant proposed. */
    assistant: ColumnType<boolean, boolean | undefined>;
    label: string;
    patches: Json<JsonPatch[]>;
    created_at: Date;
  };
  definition_versions: {
    id: string;
    definition_id: string;
    revision: number;
    name: string;
    author: string;
    definition: Json<Definition>;
    layout: ColumnType<FrozenLayout | null, string | null, string | null>;
    created_at: Date;
  };
  /** The groups of the Portal that reach an infographic, beside its owner. */
  definition_shares: SharesTable;
  /** The images that their own owner put in an infographic, even if it no longer names them: a version may. */
  definition_assets: { definition_id: string; asset_id: string };
  /** One row for each file given: its trace. The count of the day is in the audit. */
  exports: {
    id: string;
    definition_id: string;
    output: ExportOutput;
    author: string;
    revision: number;
    /** Of the file, in hexadecimal. */
    sha256: string;
    created_at: Date;
    /** Of its copy, even once it has expired. Null: none was kept. */
    file_id: ColumnType<string | null, string | null | undefined>;
  };
  /** One row for each version. Only `retired` ever changes. */
  catalogue_entries: {
    kind: CatalogueKind;
    id: string;
    version: number;
    content: Json<unknown>;
    retired: boolean;
    /** Null: the organisation. */
    owner: ColumnType<string | null, string | null | undefined>;
    /** Null: the file of the first start. */
    created_by: ColumnType<string | null, string | null | undefined>;
    created_at: Date;
  };
  /** One row for each version. Only `retired` ever changes. */
  map_styles: {
    id: string;
    version: number;
    owner: string;
    layer: string;
    /** Those of the content: a column, so that a list finds them. */
    groups: string[];
    content: Json<unknown>;
    retired: boolean;
    created_at: Date;
  };
  /** The images of each person. Of a row, only `unused_since` ever changes, but for a transfer. */
  assets: {
    id: string;
    owner: string;
    /** `application/json`: a drawing, as an `SvgNode`. */
    type: AssetType;
    width: number;
    height: number;
    bytes: Buffer;
    /** Of the bytes, in hexadecimal. Followed by its identifier for a second one, that a transfer brought. */
    sha256: string;
    created_at: Date;
    /** Marked by the purge. Null: in use, or not looked at yet. */
    unused_since: ColumnType<Date | null, never, Date | null>;
  };
  /** How many times, for each day. Nothing else: neither who, nor when, nor on what. */
  counters: { day: ColumnType<Date, string, never>; name: string; bucket: number; count: number };
  /** What was changed only. An empty name: everyone. */
  quotas: { username: string; kind: QuotaKind; value: number };
  /** One row for each call of the assistant: its trace, and the count of the day. No text of anyone. */
  assistant_calls: {
    id: string;
    author: string;
    provider: string;
    model: string;
    prompt_version: string;
    step: number;
    repaired: boolean;
    /** `open`: in progress, or cut a moment ago. `valid`, `invalid`: the answer. `left`: the person. */
    status: 'open' | 'valid' | 'invalid' | 'left' | ApiErrorCode;
    // As the provider counts them. Not named tokens: the check of the backups looks for that word.
    input_units: number | null;
    output_units: number | null;
    ms: number | null;
    created_at: Date;
  };
  /** Who has opened the application at least once. Their name, and nothing else: neither when, nor from where. */
  people: { username: string };
  /** One row at most. */
  purge_clock: { single: ColumnType<true, never, never>; trusted_at: Date; date: Date; seen_at: Date };
  audit: AuditTable;
  notifications: NotificationTable;
  /** The long jobs: one row for each, that its author reads and cancels. */
  jobs: JobsTable;
  edit_locks: { definition_id: string; holder: string; tab: string; expires_at: Date; since: Date };
  job_grants: JobGrantsTable;
} & FileTables &
  EditionTables &
  ModelTables &
  SeriesTables;

// Each limit is under the next one, so that PostgreSQL gives up before the driver, and the connection stays usable.
const REQUEST_LIMITS: pg.PoolConfig = {
  connectionTimeoutMillis: 2000,
  lock_timeout: 2000,
  statement_timeout: 4000,
  query_timeout: 5000,
  // Frees the rows held by a service that froze in the middle of a transaction.
  idle_in_transaction_session_timeout: 10_000,
};

export function openDatabase(connectionString: string, options: pg.PoolConfig = REQUEST_LIMITS) {
  const pool = new pg.Pool({ connectionString, ...options });
  // The pool only listens to idle connections. Without this, one cut in the middle of a transaction stops the
  // whole process. Nothing to do here: the query in progress fails, and the pool drops the connection.
  pool.on('connect', (client) => client.on('error', () => {}));
  return { pool, database: new Kysely<Database>({ dialect: new PostgresDialect({ pool }) }) };
}
