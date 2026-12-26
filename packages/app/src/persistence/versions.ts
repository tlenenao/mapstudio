import {
  type DefinitionRecord,
  definitionRecordSchema,
  lockResponseSchema,
  type VersionSummary,
  versionSummarySchema,
} from '@mapstudio/core';
import { ApiFailure, codeOf, mayBeCreated, type SignedRequest } from './api.ts';
import type { Saving } from './useSync.ts';

export type Versions = {
  /** The newest first. */
  list(id: string): Promise<VersionSummary[]>;
  /** Of what the service holds: see `nameVersion`. */
  create(id: string, name: string): Promise<VersionSummary>;
  read(id: string, version: string): Promise<DefinitionRecord>;
  /** The revision of the service, once this tab has the lock. Rejects with `locked` when another one has it. */
  hold(id: string): Promise<number>;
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
    async hold(id) {
      const { holder } = await ask(lockResponseSchema, 'PUT', `${id}/lock`);
      if (holder !== 'you') throw new ApiFailure('locked');
      return (await ask(definitionRecordSchema, 'GET', id)).revision;
    },
    restore: (id, version) => ask(definitionRecordSchema, 'POST', `${id}/versions/${version}/restore`),
  };
}

/** Sends what waits. Rejects with an `ApiFailure` unless the service then holds what is on the screen. */
export async function store(saving: Saving): Promise<void> {
  await saving.flush();
  const { phase, failure, state } = saving.getView();
  if (state.status === 'locked') throw new ApiFailure('locked');
  const known = failure ?? state.failure;
  if (phase !== 'open' || state.readOnly) throw new ApiFailure(known ?? 'forbidden');
  if (state.status !== 'saved' || state.pending > 0) throw new ApiFailure(known ?? 'offline');
}

export async function nameVersion(versions: Versions, saving: Saving, name: string): Promise<VersionSummary> {
  await store(saving);
  return versions.create(saving.id, name);
}

/**
 * The page becomes that of `version`, in a new revision. `keep`: first, the present one is named so, and given to
 * `kept`: restoring it undoes this. When the answer is lost, the page shows what the service holds. Rejects with
 * `locked` or `conflict` before anything is written: the page was changed elsewhere, and shows it.
 */
export async function restoreVersion(
  versions: Versions,
  saving: Saving,
  version: string,
  keep?: { as: string; kept(version: VersionSummary): void },
): Promise<void> {
  await store(saving);
  const { id } = saving;
  try {
    const revision = await versions.hold(id);
    if (revision !== saving.getView().state.revision) throw new ApiFailure('conflict');
    if (keep) {
      // The one of a try that failed after it serves again.
      const isKept = (one: VersionSummary) => one.name === keep.as && one.revision === revision;
      keep.kept((await versions.list(id)).find(isKept) ?? (await versions.create(id, keep.as)));
    }
  } catch (error) {
    if (['locked', 'conflict'].includes(codeOf(error))) await saving.open();
    throw error;
  }
  try {
    await versions.restore(id, version);
  } catch (error) {
    if (mayBeCreated(error) || codeOf(error) === 'locked') await saving.open();
    throw error;
  }
  await saving.open();
}
