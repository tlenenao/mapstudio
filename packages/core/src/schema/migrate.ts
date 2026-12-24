import { LIMITS_MESSAGE, withinLimits } from './common.ts';
import { type Definition, definitionSchema, SCHEMA_VERSION } from './definition.ts';

type Json = Record<string, unknown>;
// migrations[n] turns a definition of version n into version n + 1.
export type Migrations = Readonly<Record<number, (definition: Json) => Json>>;
const migrations: Migrations = {};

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
  if (!withinLimits(input)) throw new DefinitionError('invalid', [{ path: '/', message: LIMITS_MESSAGE }]);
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
