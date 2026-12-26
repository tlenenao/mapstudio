import type { ImmutableObject } from 'jimu-core';

export interface Config {
  /** Of MapStudio. */
  address: string;
  /** The identifier of the zoning whose codes are in the chosen field. */
  level: string;
  /** Empty: that of the translations. */
  label: string;
  /** Off by default: the values of a filter can name a person, and an address stays in histories. */
  withFilter: boolean;
}
export type IMConfig = ImmutableObject<Config>;
