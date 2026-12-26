import type { LayerFacts } from '../map/layer.ts';
import { mapExtentSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';

// Between the browser, the service and the renderer: what an open map says of itself, for a page that is made without
// it. Never one of its rows.
const scale = z.number().min(0).nullable();
const text = z.string().max(2000);
const layerFactsSchema: z.ZodType<LayerFacts> = z.strictObject({
  key: text,
  url: text.nullable(),
  title: text,
  geometry: z.enum(['point', 'line', 'polygon']).nullable(),
  fields: z
    .array(z.strictObject({ name: text, alias: text, kind: z.enum(['number', 'text', 'date', 'other']) }))
    .max(2000),
  nameField: text.nullable(),
  isFiltered: z.exactOptional(z.boolean()),
  sublayers: z.array(text).max(2000).nullable(),
  visible: z.exactOptional(z.boolean()),
  group: z.exactOptional(text),
  isOn: z.exactOptional(z.boolean()),
  added: z.exactOptional(z.literal(true)),
  opacity: z.exactOptional(z.number().min(0).max(1)),
  above: z.exactOptional(z.number().min(0).max(1)),
  scales: z.exactOptional(z.strictObject({ min: scale, max: scale })),
  problem: z
    .enum(['forbidden', 'sign-in-needed', 'redirected', 'missing', 'unreachable', 'unsupported'])
    .nullable(),
  // None is left out, or the map that has it could not be printed.
} satisfies Record<keyof LayerFacts, z.ZodType>);
const { x, y, wkid } = mapExtentSchema.shape;
const size = z.number().min(0);
export const seenMapSchema = z.strictObject({
  // `original`: its drawing in the web map or in its service, as they write it.
  layers: z.array(z.strictObject({ facts: layerFactsSchema, original: z.unknown() })).max(500),
  attributions: z.array(z.string().max(10_000)).max(200),
  // Where its web map is by itself.
  home: z.strictObject({ x, y, wkid, width: size, height: size, scale: size.nullable() }).nullable(),
});
export type SeenMapFacts = z.infer<typeof seenMapSchema>;
