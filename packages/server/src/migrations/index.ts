import type { Migration } from 'kysely/migration';
import * as definitions from './0001-definitions.ts';
import * as exports from './0002-exports.ts';
import * as catalogue from './0003-catalogue.ts';
import * as assets from './0004-assets.ts';
import * as mapStyles from './0005-map-styles.ts';
import * as assistantChanges from './0006-assistant-changes.ts';
import * as counters from './0007-counters.ts';
import * as quotas from './0008-quotas.ts';
import * as files from './0009-files.ts';
import * as editions from './0010-editions.ts';
import * as audit from './0011-audit.ts';
import * as notifications from './0012-notifications.ts';
import * as bin from './0013-bin.ts';
import * as jobs from './0014-jobs.ts';
import * as definitionShares from './0015-definition-shares.ts';
import * as jobGrants from './0016-job-grants.ts';
import * as assistantCalls from './0018-assistant-calls.ts';
import * as people from './0019-people.ts';
import * as models from './0020-models.ts';
import * as series from './0021-series.ts';

// By hand: a folder read at run time would also take the tests and any file left there.
export const migrations: Record<string, Migration> = {
  '0001-definitions': definitions,
  '0002-exports': exports,
  '0003-catalogue': catalogue,
  '0004-assets': assets,
  '0005-map-styles': mapStyles,
  '0006-assistant-changes': assistantChanges,
  '0007-counters': counters,
  '0008-quotas': quotas,
  '0009-files': files,
  '0010-editions': editions,
  '0011-audit': audit,
  '0012-notifications': notifications,
  '0013-bin': bin,
  '0014-jobs': jobs,
  '0015-definition-shares': definitionShares,
  '0016-job-grants': jobGrants,
  '0018-assistant-calls': assistantCalls,
  '0019-people': people,
  '0020-models': models,
  '0021-series': series,
};
