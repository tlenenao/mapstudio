import type { Migration } from 'kysely/migration';
import * as definitions from './0001-definitions.ts';
import * as exports from './0002-exports.ts';
import * as catalogue from './0003-catalogue.ts';
import * as assets from './0004-assets.ts';
import * as mapStyles from './0005-map-styles.ts';
import * as definitionShares from './0015-definition-shares.ts';

// By hand: a folder read at run time would also take the tests and any file left there.
export const migrations: Record<string, Migration> = {
  '0001-definitions': definitions,
  '0002-exports': exports,
  '0003-catalogue': catalogue,
  '0004-assets': assets,
  '0005-map-styles': mapStyles,
  '0015-definition-shares': definitionShares,
};
