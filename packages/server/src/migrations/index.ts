import type { Migration } from 'kysely/migration';
import * as definitions from './0001-definitions.ts';
import * as exports from './0002-exports.ts';
import * as catalogue from './0003-catalogue.ts';
import * as assets from './0004-assets.ts';
import * as mapStyles from './0005-map-styles.ts';
import * as files from './0006-files.ts';
import * as editions from './0007-editions.ts';
import * as audit from './0008-audit.ts';
import * as notifications from './0009-notifications.ts';
import * as bin from './0010-bin.ts';
import * as jobs from './0011-jobs.ts';

// By hand: a folder read at run time would also take the tests and any file left there.
export const migrations: Record<string, Migration> = {
  '0001-definitions': definitions,
  '0002-exports': exports,
  '0003-catalogue': catalogue,
  '0004-assets': assets,
  '0005-map-styles': mapStyles,
  '0006-files': files,
  '0007-editions': editions,
  '0008-audit': audit,
  '0009-notifications': notifications,
  '0010-bin': bin,
  '0011-jobs': jobs,
};
