import { LIMITS_MESSAGE, MAX_DEFINITION_VALUES, withinLimits } from './common.ts';
import { type Definition, definitionSchema, SCHEMA_VERSION } from './definition.ts';

type Json = Record<string, unknown>;
// migrations[n] turns a definition of version n into version n + 1.
export type Migrations = Readonly<Record<number, (definition: Json) => Json>>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const neutralRequest = { splitBy: null, with: [], reference: null, normaliseBy: null, spread: false };
const neutralOptions = { highlight: null, annotations: [], target: null, multiples: false, icon: null };
// Every value is written here, never taken from the current code: the result of a migration must not change with it.
// A part of the wrong form is left as it is, or away: the schema then refuses it, with its place.
const withBlocks = (pages: unknown, blockOf: (block: unknown) => unknown): unknown =>
  !Array.isArray(pages)
    ? pages
    : pages.map((page) =>
        isObject(page) && Array.isArray(page.blocks) ? { ...page, blocks: page.blocks.map(blockOf) } : page,
      );
function toVersion2(definition: Json): Json {
  const tables: Json[] = [];
  const blockOf = (block: unknown): unknown => {
    if (!isObject(block)) return block;
    const bound = { from: 'catalogue', request: { ...(block.data as Json), ...neutralRequest } };
    switch (block.type) {
      case 'kpi':
        return { ...block, kind: 'figure', target: null, data: bound };
      case 'chart':
        return { ...block, data: bound, options: neutralOptions };
      case 'table': {
        const { columns, rows, source, date, ...rest } = block;
        tables.push({ id: block.id, name: block.title || 'Tableau', columns, rows, source, date });
        return {
          ...rest,
          data: {
            from: 'table',
            table: block.id,
            columns: Array.isArray(columns) ? columns.map((_, rank) => rank) : [],
          },
          decor: { bars: false, arrows: false, heat: false, sparkline: false },
        };
      }
      case 'pictogram':
        return {
          ...block,
          icon: typeof block.icon === 'string' ? block.icon.replace(/@\d+$/, '') : block.icon,
          tint: 'text',
        };
      case 'image':
        return { ...block, crop: { x: 0, y: 0, width: 1, height: 1 }, tone: 'original' };
      case 'shape': {
        const { fill, ...rest } = block;
        return { ...rest, paint: { kind: 'solid', color: fill } };
      }
      default:
        return block;
    }
  };
  return {
    ...definition,
    mentions: { licence: 'default', note: null },
    pages: withBlocks(definition.pages, blockOf),
    tables,
  };
}
// Version 2 took any number. Beyond this, no map shows anything.
const isFar = (value: unknown) => typeof value === 'number' && Math.abs(value) > 1e9;
const toVersion3 = (definition: Json): Json => ({
  ...definition,
  pages: withBlocks(definition.pages, (block) => {
    if (!isObject(block) || block.type !== 'map') return block;
    // A style named an item of a library that never existed: nothing was ever drawn with it.
    const { style: _, ...rest } = block;
    const { extent } = rest;
    return {
      ...rest,
      ...(isObject(extent) && (isFar(extent.x) || isFar(extent.y)) && { extent: 'auto' }),
      ...{ rotation: 0, projection: 'web-map', link: null, layers: [] },
      // As version 2 drew them.
      basemap: {
        source: { from: block.webmap === null ? 'default' : 'web-map' },
        ...{ opacity: 1, grey: false },
      },
      // Version 2 drew nothing around a map: only new ones have it.
      decor: { legend: 'none', scaleBar: false, north: false, locator: false },
    };
  }),
});
// The neutral values come first: whatever is already there is judged, never dropped.
const toVersion5 = (definition: Json): Json => {
  const pages = withBlocks(definition.pages, (block) => {
    if (!isObject(block)) return block;
    const { data, options, placement } = block;
    const isAsked = isObject(data) && data.from === 'catalogue' && isObject(data.request);
    return {
      ...{ group: null, ...block },
      ...(isObject(placement) &&
        placement.mode === 'free' && { placement: { slot: null, density: null, ...placement } }),
      ...(isAsked && { data: { ...data, request: { filter: null, ...(data.request as Json) } } }),
      ...(block.type === 'chart' &&
        isObject(options) && {
          options: { axis: { from: null, to: null, title: null }, labels: 'auto', ...options },
        }),
    };
  });
  return {
    ...definition,
    pages: Array.isArray(pages)
      ? pages.map((page) => (isObject(page) ? { grid: null, ...page } : page))
      : pages,
  };
};
const migrations: Migrations = {
  ...{ 1: toVersion2, 2: toVersion3 },
  // Version 4 allows several pages: a definition of one page is already right. Its number tells an older application
  // that it cannot read them.
  3: (definition) => definition,
  4: toVersion5,
};

export class DefinitionError extends Error {
  override name = 'DefinitionError';
  readonly code: 'invalid' | 'too-recent';
  readonly issues: readonly { path: string; message: string }[];
  constructor(code: 'invalid' | 'too-recent', issues: readonly { path: string; message: string }[] = []) {
    super(`definition ${code}${issues[0] ? ` at ${issues[0].path || '/'}: ${issues[0].message}` : ''}`);
    this.code = code;
    this.issues = issues;
  }
}

export function migrate(
  input: unknown,
  steps: Migrations = migrations,
  target: number = SCHEMA_VERSION,
): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new DefinitionError('invalid');
  let current = input as Json;
  let version = current.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    throw new DefinitionError('invalid');
  if (version > target) throw new DefinitionError('too-recent');
  // After the version: a more recent application may allow more than this one.
  if (!withinLimits(input, MAX_DEFINITION_VALUES))
    throw new DefinitionError('invalid', [{ path: '/', message: LIMITS_MESSAGE }]);
  for (; version < target; version++) {
    const step = steps[version];
    if (!step) throw new DefinitionError('invalid');
    current = { ...step(current), schemaVersion: version + 1 };
  }
  return current;
}

// The only way in for a stored, received or patched definition.
export function parseDefinition(input: unknown): Definition {
  const result = definitionSchema.safeParse(migrate(input));
  if (result.success) return result.data;
  throw new DefinitionError(
    'invalid',
    result.error.issues.map(({ path, message }) => ({ path: `/${path.map(String).join('/')}`, message })),
  );
}
