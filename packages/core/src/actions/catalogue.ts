import type { Angle, FactKind } from '../facts/index.ts';
import {
  blockSchema,
  bounded,
  chartKindSchema,
  compareSchema,
  densitySchema,
  formatIdSchema,
  idSchema,
  periodSchema,
  refSchema,
  slotIdSchema,
  textRoleSchema,
  timeUnitSchema,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { holdsAddress } from './address.ts';

export const angleSchema = z.enum([
  'overview',
  'change',
  'comparison',
  'ranking',
  'place',
  'figure',
  'portrait',
  'reference',
]) satisfies z.ZodType<Angle>;

export const ACTION_NAMES = [
  'create',
  'add-data',
  'add-text',
  'remove',
  'move',
  'resize',
  'set-indicator',
  'set-chart',
  'set-grouping',
  'set-compare',
  'set-period',
  'set-entity',
  'set-template',
  'set-density',
  'set-theme',
  'set-format',
] as const;
export type ActionName = (typeof ACTION_NAMES)[number];

const blockTypeSchema = z.enum(blockSchema.options.map(({ shape }) => shape.type.value));
const factKindSchema = z.enum([
  'change',
  'trend',
  'rank',
  'share',
  'gap',
  'record',
  'concentration',
]) satisfies z.ZodType<FactKind>;
const choiceOfDensity = z.enum(['auto', ...densitySchema.options]);

/** The most characters of a context, once written in JSON. */
export const MAX_CONTEXT = 64_000;
// What a source wrote. `contextOf` removes addresses; this refuses those that are left.
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !holdsAddress(value), { error: 'address or token' });
const named = <T extends z.ZodType>(key: T) => z.strictObject({ key, name: text(120) });

/**
 * All that the model knows of the page. No value of the data, no token, no address, no name of a person, and nothing
 * that the author typed. The blocks are in the order of reading.
 */
export const assistContextSchema = bounded(
  z
    .strictObject({
      // What the editor can apply: nothing else is offered.
      can: z.array(z.enum(ACTION_NAMES)).max(40),
      page: z.strictObject({
        format: formatIdSchema,
        template: refSchema,
        density: choiceOfDensity,
        theme: refSchema,
        subject: idSchema.nullable(),
        // A short key of `offer.entities`, never a code.
        entity: idSchema.nullable(),
        period: periodSchema,
      }),
      selection: z.array(idSchema).max(50),
      blocks: z
        .array(
          z.strictObject({
            id: idSchema,
            type: blockTypeSchema,
            role: textRoleSchema.nullable(),
            slot: slotIdSchema.nullable(),
            kind: chartKindSchema.nullable(),
            // Null: no data, or a table typed by hand.
            indicator: refSchema.nullable(),
            // Its groups: a dimension, or a unit of time.
            by: idSchema.nullable(),
            compare: compareSchema.nullable(),
            // Null: that of the page.
            period: periodSchema.nullable(),
            // How many characters the text may have.
            room: z.int().min(0).max(5000),
          }),
        )
        .max(60),
      offer: z.strictObject({
        subjects: z.array(named(idSchema)).max(50),
        // Those of the page first: see MAX_DIMENSIONS.
        indicators: z
          .array(
            z.strictObject({
              key: refSchema,
              name: text(120),
              about: text(200),
              dated: z.boolean(),
              dimensions: z.array(named(idSchema)).max(20),
            }),
          )
          .max(40),
        entities: z.array(named(idSchema)).max(20),
        templates: z.array(named(refSchema)).max(20),
        themes: z.array(named(refSchema)).max(40),
        kinds: z.array(chartKindSchema).max(30),
      }),
      // What a fact is about and the names of its holes, never its values.
      facts: z
        .array(
          z.strictObject({
            id: idSchema,
            kind: factKindSchema,
            indicator: refSchema,
            holes: z.array(idSchema).max(10),
          }),
        )
        .max(24),
    })
    .refine((context) => JSON.stringify(context).length <= MAX_CONTEXT, { error: 'too long' }),
);
export type AssistContext = z.infer<typeof assistContextSchema>;

const oneOf = (keys: readonly string[]) => z.enum(keys as [string, ...string[]]);
const orNull = (keys: readonly string[]) => (keys.length > 0 ? oneOf(keys).nullable() : z.null());
/** `needs`: the lists that must not be empty. Otherwise the action is not offered at all. */
const act = <N extends ActionName, S extends z.ZodRawShape>(
  name: N,
  needs: readonly (readonly string[])[],
  shape: S,
) => ({
  name,
  isOffered: needs.every((keys) => keys.length > 0),
  schema: z.strictObject({ do: z.literal(name), ...shape }),
});
const keysOf = (list: readonly { key: string }[]) => list.map(({ key }) => key);

// Providers take 1,000 values of enumerations in a schema: the largest context needs some 900 without these.
const MAX_DIMENSIONS = 60;

function actionsFor({ blocks, offer }: AssistContext) {
  const idsOf = (test: (block: AssistContext['blocks'][number]) => boolean) =>
    blocks.filter(test).map(({ id }) => id);
  const all = idsOf(() => true);
  const charts = idsOf(({ type }) => type === 'chart');
  const data = idsOf(({ indicator }) => indicator !== null);
  // A key figure only shows a total, and a table typed by hand has nothing to group by.
  const grouped = idsOf(({ type, indicator }) => type !== 'kpi' && indicator !== null);
  const subjects = keysOf(offer.subjects);
  const indicators = keysOf(offer.indicators);
  const entities = keysOf(offer.entities);
  const templates = keysOf(offer.templates);
  const themes = keysOf(offer.themes);
  const dimensions = [...new Set(offer.indicators.flatMap((one) => keysOf(one.dimensions)))].slice(
    0,
    MAX_DIMENSIONS,
  );
  const target = oneOf(['page', ...data]);
  const byTime = z.strictObject({ kind: z.literal('time'), unit: timeUnitSchema });
  const byDimension = z.strictObject({
    kind: z.literal('dimension'),
    dimension: oneOf(dimensions),
    limit: z.int().min(2).max(50),
  });
  return [
    act('create', [subjects], {
      subject: oneOf(subjects),
      entity: orNull(entities),
      period: periodSchema,
      format: formatIdSchema,
      angle: angleSchema.nullable(),
    }),
    act('add-data', [indicators], {
      as: z.enum(['kpi', 'chart']),
      indicator: oneOf(indicators),
      slot: slotIdSchema.nullable(),
      kind: orNull(offer.kinds),
    }),
    act('add-text', [], { role: z.enum(['title', 'subtitle', 'body']) }),
    act('remove', [all], { blocks: z.array(oneOf(all)).min(1).max(8) }),
    act('move', [all], { block: oneOf(all), slot: slotIdSchema, index: z.int().min(0).max(50) }),
    // The limits of the span of a block.
    act('resize', [all], { block: oneOf(all), cols: z.int().min(1).max(12), rows: z.int().min(1).max(24) }),
    act('set-indicator', [data, indicators], { block: oneOf(data), indicator: oneOf(indicators) }),
    act('set-chart', [charts, offer.kinds], { block: oneOf(charts), kind: oneOf(offer.kinds) }),
    act('set-grouping', [grouped], {
      block: oneOf(grouped),
      by: dimensions.length > 0 ? z.discriminatedUnion('kind', [byDimension, byTime]) : byTime,
    }),
    act('set-compare', [data], { block: oneOf(data), compare: compareSchema }),
    act('set-period', [], { target, period: periodSchema }),
    act('set-entity', [], { target, entity: orNull(entities) }),
    act('set-template', [templates], { template: oneOf(templates) }),
    act('set-density', [], { density: choiceOfDensity }),
    act('set-theme', [themes], { theme: oneOf(themes) }),
    act('set-format', [], { format: formatIdSchema }),
  ] as const;
}
type AnyAction = ReturnType<typeof actionsFor>[number]['schema'];
export type Action = z.infer<AnyAction>;

/** What the model may answer to this very context: nothing else exists for it. */
export function replySchemaFor(context: AssistContext) {
  const offered = actionsFor(context).filter(
    ({ name, isOffered }) => isOffered && context.can.includes(name),
  );
  const ask = z.strictObject({
    kind: z.literal('ask'),
    question: z.string().min(1).max(200),
    choices: z.array(z.string().min(1).max(80)).min(2).max(5),
  });
  const answer = z.strictObject({ kind: z.literal('answer') });
  // By name, not a plain union: an error then says which field is wrong.
  const action = z.discriminatedUnion(
    'do',
    offered.map(({ schema }) => schema) as unknown as readonly [AnyAction, ...AnyAction[]],
  );
  const actions = z.strictObject({
    kind: z.literal('act'),
    actions: z.array(action).min(1).max(8),
    // Whether the model wants to see the page once changed.
    again: z.boolean(),
  });
  return z.strictObject({
    say: z.string().min(1).max(600),
    result:
      offered.length > 0
        ? z.discriminatedUnion('kind', [actions, ask, answer])
        : z.discriminatedUnion('kind', [ask, answer]),
  });
}
export type Reply = z.infer<ReturnType<typeof replySchemaFor>>;

/** The same, for the providers: every key is required, and only the keywords that they document. */
export const replyJsonSchema = (context: AssistContext): object => {
  const { $schema, ...schema } = z.toJSONSchema(replySchemaFor(context), {
    override: ({ jsonSchema }) => {
      if (jsonSchema.oneOf) {
        jsonSchema.anyOf = jsonSchema.oneOf;
        delete jsonSchema.oneOf;
      }
      if (jsonSchema.const !== undefined) {
        jsonSchema.enum = [jsonSchema.const as string];
        delete jsonSchema.const;
      }
      // That of a date, which `format` says already: long, and not read by all.
      delete jsonSchema.pattern;
    },
  });
  return schema;
};
