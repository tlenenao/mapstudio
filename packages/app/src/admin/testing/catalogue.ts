import {
  type CatalogueContent,
  type CatalogueKind,
  catalogueContentSchemas,
  effectiveThreshold,
  pointerOf,
  publishRequestSchema,
  type Right,
  retireRequestSchema,
} from '@mapstudio/core';

type Content = CatalogueContent[CatalogueKind];
type Row = { kind: CatalogueKind; id: string; version: number; retired: boolean; content: unknown };
const refuse = (status: number, error: string, more: object = {}) =>
  Response.json({ error, ...more }, { status });

/** The routes `/api/catalogue/*` of the service, in memory. */
export function createFakeCatalogue(rights: readonly Right[] = ['indicators']) {
  // The versions of an entry, in order.
  const rows: Row[] = [];
  const written: { path: string; body: unknown }[] = [];
  const versionsOf = (kind: string, id: string) => rows.filter((row) => row.kind === kind && row.id === id);
  const entryOf = ({ content, ...row }: Row) => {
    const { data } = catalogueContentSchemas[row.kind].safeParse(content);
    const thresholdOf = (of: unknown) =>
      (of as { disclosureThreshold?: number | null }).disclosureThreshold ?? null;
    const own = thresholdOf(content);
    const raisedThreshold =
      effectiveThreshold(own, thresholdOf(versionsOf(row.kind, row.id).at(-1)?.content)) !== own;
    return { ...row, createdAt: '2026-01-10T08:00:00.000Z', raisedThreshold, content: data ?? null };
  };
  const latest = (kind: string) =>
    [...new Set(rows.filter((row) => row.kind === kind).map(({ id }) => id))]
      .sort()
      .map((id) => versionsOf(kind, id).at(-1) as Row);

  const fake = {
    rows,
    /** The accepted and refused writes. */
    written,
    rights: rights as Right[],
    seed: (kind: CatalogueKind, content: Content) =>
      void rows.push({ kind, id: content.id, version: content.version, retired: false, content }),
    /** What the settings offer. */
    offered: <K extends CatalogueKind>(kind: K) =>
      latest(kind)
        .filter(({ retired }) => !retired)
        .flatMap((row) => entryOf(row).content ?? []) as CatalogueContent[K][],
    fetch: (async (input: string, init: RequestInit = {}) => {
      const { pathname, searchParams } = new URL(input, 'https://app.example');
      const [, , , kind = '', id = '', last = ''] = pathname.split('/');
      if ((init.method ?? 'GET') === 'GET') {
        if (!id) return Response.json({ items: latest(kind).map(entryOf) });
        const row = versionsOf(kind, id).find(({ version }) => String(version) === last);
        if (!row) return refuse(404, 'not-found');
        // The application of the catalogue always asks for what was published.
        if (searchParams.get('published') !== 'true') return refuse(400, 'invalid');
        const entry = entryOf(row);
        return entry.content ? Response.json(entry) : refuse(503, 'unavailable');
      }
      const body = JSON.parse(String(init.body));
      written.push({ path: input, body });
      if (!fake.rights.includes(['skin', 'layer-policy'].includes(kind) ? 'settings' : 'indicators'))
        return refuse(403, 'forbidden');
      if (last === 'retire') {
        const { base, retired } = retireRequestSchema.parse(body);
        const versions = versionsOf(kind, id);
        const revision = versions.at(-1)?.version;
        if (revision !== base)
          return revision ? refuse(409, 'conflict', { revision }) : refuse(404, 'not-found');
        for (const row of versions) row.retired = retired;
        return Response.json({ version: base, retired });
      }
      const known = kind as CatalogueKind;
      const parsed = publishRequestSchema(catalogueContentSchemas[known]).safeParse(body);
      if (!parsed.success)
        return refuse(400, 'invalid', { path: pointerOf(parsed.error.issues[0]?.path ?? []) });
      const { base, content } = parsed.data;
      if (base && base.id !== content.id) return refuse(400, 'invalid', { path: '/content/id' });
      if (content.version !== (base?.version ?? 0) + 1)
        return refuse(400, 'invalid', { path: '/content/version' });
      const current = versionsOf(kind, content.id).at(-1);
      if (current && current.version !== base?.version)
        return refuse(409, 'conflict', { revision: current.version });
      if (!current && base) return refuse(404, 'not-found');
      const retired = current?.retired ?? false;
      rows.push({ kind: known, id: content.id, version: content.version, retired, content });
      return Response.json({ version: content.version, retired });
    }) as typeof fetch,
  };
  return fake;
}
export type FakeCatalogue = ReturnType<typeof createFakeCatalogue>;
