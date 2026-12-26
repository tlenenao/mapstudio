import type { MapStyle } from '../api/styles.ts';
import type { LayerFacts } from '../map/layer.ts';
import { figuresIn, fold } from '../phrases/figures.ts';
import {
  type BlockOf,
  classMethodSchema,
  fieldSchema,
  idSchema,
  type LayerSetting,
  luminance,
  MAX_CLASSES,
  type PageTheme,
  type Palette,
  periodSchema,
  refSchema,
  type StyleSpec,
  type StyleType,
  styleSpecSchema,
  styleTypeSchema,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import {
  type AllowedStyles,
  DIVIDED,
  forOtherMeasure,
  type LayerPolicy,
  neutralLayer,
  ORDERED,
  type PaletteKey,
  type ProtectedLayer,
  paletteOf,
  palettesFor,
  policyFor,
  policyProblems,
  rgbOf,
  toType,
  typesFor,
} from '../style/index.ts';
import { mix } from '../style/palette.ts';
import { readable } from '../theme/colors.ts';
import { holdsAddress } from './address.ts';
import { act, keysOf, named, oneOf, orNull, text } from './shape.ts';

// ---- The changes of a style

// Where each one is on the wheel, in degrees.
const WHEEL = {
  ...{ red: 0, orange: 28, yellow: 50, lime: 85, green: 140, teal: 175 },
  ...{ cyan: 190, blue: 215, indigo: 245, purple: 275, magenta: 305, pink: 335 },
};
export type Hue = keyof typeof WHEEL;
/** What the model may say of a colour. The colour itself comes from the skin. */
export const HUES = Object.keys(WHEEL) as Hue[];
const PALETTES = ['sequential', 'diverging', 'series'] as const;
const paletteNameSchema = z.enum([...PALETTES, ...HUES]);
type PaletteName = z.infer<typeof paletteNameSchema>;
// By hand: the limits come from the person, on the histogram.
const METHODS = classMethodSchema.exclude(['manual']);

export type StyleChange =
  | { set: 'type'; to: StyleType }
  | { set: 'field'; to: string }
  | { set: 'method'; to: z.infer<typeof METHODS> }
  | { set: 'classes'; to: number }
  | { set: 'palette'; to: PaletteName }
  | { set: 'reversed'; to: boolean }
  | { set: 'opacity'; to: number }
  // Null: no longer divided.
  | { set: 'normalise'; to: string | null };
/** What a change needs to know beside the style: the same as the panel of the map. */
export type StyleRoom = AllowedStyles & { layer: LayerFacts; theme: PageTheme };

const kindIn = ({ fields }: LayerFacts, name: string | null) =>
  fields.find((field) => field.name === name)?.kind ?? null;

// Null for a grey, which has none.
function hueOf(color: string): number | null {
  const [r, g, b] = rgbOf(color) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const spread = high - low;
  if (spread < 0.15 * 255) return null;
  const sixth = high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
  return (sixth * 60 + 360) % 360;
}
const away = (color: string, hue: Hue): number => {
  const found = hueOf(color);
  if (found === null) return 360;
  const gap = Math.abs(found - WHEEL[hue]);
  return Math.min(gap, 360 - gap);
};
/** The palette of the skin that is the nearest to this hue. Null: nothing here may be coloured this way. */
function paletteNear(hue: Hue, type: StyleType, { theme, ...allowed }: StyleRoom): Palette | null {
  // Each category has its own colour.
  if (type === 'categories') return null;
  const keys = palettesFor(type, allowed);
  const strong: PaletteKey = ORDERED.includes(type) ? 'sequential' : 'strong';
  const { accent, primary } = theme.colors;
  const own = keys.includes('custom') ? [...theme.series, accent, primary] : [];
  const all: { palette: Palette; gap: number }[] = [
    // First, thus kept when another one is as near.
    ...(keys.includes(strong)
      ? [
          {
            palette: { kind: 'sequential' as const, reversed: false },
            gap: away(theme.palettes.sequential.at(-1) as string, hue),
          },
        ]
      : []),
    ...own.map((color) => ({
      palette: { kind: 'custom' as const, colors: [color] },
      gap: away(color, hue),
    })),
  ];
  return all.toSorted((a, b) => a.gap - b.gap)[0]?.palette ?? null;
}
function paletteNamed(name: PaletteName, { type, palette }: StyleSpec, room: StyleRoom): Palette | null {
  if (name !== 'sequential' && name !== 'diverging' && name !== 'series')
    return paletteNear(name, type, room);
  const isReversed = 'reversed' in palette && palette.reversed;
  const key: PaletteKey =
    name === 'series'
      ? name
      : name === 'diverging'
        ? isReversed
          ? 'diverging-reversed'
          : 'diverging'
        : !ORDERED.includes(type)
          ? 'strong'
          : isReversed
            ? 'reversed'
            : 'sequential';
  return palettesFor(type, room).includes(key) ? paletteOf(key, palette, () => []) : null;
}

function changed(spec: StyleSpec, change: StyleChange, room: StyleRoom): StyleSpec | null {
  const { layer } = room;
  const { type, palette } = spec;
  const isClassed = type === 'classes';
  switch (change.set) {
    case 'type': {
      const types = typesFor(layer.geometry, kindIn(layer, spec.field), room);
      return types.includes(change.to) ? toType(spec, change.to, spec.field, layer.geometry, room) : null;
    }
    case 'field': {
      const kind = kindIn(layer, change.to);
      if (kind === null) return null;
      const types = typesFor(layer.geometry, kind, room).filter((one) => one !== 'single');
      const usual = kind === 'text' ? 'categories' : 'classes';
      const next = ([type, usual, ...types] as const).find((one) => types.some((other) => other === one));
      return next ? toType(spec, next, change.to, layer.geometry, room) : null;
    }
    case 'method':
      return isClassed ? { ...spec, method: change.to, limits: null } : null;
    case 'classes': {
      const method = spec.method === 'manual' ? 'natural-breaks' : spec.method;
      return isClassed ? { ...spec, method, classes: change.to, limits: null } : null;
    }
    case 'palette': {
      const next = paletteNamed(change.to, spec, room);
      return next && { ...spec, palette: next };
    }
    case 'reversed':
      return ORDERED.includes(type) && 'reversed' in palette
        ? { ...spec, palette: { ...palette, reversed: change.to } }
        : null;
    case 'opacity':
      return { ...spec, opacity: change.to };
    case 'normalise': {
      const by = change.to;
      if (!DIVIDED.includes(type)) return null;
      if (by !== null && (by === spec.field || kindIn(layer, by) !== 'number')) return null;
      return {
        ...spec,
        ...forOtherMeasure(spec),
        normalise: by === null ? null : { by: 'field', field: by },
      };
    }
  }
}
/** The style once changed, as its panel would do. Null: this style, this layer or its policy has no such choice. */
export function changeSpec(spec: StyleSpec, change: StyleChange, room: StyleRoom): StyleSpec | null {
  return styleSpecSchema.safeParse(changed(spec, change, room)).data ?? null;
}

// The next grey is far from the one before.
const STEPS = [0, 8, 4, 2, 6, 1, 5, 3, 7];
/** The same style without a hue, for a print in black. Null: the colours may not be chosen here. */
export function inGrey(spec: StyleSpec, room: StyleRoom): StyleSpec | null {
  const { type, palette, outline } = spec;
  if (!palettesFor(type, room).includes('custom')) return null;
  const { background } = room.theme.colors;
  const [pale, strong] =
    luminance(background) < 0.18 ? (['#303030', '#e6e6e6'] as const) : (['#e6e6e6', '#1a1a1a'] as const);
  // The outline of an area tells it from the page. A line has none.
  const weak = room.layer.geometry === 'polygon' ? pale : readable(pale, background, 3);
  const isOrdered = ORDERED.includes(type);
  const colors = isOrdered
    ? [weak, strong]
    : type === 'categories'
      ? STEPS.map((step) => mix(weak, strong, step / (STEPS.length - 1)))
      : [readable('#737373', background, 3)];
  if (isOrdered && 'reversed' in palette && palette.reversed) colors.reverse();
  return {
    ...spec,
    palette: { kind: 'custom', colors },
    outline: outline && { ...outline, color: outline.color && readable('#737373', background, 3) },
  };
}

// ---- What the model knows of the layers

export const MAX_LAYERS = 10;
/** Beside maps, the blocks of a page are fewer: the schema of the answer holds 1,000 values. */
export const MAX_BLOCKS_BESIDE_MAPS = 36;
// Different fields, styles or values: of a layer, and of all of them together.
const MAX_LISTED = 20;
const fieldKeySchema = fieldSchema.refine((name) => !holdsAddress(name), { error: 'address or token' });
const fieldsSchema = z.array(fieldKeySchema).max(MAX_LISTED);
/**
 * The layers of the maps of a page. Not one of their rows, nor their address. The technical name of a field is told:
 * it is its key. A value is there only when the request holds its name.
 */
export const mapLayersSchema = z
  .array(
    z.strictObject({
      key: idSchema,
      block: idSchema,
      name: text(120),
      geometry: z.enum(['point', 'line', 'polygon']).nullable(),
      fields: z
        .array(named(fieldKeySchema).extend({ kind: z.enum(['number', 'text', 'date']) }))
        .max(MAX_LISTED),
      // What the policy of the layer lets choose.
      types: z.array(styleTypeSchema).max(20),
      palettes: z.array(paletteNameSchema).max(20),
      labels: fieldsSchema,
      filters: fieldsSchema,
      // Null: as in the web map, or written by an expert.
      style: z
        .strictObject({
          type: styleTypeSchema,
          field: fieldKeySchema.nullable(),
          normalise: fieldKeySchema.nullable(),
          method: classMethodSchema,
          classes: z.int().min(2).max(MAX_CLASSES),
          palette: z.enum([...PALETTES, 'custom']),
          reversed: z.boolean(),
          opacity: z.number().min(0).max(1),
        })
        .nullable(),
      // Of the library.
      styles: z.array(named(refSchema)).max(MAX_LISTED),
      values: z.array(named(idSchema).extend({ field: fieldKeySchema })).max(MAX_LISTED),
    }),
  )
  .max(MAX_LAYERS);
type MapLayer = z.infer<typeof mapLayersSchema>[number];

/** What the page knows of its maps, once they are open. */
export type MapsInput = {
  // By block.
  facts: ReadonlyMap<string, readonly LayerFacts[]>;
  policies: readonly LayerPolicy[];
  protectedLayers: readonly ProtectedLayer[];
  freeColors: boolean;
  labelFonts: readonly string[];
  // Those of the library that a layer can take.
  styles: readonly { block: string; layer: string; style: Pick<MapStyle, 'id' | 'version' | 'name'> }[];
  // Read by the browser, and only searched here for the words of the request.
  domains: readonly {
    block: string;
    layer: string;
    field: string;
    values: readonly { code: string | number; name: string }[];
  }[];
};
/** What the short keys stand for: never sent. */
export type KnownMaps = {
  layers: ReadonlyMap<string, { block: string; layer: string }>;
  values: ReadonlyMap<string, string | number>;
};

const wordsIn = (value: string) =>
  ` ${(
    fold(value)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).join(' ')} `;
/**
 * The layers of these maps, in their order. Never one that an indicator protects, even signed for its map, nor a
 * field that its policy closes.
 */
export function layersOf(
  maps: readonly BlockOf<'map'>[],
  request: string,
  input: MapsInput,
  nameFor: (name: string) => string,
): KnownMaps & { context: MapLayer[] } {
  const { policies, protectedLayers, freeColors, labelFonts } = input;
  const asked = wordsIn(request);
  // One letter would be in any sentence.
  const isAsked = (name: string) => wordsIn(name).length > 3 && asked.includes(wordsIn(name));
  // Without a policy, nobody has signed.
  const settings = { freeColors, labelFonts, protectedLayers };
  const isClosed = (setting: LayerSetting, facts: LayerFacts) =>
    policyProblems({ setting, facts }, [], settings).some(({ path }) => path === 'url');
  const drawn = maps.flatMap((block) =>
    (input.facts.get(block.id) ?? []).flatMap((facts) => {
      const { key, url, sublayers, problem } = facts;
      if (url === null || sublayers?.length !== 0 || problem !== null) return [];
      const setting = block.layers.find((one) => one.key === key) ?? neutralLayer(key, url);
      return isClosed(setting, facts) ? [] : [{ block: block.id, facts, spec: setting.style?.spec ?? null }];
    }),
  );
  const layers = new Map<string, { block: string; layer: string }>();
  const values = new Map<string, string | number>();
  const names = new Set<string>();
  let stylesLeft = MAX_LISTED;
  const context = drawn.slice(0, MAX_LAYERS).map(({ block, facts, spec }, i): MapLayer => {
    const { key: layer, geometry } = facts;
    const policy = policyFor(facts.url as string, policies);
    const allowed = { policy, freeColors };
    const has = (list: readonly string[] | null | undefined, name: string) => list?.includes(name) ?? true;
    const rankOf = ({ name, alias }: LayerFacts['fields'][number]) => {
      if (spec && [spec.field, spec.second, spec.normalise?.field].includes(name)) return 2;
      return isAsked(alias || name) ? 1 : 0;
    };
    const fields = facts.fields
      .toSorted((a, b) => rankOf(b) - rankOf(a))
      .flatMap(({ name, alias, kind }) => {
        const isOpen = has(policy?.labelFields, name) || has(policy?.filterFields, name);
        if (kind === 'other' || !isOpen || !fieldKeySchema.safeParse(name).success) return [];
        return { key: name, name: nameFor(alias || name), kind };
      })
      .slice(0, MAX_LISTED)
      .filter(({ key }) => names.has(key) || (names.size < MAX_LISTED && names.add(key)));
    const keys = keysOf(fields);
    const fieldOf = (name: string | null | undefined) => keys.find((key) => key === name) ?? null;
    const filters = keys.filter((name) => has(policy?.filterFields, name));
    const types = [null, ...new Set(fields.map(({ kind }) => kind))].flatMap((kind) =>
      typesFor(geometry, kind, allowed),
    );
    const palettes = new Set(types.flatMap((type) => palettesFor(type, allowed)));
    const hasHue = ['sequential', 'strong', 'custom'].some((one) => palettes.has(one as PaletteKey));
    const key = `l${i + 1}`;
    layers.set(key, { block, layer });
    const isHere = (one: { block: string; layer: string }) => one.block === block && one.layer === layer;
    const styles = input.styles.filter(isHere).slice(0, stylesLeft);
    stylesLeft -= styles.length;
    return {
      ...{ key, block, name: nameFor(facts.title), geometry, fields, filters },
      types: styleTypeSchema.options.filter((type) => types.includes(type)),
      palettes: [
        ...PALETTES.filter((one) => palettes.has(one) || (one === 'sequential' && palettes.has('strong'))),
        ...(hasHue ? HUES : []),
      ],
      labels: labelFonts.length > 0 ? keys.filter((name) => has(policy?.labelFields, name)) : [],
      style: spec && {
        ...{ type: spec.type, field: fieldOf(spec.field), normalise: fieldOf(spec.normalise?.field) },
        ...{ method: spec.method, classes: spec.classes, opacity: spec.opacity },
        ...{ palette: spec.palette.kind, reversed: 'reversed' in spec.palette && spec.palette.reversed },
      },
      styles: styles.map(({ style }) => ({ key: `${style.id}@${style.version}`, name: nameFor(style.name) })),
      values: input.domains
        .filter((one) => isHere(one) && filters.includes(one.field))
        .flatMap(({ field, values: all }) =>
          all.filter(({ name }) => isAsked(name)).map(({ code, name }) => ({ field, code, name })),
        )
        .slice(0, MAX_LISTED - values.size)
        .map(({ field, code, name }) => {
          const value = `v${values.size + 1}`;
          values.set(value, code);
          return { key: value, name: nameFor(name), field };
        }),
    };
  });
  return { context, layers, values };
}

// ---- What it may answer

export const MAP_ACTION_NAMES = [
  'set-style',
  'use-style',
  'filter-layer',
  'set-basemap',
  'set-labels',
  'print-in-grey',
] as const;

/** `maps`: the blocks. The lists are those of all the layers together: `mapProblems` says what crosses them. */
export function mapActions(maps: readonly string[], layers: readonly MapLayer[]) {
  const all = <T extends string>(list: (layer: MapLayer) => readonly T[]) =>
    [...new Set(layers.flatMap(list))].slice(0, MAX_LISTED);
  const keys = keysOf(layers);
  const fields = all((one) => keysOf(one.fields.filter(({ kind }) => kind !== 'date')));
  const numbers = all((one) => keysOf(one.fields.filter(({ kind }) => kind === 'number')));
  const types = all((one) => one.types);
  const palettes = all((one) => one.palettes);
  const filters = all((one) => one.filters);
  const labels = all((one) => one.labels);
  const styles = all((one) => keysOf(one.styles));
  const values = all((one) => keysOf(one.values));
  const about = { block: oneOf([...new Set(layers.map(({ block }) => block))]), layer: oneOf(keys) };
  const set = <N extends StyleChange['set'], S extends z.ZodType>(name: N, to: S) =>
    z.strictObject({ set: z.literal(name), to });
  const changes = [
    ...(types.length > 0 ? [set('type', z.enum(types as [StyleType, ...StyleType[]]))] : []),
    ...(fields.length > 0 ? [set('field', oneOf(fields))] : []),
    set('method', METHODS),
    set('classes', z.int().min(2).max(MAX_CLASSES)),
    ...(palettes.length > 0 ? [set('palette', z.enum(palettes as [PaletteName, ...PaletteName[]]))] : []),
    set('reversed', z.boolean()),
    set('opacity', z.number().min(0).max(1)),
    set('normalise', orNull(numbers)),
  ] as unknown as readonly [z.ZodType<StyleChange> & z.core.$ZodTypeDiscriminable];
  const tests = [
    ...(values.length > 0
      ? [z.strictObject({ is: z.literal('one-of'), values: z.array(oneOf(values)).min(1).max(MAX_LISTED) })]
      : []),
    // Both included. Null: no bound on this side.
    z.strictObject({ is: z.literal('between'), from: z.number().nullable(), to: z.number().nullable() }),
    // Those of the page, which the filter then follows. A period: this one, and always this one.
    z.strictObject({ is: z.literal('entity') }),
    z.strictObject({ is: z.literal('period'), period: periodSchema.nullable() }),
  ] as unknown as readonly [z.ZodType<FilterTest> & z.core.$ZodTypeDiscriminable];
  return [
    act('set-style', [keys], { ...about, change: z.discriminatedUnion('set', changes) }),
    act('use-style', [styles], { ...about, style: oneOf(styles) }),
    act('filter-layer', [filters], {
      ...about,
      field: oneOf(filters),
      test: z.discriminatedUnion('is', tests),
    }),
    // Null: as it is.
    act('set-basemap', [maps], {
      block: oneOf(maps),
      source: z.enum(['default', 'web-map', 'none']).nullable(),
      grey: z.boolean().nullable(),
    }),
    // Null: no label any more.
    act('set-labels', [labels], { ...about, field: orNull(labels) }),
    act('print-in-grey', [maps], { block: oneOf(maps) }),
  ] as const;
}
type FilterTest =
  | { is: 'one-of'; values: string[] }
  | { is: 'between'; from: number | null; to: number | null }
  | { is: 'entity' }
  | { is: 'period'; period: z.infer<typeof periodSchema> | null };
export type MapAction = z.infer<ReturnType<typeof mapActions>[number]['schema']>;

/** The numbers that this action writes. */
export function numbersOfMap(action: MapAction): number[] {
  if (action.do === 'set-style') {
    const { set, to } = action.change;
    if (set === 'opacity') return [to, Math.round(100 * to)];
    return set === 'classes' ? [to] : [];
  }
  if (action.do !== 'filter-layer' || action.test.is !== 'between') return [];
  return [action.test.from, action.test.to].flatMap((bound) => bound ?? []);
}

const TESTS: Record<MapLayer['fields'][number]['kind'], readonly FilterTest['is'][]> = {
  ...{ text: ['one-of', 'entity'], number: ['one-of', 'between', 'entity'], date: ['period'] },
};
/**
 * What crosses two lists, which a JSON Schema cannot say: where an action asks for what is not of its layer, or bounds
 * that the request does not hold.
 */
export function mapProblems(
  action: MapAction,
  layers: readonly MapLayer[],
  request: string,
): { code: 'schema' | 'figure'; path: string }[] {
  if (action.do === 'set-basemap')
    return action.source === null && action.grey === null ? [{ code: 'schema', path: '/source' }] : [];
  if (action.do === 'print-in-grey') return [];
  const refuse = (path: string, isWrong: boolean) => (isWrong ? [{ code: 'schema' as const, path }] : []);
  const layer = layers.find(({ key, block }) => key === action.layer && block === action.block);
  if (!layer) return refuse('/layer', true);
  switch (action.do) {
    case 'use-style':
      return refuse('/style', !keysOf(layer.styles).includes(action.style));
    case 'set-labels':
      return refuse('/field', action.field !== null && !layer.labels.includes(action.field));
    case 'set-style': {
      const { set, to } = action.change;
      const isKnown =
        set === 'type'
          ? layer.types.includes(to)
          : set === 'palette'
            ? layer.palettes.includes(to)
            : (set !== 'field' && set !== 'normalise') || to === null || keysOf(layer.fields).includes(to);
      return refuse('/change/to', !isKnown);
    }
    case 'filter-layer': {
      const { field, test } = action;
      const kind = layer.fields.find(({ key }) => key === field)?.kind;
      if (!kind || !layer.filters.includes(field)) return refuse('/field', true);
      if (!TESTS[kind].includes(test.is)) return refuse('/test/is', true);
      if (test.is === 'one-of') {
        const own = keysOf(layer.values.filter((one) => one.field === field));
        return refuse(
          '/test/values',
          test.values.some((value) => !own.includes(value)),
        );
      }
      if (test.is !== 'between') return [];
      const { from, to } = test;
      if ((from === null && to === null) || (from !== null && to !== null && from > to))
        return refuse('/test', true);
      return (['from', 'to'] as const).flatMap((end) =>
        figuresIn(String(test[end] ?? ''), request).length > 0
          ? [{ code: 'figure' as const, path: `/test/${end}` }]
          : [],
      );
    }
  }
}
