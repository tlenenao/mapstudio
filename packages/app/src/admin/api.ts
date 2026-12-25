import {
  type CatalogueContent,
  type CatalogueEntry,
  type CatalogueKind,
  catalogueContentSchemas,
  catalogueEntrySchema,
  publishResponseSchema,
} from '@mapstudio/core';
import { ApiFailure, type RequestOptions, type SignedRequest } from '../persistence/api.ts';

/** The version that the person edits. Null: a new entry. */
export type Base = { id: string; version: number } | null;
export type Published = { version: number; retired: boolean };
export type Entry<K extends CatalogueKind = CatalogueKind> = CatalogueEntry<CatalogueContent[K]>;
/** Rejects with an `ApiFailure` only. */
export type Catalogue = {
  /** The last version of each entry. Its content is null when the service cannot read it. */
  list<K extends CatalogueKind>(kind: K): Promise<Entry<K>[]>;
  /** As it was published, whatever threshold applies since. */
  read<K extends CatalogueKind>(kind: K, id: string, version: number): Promise<Entry<K>>;
  publish(kind: CatalogueKind, base: Base, content: object): Promise<Published>;
  /** `base`: the last version that the person saw. */
  retire(kind: CatalogueKind, id: string, base: number, retired: boolean): Promise<Published>;
};

export function createCatalogue(request: SignedRequest): Catalogue {
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    options?: RequestOptions,
  ): Promise<T> {
    const response = await request(method, `/api/catalogue/${path}`, options);
    try {
      return schema.parse(await response.json());
    } catch {
      // Not from the service: a proxy, an access point.
      throw new ApiFailure('unavailable');
    }
  }
  // TypeScript does not relate a schema chosen by a generic kind to the content of that kind.
  const entryOf = <K extends CatalogueKind>(kind: K) =>
    catalogueEntrySchema(catalogueContentSchemas[kind]) as unknown as { parse(input: unknown): Entry<K> };

  return {
    list: (kind) => {
      const { parse } = entryOf(kind);
      const items = {
        parse: (input: unknown) => (input as { items: unknown[] }).items.map((item) => parse(item)),
      };
      return ask(items, 'GET', kind);
    },
    read: (kind, id, version) => ask(entryOf(kind), 'GET', `${kind}/${id}/${version}?published=true`),
    publish: (kind, base, content) => ask(publishResponseSchema, 'POST', kind, { body: { base, content } }),
    retire: (kind, id, base, retired) =>
      ask(publishResponseSchema, 'POST', `${kind}/${id}/retire`, { body: { base, retired } }),
  };
}
