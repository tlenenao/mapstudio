import {
  type DefinitionRecord,
  definitionRecordSchema,
  type VersionSummary,
  versionSummarySchema,
} from '@mapstudio/core';
import { ApiFailure, mayBeCreated, type SignedRequest } from './api.ts';
import type { Saving } from './useSync.ts';

export type Versions = {
  /** The newest first. */
  list(id: string): Promise<VersionSummary[]>;
  /** Of what the service holds: see `nameVersion`. */
  create(id: string, name: string): Promise<VersionSummary>;
  read(id: string, version: string): Promise<DefinitionRecord>;
  /** Writes a new revision, with the lock of the tab of `request`. The editor must then open it. */
  restore(id: string, version: string): Promise<DefinitionRecord>;
};

/** `request`: that of `createRequest`, with the `tab` of the `Saving`. Rejects with an `ApiFailure` only. */
export function createVersions(request: SignedRequest): Versions {
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await request(method, `/api/definitions/${path}`, body === undefined ? {} : { body });
    try {
      return schema.parse(await response.json());
    } catch (error) {
      const issues = (error as { issues?: { message: string }[] }).issues ?? [];
      const recent = issues.some(({ message }) => message === 'too-recent');
      throw new ApiFailure(recent ? 'too-recent' : 'unavailable');
    }
  }
  const itemsSchema = {
    parse: (input: unknown) => versionSummarySchema.array().parse((input as { items: unknown }).items),
  };
  return {
    list: (id) => ask(itemsSchema, 'GET', `${id}/versions`),
    create: (id, name) => ask(versionSummarySchema, 'POST', `${id}/versions`, { name }),
    read: (id, version) => ask(definitionRecordSchema, 'GET', `${id}/versions/${version}`),
    restore: (id, version) => ask(definitionRecordSchema, 'POST', `${id}/versions/${version}/restore`),
  };
}

/** Sends what waits. Rejects with an `ApiFailure` unless the service then holds what is on the screen. */
export async function store(saving: Saving): Promise<void> {
  await saving.flush();
  const { phase, failure, state } = saving.getView();
  if (state.status === 'locked') throw new ApiFailure('locked');
  if (phase !== 'open' || state.readOnly || state.status !== 'saved' || state.pending > 0)
    throw new ApiFailure(failure ?? state.failure ?? 'offline');
}

export async function nameVersion(versions: Versions, saving: Saving, name: string): Promise<VersionSummary> {
  await store(saving);
  return versions.create(saving.id, name);
}

/**
 * The page becomes that of `version`, in a new revision. `keepAs`: first, the present one is named so, and
 * returned: restoring it undoes this. When the answer is lost, the page shows what the service holds.
 */
export async function restoreVersion(
  versions: Versions,
  saving: Saving,
  version: string,
  keepAs?: string,
): Promise<VersionSummary | null> {
  await store(saving);
  const kept = keepAs === undefined ? null : await versions.create(saving.id, keepAs);
  try {
    await versions.restore(saving.id, version);
  } catch (error) {
    if (mayBeCreated(error)) await saving.open();
    throw error;
  }
  await saving.open();
  return kept;
}
