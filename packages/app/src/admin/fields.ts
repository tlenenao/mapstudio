import { pointerOf } from '@mapstudio/core';
import { texts } from '../texts/admin.ts';

/** What the person typed: texts in the place of numbers, and anything missing. Never sent as it is. */
export type Draft = Readonly<Record<string, unknown>>;
type Kind =
  | { type: 'text' | 'number' | 'boolean' }
  | { type: 'choice'; options: readonly string[] }
  | { type: 'object'; fields: readonly Field[] }
  | { type: 'list' | 'record'; item: Field }
  | { type: 'union'; tag: string; variants: Readonly<Record<string, readonly Field[]>> };
export type Field = Kind & {
  name: string;
  /** In the schema: `dimensions.*.field`. The place of a value is a JSON Pointer: `/dimensions/0/field`. */
  path: string;
  isNullable: boolean;
  /** May stay empty. */
  isOptional: boolean;
  /** The schema wants nothing in the place of an empty list. */
  canMiss?: true;
  /** Before any answer. */
  initial?: unknown;
};
export type Label = {
  label: string;
  help?: string;
  /** What is expected, when the value has the wrong form. */
  invalid?: string;
  isLong?: boolean;
  options?: Readonly<Record<string, string>>;
  /** Those of the options that nothing computes yet: offered only where one is already the answer. */
  later?: readonly string[];
  /** Null, and its contrary. */
  none?: string;
  some?: string;
  /** Said of a list that is asked for and has nothing: it forbids everything. */
  empty?: string;
  /** Of the question inside a group: the number, or the kind of a union. Then the help of the number. */
  inner?: string;
  amount?: string;
  /** Null is refused, though the schema takes it. */
  isRequired?: boolean;
  /** Of one item of a list, and of what adds it. */
  item?: string;
  add?: string;
};
/** By path of the schema. Their order is that of the form. */
export type Labels = Readonly<Record<string, Label>>;
/** By pointer. An empty one: the whole. */
export type Errors = Readonly<Record<string, string>>;

type Def = {
  type: string;
  innerType: Schema;
  defaultValue: unknown;
  out: Schema;
  shape: Record<string, Schema>;
  element: Schema;
  valueType: Schema;
  entries: Record<string, string>;
  options: Schema[];
  discriminator?: string;
  values: string[];
};
type Issue = {
  code: string;
  path: readonly PropertyKey[];
  minimum?: number | bigint;
  maximum?: number | bigint;
  inclusive?: boolean;
};
type Result<T> = { success: true; data: T } | { success: false; error: { issues: readonly unknown[] } };
/** The part of a Zod schema that a form reads. */
export type FormSchema<T = unknown> = { def: { type: string }; safeParse(input: unknown): Result<T> };
type Schema = FormSchema & { def: Def };

const join = (path: string, name: string) => (path ? `${path}.${name}` : name);

function fieldOf(schema: Schema, path: string, name: string): Field {
  const { def } = schema;
  const inner = () => fieldOf(def.innerType, path, name);
  const as = (kind: Kind, isOptional = false): Field => ({
    ...kind,
    name,
    path,
    isNullable: false,
    isOptional,
  });
  const fieldsIn = (shape: Def['shape'], except?: string) =>
    Object.entries(shape)
      .filter(([key]) => key !== except)
      .map(([key, value]) => fieldOf(value, join(path, key), key));
  switch (def.type) {
    case 'pipe':
      return fieldOf(def.out, path, name);
    case 'nullable':
      return { ...inner(), isNullable: true };
    case 'optional':
      return { ...inner(), isOptional: true, canMiss: true };
    case 'default':
      return { ...inner(), isOptional: true, initial: def.defaultValue };
    case 'string':
      return schema.safeParse('').success
        ? { ...as({ type: 'text' }, true), initial: '' }
        : as({ type: 'text' });
    case 'number':
      return as({ type: 'number' });
    case 'boolean':
      return as({ type: 'boolean' });
    case 'enum':
      return as({ type: 'choice', options: Object.values(def.entries) });
    case 'object':
      return as({ type: 'object', fields: fieldsIn(def.shape) });
    case 'array':
      return as({ type: 'list', item: fieldOf(def.element, join(path, '*'), '*') }, true);
    case 'record':
      return as({ type: 'record', item: fieldOf(def.valueType, join(path, '*'), '*') }, true);
    case 'union': {
      const { discriminator: tag, options } = def;
      if (!tag) break;
      const variants = options.map(({ def: { shape } }) => [shape[tag]?.def.values[0], fieldsIn(shape, tag)]);
      return as({ type: 'union', tag, variants: Object.fromEntries(variants) });
    }
  }
  throw new Error(`${path || 'the schema'}: a form does not handle the type « ${def.type} »`);
}
/** The fields of an object. Throws on a type that no form shows, with its path. */
export function fieldsOf(schema: FormSchema): readonly Field[] {
  const field = fieldOf(schema as Schema, '', '');
  if (field.type !== 'object') throw new Error('A form shows an object');
  return field.fields;
}

export const recordOf = (value: unknown): Draft =>
  typeof value === 'object' && value !== null ? (value as Draft) : {};
/** Only its own: `constructor` may be an identifier. */
export const own = (value: unknown, key: string): unknown =>
  Object.hasOwn(recordOf(value), key) ? recordOf(value)[key] : undefined;
export const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
export const answerOf = ({ initial }: Field, value: unknown) => (value === undefined ? initial : value);

const objectOf = (fields: readonly Field[], value: unknown) =>
  Object.fromEntries(fields.map((field) => [field.name, contentOf(field, own(value, field.name))]));
/** What the schema can judge. Only the fields of the form: those of a measure given up stay in the draft. */
function contentOf(field: Field, given: unknown): unknown {
  const value = answerOf(field, given);
  if (value === null) return null;
  // Without an answer, it stays missing: the question must be seen.
  if (value === undefined && field.isNullable) return undefined;
  switch (field.type) {
    case 'text': {
      const text = typeof value === 'string' ? value.trim() : '';
      if (text) return text;
      return field.isNullable ? null : field.initial;
    }
    case 'number': {
      if (typeof value !== 'string') return value;
      const text = value.replaceAll(/\s/g, '').replace(',', '.');
      if (!text) return undefined;
      return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : value;
    }
    case 'boolean':
      return value === true;
    case 'choice':
      return value === '' ? undefined : value;
    case 'object':
      return objectOf(field.fields, value);
    case 'list':
      // One a line.
      if (typeof value === 'string')
        return value
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
      if (field.canMiss && listOf(value).length === 0) return undefined;
      return listOf(value).map((item) => contentOf(field.item, item));
    case 'record':
      return Object.fromEntries(
        Object.entries(recordOf(value)).flatMap(([key, given]) => {
          const item = contentOf(field.item, given);
          return item ? [[key, item]] : [];
        }),
      );
    case 'union': {
      const tag = own(value, field.tag);
      const fields = typeof tag === 'string' && Object.hasOwn(field.variants, tag) ? field.variants[tag] : [];
      return { [field.tag]: tag || undefined, ...objectOf(fields ?? [], value) };
    }
  }
}

const { errors } = texts;
const at = (value: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce((part: unknown, key) => own(part, String(key)), value);
function messageOf({ code, path, ...limits }: Issue, content: unknown, label: Label | undefined): string {
  const value = at(content, path);
  const { inclusive = true } = limits;
  const [minimum, maximum] = [Number(limits.minimum), Number(limits.maximum)];
  if (value === undefined || value === null || value === '') return errors.required;
  if (code === 'too_big' && typeof value === 'string') return errors.tooLong(maximum);
  if (code === 'too_big' && Array.isArray(value))
    return typeof value[0] === 'string' ? errors.tooManyLines(maximum) : errors.tooMany(maximum);
  if (code === 'too_big') return inclusive ? errors.most(maximum) : errors.below(maximum);
  if (code === 'too_small') return inclusive ? errors.least(minimum) : errors.above(minimum);
  if (label?.invalid) return label.invalid;
  if (code === 'invalid_type') return typeof value === 'number' ? errors.whole : errors.number;
  return errors.invalid;
}

/** The label of a place: that of its path, whatever its rank in a list or its key. */
export function labelAt(labels: Labels, path: readonly PropertyKey[]): Label | undefined {
  const exact = path.map((key) => (typeof key === 'number' ? '*' : String(key)));
  return labels[exact.join('.')] ?? labels[[...exact.slice(0, -1), '*'].join('.')];
}

export type Checked<T> = { content: T; errors: null } | { content: null; errors: Errors };
export function check<T>(schema: FormSchema<T>, draft: Draft, labels: Labels): Checked<T> {
  const content = objectOf(fieldsOf(schema), draft);
  const result = schema.safeParse(content);
  const found: Record<string, string> = {};
  for (const [path, { isRequired }] of Object.entries(labels))
    if (isRequired && content[path] === null) found[`/${path}`] = errors.required;
  if (result.success)
    return Object.keys(found).length
      ? { content: null, errors: found }
      : { content: result.data, errors: null };
  for (const issue of result.error.issues as Issue[]) {
    const message = issue.path.length
      ? messageOf(issue, content, labelAt(labels, issue.path))
      : errors.unreadable;
    const value = at(content, issue.path);
    // The lines of a list share one control.
    const isLine = typeof issue.path.at(-1) === 'number' && typeof value === 'string';
    found[pointerOf(issue.path)] ??= isLine ? errors.item(value, message) : message;
  }
  return { content: null, errors: found };
}

// The keys of a record have no order: the database gives them back in its own.
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, part) =>
    typeof part === 'object' && part !== null && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );
/** The names of the fields that differ, but the version. */
export const changedFields = (from: object, to: object): string[] =>
  [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(
    (key) => key !== 'version' && canonical(own(from, key)) !== canonical(own(to, key)),
  );

/** « Délai d’attente » gives « delai-d-attente ». */
export const identifierOf = (name: string): string =>
  name
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('œ', 'oe')
    .replaceAll('æ', 'ae')
    .replaceAll(/[^a-z0-9]+/g, '-')
    .slice(0, 64)
    .replaceAll(/^-|-$/g, '');
