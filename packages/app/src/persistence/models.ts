import {
  copyResponseSchema,
  type FollowModel,
  type ModelOrigin,
  type ModelRecord,
  type ModelScope,
  type ModelSummary,
  modelListSchema,
  modelOriginSchema,
  modelRecordSchema,
  type SavedModel,
  type SaveModel,
  savedModelSchema,
  type UseModel,
} from '@mapstudio/core';
import { ApiFailure, type SignedRequest } from './api.ts';

export type Models = {
  /** The newest first. */
  list(): Promise<ModelSummary[]>;
  read(id: string): Promise<ModelRecord>;
  /** `model`: a new version of this one. Rejects with `conflict` when the infographic changed meanwhile. */
  save(request: SaveModel, model?: string): Promise<SavedModel>;
  setScope(id: string, scope: ModelScope): Promise<void>;
  /** Into the bin, and out of it. */
  remove(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  /** Resolves with the identifier of the infographic. Rejects with `conflict` when there is a newer version. */
  use(id: string, request: UseModel): Promise<string>;
  origin(definition: string): Promise<ModelOrigin['model']>;
  /** The infographic follows this version from now on, or leaves it aside. */
  follow(definition: string, request: FollowModel): Promise<void>;
};

/** `request`: that of `createRequest`. Rejects with an `ApiFailure` only. */
export function createModels(request: SignedRequest): Models {
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await request(method, path, body === undefined ? {} : { body });
    try {
      return schema.parse(await response.json());
    } catch (error) {
      const issues = (error as { issues?: { message: string }[] }).issues ?? [];
      const recent = issues.some(({ message }) => message === 'too-recent');
      throw new ApiFailure(recent ? 'too-recent' : 'unavailable');
    }
  }
  const tell = async (method: string, path: string, body?: unknown) => {
    await request(method, path, body === undefined ? {} : { body });
  };
  const root = '/api/models';
  return {
    list: async () => (await ask(modelListSchema, 'GET', root)).items,
    read: (id) => ask(modelRecordSchema, 'GET', `${root}/${encodeURIComponent(id)}`),
    save: (body, model) =>
      ask(savedModelSchema, 'POST', model === undefined ? root : `${root}/${model}/versions`, body),
    setScope: (id, scope) => tell('PUT', `${root}/${id}/scope`, scope),
    remove: (id) => tell('DELETE', `${root}/${id}`),
    restore: (id) => tell('POST', `${root}/${id}/restore`),
    use: async (id, body) => (await ask(copyResponseSchema, 'POST', `${root}/${id}/use`, body)).id,
    origin: async (definition) =>
      (await ask(modelOriginSchema, 'GET', `/api/definitions/${definition}/model`)).model,
    // Only these: more is refused.
    follow: (definition, { version, taken, answers }) =>
      tell('PUT', `/api/definitions/${definition}/model`, { version, taken, answers }),
  };
}
