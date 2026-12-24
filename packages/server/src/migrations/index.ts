import type { Migration } from 'kysely/migration';
import * as definitions from './0001-definitions.ts';

// By hand: a folder read at run time would also take the tests and any file left there.
export const migrations: Record<string, Migration> = { '0001-definitions': definitions };
