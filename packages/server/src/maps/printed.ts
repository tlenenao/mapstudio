import {
  addressesIn,
  canReadAddress,
  FEATURES,
  type FilterContext,
  hostOnly,
  isLayerAddress,
  KINDS,
  type LayerFacts,
  type LayerPolicy,
  type LayerSetting,
  labelingInfoOf,
  layerId,
  NO_ROWS,
  PUBLIC_KINDS,
  picturesIn,
  policyFor,
  type RefusalKind,
  type Source,
  serviceOf,
  shownIn,
  sublayersOf,
  whereOf,
} from '@mapstudio/core';
import { markOf } from './web-map.ts';

// The names that the print service gives to what a web map has under another one.
const PRINTED_KINDS: Partial<Record<string, string>> = {
  ...{ wms: 'WMS', wmts: 'WebTiledLayer', kml: 'KML' },
  ArcGISTiledImageServiceLayer: 'ArcGISImageServiceLayer',
};
const MAPS = 'ArcGISMapServiceLayer';
const IMAGES = 'ArcGISImageServiceLayer';
// What the print service would add to its own questions, or put in their place: nobody can say what it does of it.
const QUESTIONS = /^(?:where|layerDefs|layers|dynamicLayers|mosaicRule|definitionExpression)$/i;

// A picture that a service keeps for its symbols, and not one that it draws from rows.
const SYMBOL = /server(?:\/\d+)?\/images\/[\w.-]+$/i;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const objectIn = (value: unknown): Json => (isObject(value) ? value : {});
const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** A layer of a template. `shown`: as a layer of a web map, for the same judge. Null: only rows or a picture. */
export type Printed = { id: string; kind: string; layer: Json; isPicture: boolean; shown: Json | null };
/** Null: a kind that the map SDK never prints. */
export function printedLayer(layer: unknown): Printed | null {
  if (!isObject(layer)) return null;
  const id = typeof layer.id === 'string' ? layer.id : '';
  const isPicture = layer.type === 'image' || isObject(layer.featureCollection);
  const written = layer.layerType || layer.type || FEATURES;
  if (typeof written !== 'string') return null;
  if (isPicture) {
    const isBare = addressesIn(layer, FEATURES)?.length === 0;
    return { id, kind: written, layer, isPicture, shown: isBare ? null : { ...layer, layerType: FEATURES } };
  }
  const kind = PRINTED_KINDS[written] ?? written;
  if (PUBLIC_KINDS.has(kind)) {
    const isBare = addressesIn(layer, kind)?.length === 0;
    // With an address, the print service may read it.
    return { id, kind, layer, isPicture, shown: { ...layer, layerType: isBare ? kind : FEATURES } };
  }
  // Its layers are printed apart.
  if (!KINDS.has(kind) || kind === 'GroupLayer') return null;
  // Servers that want a token, unless one is a layer.
  const tokens = Array.isArray(layer.additionalTokens) ? layer.additionalTokens : [];
  const additionalTokens = tokens.filter((one) => canReadAddress(textOf(objectIn(one).url)));
  return { id, kind, layer, isPicture, shown: { ...layer, layerType: kind, additionalTokens } };
}

/** Whether a template holds a popup. It has nothing to do on paper, and it tells rows. */
export function holdsPopup(value: unknown): boolean {
  const stack = [value];
  while (stack.length > 0) {
    const one = stack.pop();
    if (typeof one !== 'object' || one === null) continue;
    for (const [key, child] of Object.entries(one)) {
      if (/^popup(?:Info|Template)$/i.test(key) && child) return true;
      stack.push(child);
    }
  }
  return false;
}

/** Whether this layer of the map may be the one that is printed. */
function isFrom({ id, kind, isPicture, shown }: Printed, source: Source): boolean {
  const isNamed = source.key !== '' && source.key === id;
  // The SDK gives several drawings of one layer its name and a number, or a name of its own.
  if (isPicture && !shown) return source.hasRows || (source.key !== '' && id.startsWith(source.key));
  const addresses = shown && addressesIn(shown, kind);
  const isSameKind = kind === (PRINTED_KINDS[source.kind] ?? source.kind);
  // The map does not say what it draws: see `unknown-source`.
  if (!source.from || !addresses) return false;
  if (addresses.length === 0) return isSameKind && source.from.length === 0 && !source.hasRows;
  const known = new Set(source.from);
  return addresses.every((address) => {
    const service = serviceOf(address, kind);
    if (known.has(markOf(service))) return true;
    // A map may name a service, whose first layer the browser then draws.
    if (canReadAddress(address)) return known.has(markOf(service.slice(0, service.lastIndexOf('/') + 1)));
    // A server says from where it draws: the map may not.
    return isNamed && isSameKind && !/server$/.test(service) && known.has(markOf(hostOnly(service)));
  });
}

/** The filter in its group, as the page writes it. Null: there is no such group. */
const inGroup = (sql: string) => (sql.startsWith('(') && sql.endsWith(')') ? sql.slice(1, -1).trim() : null);
/** Whether nothing in this group changes what comes after it. */
function isClosed(inside: string): boolean {
  const sql = `(${inside})`;
  let depth = 0;
  // Texts, and names between double quotes.
  const bare = sql.replace(/'[^']*'|"[^"]*"/g, '');
  if (/['"]|--|\/\*/.test(bare) || !bare.startsWith('(') || !bare.endsWith(')')) return false;
  for (const [i, sign] of [...bare].entries()) {
    if (sign === '(') depth++;
    else if (sign === ')') depth--;
    if (depth < 0 || (depth === 0 && i < bare.length - 1)) return false;
  }
  return depth === 0;
}
/** `(…) AND `: the group, without its signs. */
const beforeAnd = (sql: string) =>
  sql === '' ? '' : sql.endsWith(' AND ') ? inGroup(sql.slice(0, -' AND '.length)) : null;
const KINDS_OF_FIELD = [
  'text',
  'number',
  'date',
  'other',
] as const satisfies LayerFacts['fields'][number]['kind'][];
/**
 * What comes before the filter of a setting: another one, in its group, or `''`. The end is what `whereOf` writes, all
 * of it. Null: this is not there. The service does not know the fields: their kind is one of four, and the case of
 * their name is that of the layer.
 */
function withoutSetting(
  sql: string,
  filters: LayerSetting['filters'],
  context: FilterContext,
): string | null {
  const writings = filters.map((filter) => {
    const { field } = filter;
    const write = (name: string) =>
      KINDS_OF_FIELD.flatMap((kind) => {
        try {
          return [whereOf([filter], [{ name, alias: name, kind }], context)];
        } catch {
          return [];
        }
      });
    return { field, write, usual: write(field) };
  });
  if (writings.some(({ usual }) => usual.length === 0)) return null;
  const wanted = writings.filter(({ usual }) => !usual.includes(''));
  if (wanted.length === 0) return sql;
  if (!sql.endsWith(')')) return null;
  let rest = sql.slice(0, -1);
  for (const [i, { field, write, usual }] of [...wanted.entries()].toReversed()) {
    const found = usual.find(({ length }) => {
      const end = rest.slice(-length);
      const name = end.slice(1, 1 + field.length);
      return name.toLowerCase() === field.toLowerCase() && write(name).includes(end);
    });
    if (!found) return null;
    rest = rest.slice(0, -found.length);
    if (i === 0) break;
    if (!rest.endsWith(' AND ')) return null;
    rest = rest.slice(0, -5);
  }
  if (!rest.endsWith('(')) return null;
  rest = rest.slice(0, -1);
  return beforeAnd(rest);
}
/** `own`: the marks of the filters that the map has for this layer, `''` for none. */
function isFiltered(
  sql: string,
  own: readonly string[],
  setting: LayerSetting | undefined,
  { contexts, isAtlas }: Pick<Rules, 'contexts' | 'isAtlas'>,
  mayFilter: boolean,
): boolean {
  if (sql === '1=0') return true;
  const filters = setting?.filters ?? [];
  // With nothing after it, the filter may have no group.
  let rests: (string | null)[] = [sql, inGroup(sql)];
  // The service writes them, page by page.
  if (isAtlas && filters.length > 0)
    rests = [sql.endsWith(NO_ROWS) ? beforeAnd(sql.slice(0, -NO_ROWS.length)) : null];
  else if (filters.length > 0) rests = contexts.map((context) => withoutSetting(sql, filters, context));
  return rests.some((rest) => {
    if (rest === null) return false;
    if (rest !== '' && own.includes(markOf(rest))) return true;
    if (own.length > 0 && !own.includes('')) return false;
    // Of the service, perhaps: the map does not say it. Nothing can be wider than no filter at all.
    return rest === '' || (mayFilter && (rest === sql || isClosed(rest)));
  });
}
/** Whether a map image, or one of its layers alone, shows none that the map hides. */
function isAsShown({ kind, layer }: Printed, { shown, hidden = [] }: Source): boolean {
  // However its address is written.
  const alone = /\/(\d+)$/.exec(serviceOf(textOf(layer.url), FEATURES))?.[1];
  if (alone !== undefined && !(shown ? shown.includes(alone) : !hidden.includes(alone))) return false;
  if (kind !== MAPS) return true;
  const printed = [...(shownIn(layer) ?? []), ...sublayersOf(layer).map(({ number }) => number)];
  // Without a word, the service shows those that it wants.
  if (printed.length === 0) return !shown && hidden.length === 0;
  return printed.every((number) => (shown ? shown.includes(number) : !hidden.includes(number)));
}
function isAsFiltered({ kind, layer }: Printed, source: Source, rules: Rules): boolean {
  const setting = source.isBase ? undefined : rules.settings.get(source.key);
  const has = source.filters.some(([, mark]) => mark !== '');
  // The rows of an image, or an image of rows, which has not their filters.
  if ((has || setting?.filters.length) && kind !== (PRINTED_KINDS[source.kind] ?? source.kind)) return false;
  const mayFilter = (address: string) => !policyFor(address, rules.policies)?.filterFields;
  const url = textOf(layer.url);
  if (kind === MAPS) {
    if (!has) return true;
    const printed = sublayersOf(layer);
    const shown = shownIn(layer) ?? [];
    if (printed.length === 0 || shown.some((id) => !printed.some(({ number }) => number === id)))
      return false;
    return printed.every(({ number, definition }) => {
      const own = source.filters.filter(([one]) => one === number).map(([, mark]) => mark);
      const sql = textOf(definition.definitionExpression);
      return isFiltered(sql, own, undefined, rules, mayFilter(`${url}/${number}`));
    });
  }
  const rule = layer.mosaicRule;
  const sql =
    kind === IMAGES && (rule || source.kind === IMAGES)
      ? textOf(objectIn(rule).where)
      : textOf(objectIn(layer.layerDefinition).definitionExpression);
  const own = source.filters.map(([, mark]) => mark);
  return isFiltered(sql, own, setting, rules, !isLayerAddress(url) || mayFilter(url));
}

// The name of a value in place of its code. Under one of these names, a script may also hide its own function.
const NAMING = 'DomainName|DomainCode';
const NAMED = new RegExp(
  `(?<![\\p{L}\\p{N}_.])(?:${NAMING})\\s*\\(\\s*\\$feature\\s*,\\s*(?:"([^"\\\\]*)"|'([^'\\\\]*)')`,
  'giu',
);
const IS_NAMING = new RegExp(NAMING, 'i');
// Twenty times what a setting may hold. A label is short.
const MAX_LABEL = 10_000;
/** The fields that a script reads. Null: it may read others. */
function fieldsOfScript(text: string): string[] | null {
  if (text.length > MAX_LABEL) return null;
  const fields: string[] = [];
  const script = text.replace(NAMED, (_, a, b) => {
    fields.push(a ?? b);
    return '(';
  });
  if (IS_NAMING.test(script)) return null;
  const rest = script.replace(
    /\$feature\s*(?:\.\s*([\p{L}\p{N}_]+)|\[\s*(?:"([^"\\]*)"|'([^'\\]*)')\s*\])/giu,
    (_, a, b, c) => {
      fields.push(a ?? b ?? c);
      return '';
    },
  );
  return /\$(?!\{)/.test(rest) ? null : fields;
}
/** The fields between two signs, none of which is alone. Null: it may show others. */
function within(text: string, signs: RegExp): string[] | null {
  if (text.length > MAX_LABEL) return null;
  const fields: string[] = [];
  const rest = text.replace(signs, (_, field) => {
    fields.push(field);
    return '';
  });
  return /[[\]{}]/.test(rest) ? null : fields;
}
const WORDS = /^(?:and|or|not|in|is|null|like|between|timestamp|date|true|false|\d.*)$/i;
/** The fields that the labels of a layer show or follow. Null: any of them. */
function labelledFields(layer: unknown): string[] | null {
  const fields: (string[] | null)[] = [];
  const stack = [{ value: layer, isLabel: false }];
  for (let one = stack.pop(); one; one = stack.pop()) {
    const { value, isLabel } = one;
    if (typeof value !== 'object' || value === null) continue;
    const { propertyName, labelExpression, where } = value as Json;
    // A symbol may write a text too.
    const isText = isLabel || /^textstring$/i.test(textOf(propertyName));
    if (isLabel) {
      fields.push(within(textOf(labelExpression), /[[{]([^[\]{}]+)[\]}]/g));
      const names = within(textOf(where).replace(/'[^']*'/g, ' '), /([\p{L}_][\p{L}\p{N}_.]*)/gu);
      fields.push(names?.filter((word) => !WORDS.test(word)) ?? null);
    }
    for (const [key, child] of Object.entries(value)) {
      if (isText && key === 'expression') fields.push(fieldsOfScript(textOf(child)));
      if (isText && key === 'value') fields.push(within(textOf(child), /\{([^{}]+)\}/g));
      stack.push({ value: child, isLabel: isText || key === 'labelingInfo' });
    }
  }
  return fields.includes(null) ? null : fields.flatMap((some) => some ?? []);
}
/** Whether the labels are those that the page writes. Those of the web map, or of its service, follow the policy only. */
function isAsWritten({ kind, layer }: Printed, labels: LayerSetting['labels']): boolean {
  if (!labels || kind !== FEATURES || layer.showLabels === false) return true;
  const { labelingInfo } = objectIn(objectIn(layer.layerDefinition).drawingInfo);
  // Their text does not change with the shape, nor with the scale.
  const written = labels === 'none' ? [] : labelingInfoOf(labels, 'point');
  const [wanted] = written.map((one) => objectIn(objectIn(one).labelExpressionInfo).expression);
  return [labelingInfo ?? []].flat().every((one) => {
    const { labelExpressionInfo, labelExpression } = objectIn(one);
    const { expression, value } = objectIn(labelExpressionInfo);
    if (wanted === undefined || expression !== wanted || value) return false;
    // The SDK writes the old way too, when it can.
    const fields = fieldsOfScript(textOf(wanted)) ?? [];
    return !labelExpression || fields.some((field) => labelExpression === `[${field}]`);
  });
}
function isLabelled({ kind, layer }: Printed, address: string, policies: Rules['policies']): boolean {
  // The print service may not know this word for an image: its layers say it.
  if (layer.showLabels === false && kind !== MAPS) return true;
  const url = textOf(layer.url);
  const parts =
    kind === MAPS
      ? sublayersOf(layer).map(({ number, definition }) => ({
          address: `${url}/${number}`,
          value: definition,
        }))
      : [{ address, value: layer as unknown }];
  return parts.every(({ address, value }) => {
    const allowed = canReadAddress(address) ? policyFor(address, policies)?.labelFields : null;
    if (!allowed) return true;
    const names = new Set(allowed.map((name) => name.toLowerCase()));
    return labelledFields(value)?.every((field) => names.has(field.trim().toLowerCase())) ?? false;
  });
}

/** The names of all that a layer would ask, but for what it says of itself. */
function questionsOf(layer: Json, kind: string): string[] {
  const { layers, mosaicRule, ...more } = layer;
  const own = kind === MAPS ? more : kind === IMAGES ? { ...more, layers } : { ...more, layers, mosaicRule };
  const [, ...asked] = textOf(layer.url).split(/[?#]/);
  return [
    ...Object.keys(own).filter((key) => own[key as keyof typeof own] !== undefined),
    ...[layer.customParameters, layer.customLayerParameters].flatMap((all) => Object.keys(objectIn(all))),
    ...new URLSearchParams(asked.join('&')).keys(),
  ];
}

export type Rules = {
  /** All that the map draws, or why the service could not see it: what cannot be compared is refused. */
  sources: readonly Source[] | 'map-not-seen' | 'map-too-large';
  settings: ReadonlyMap<string, LayerSetting>;
  policies: readonly LayerPolicy[];
  /** Those that the page may have been made with. */
  contexts: readonly FilterContext[];
  isAtlas: boolean;
};
/** Why this layer is not one that the map shows. `address`: of the layer whose rows it holds, when it does not say it. */
export function printProblem(printed: Printed, address: string, rules: Rules): RefusalKind | null {
  const { kind, layer, isPicture } = printed;
  // An atlas has another place and another filter for each page: its rows would be those of one of them.
  if (isPicture && rules.isAtlas) return 'unknown-source';
  const isAsked = [MAPS, IMAGES, FEATURES].includes(kind);
  const { source: other } = objectIn(layer.layerDefinition);
  // Another layer of the same service, or a table.
  if (other && isLayerAddress(textOf(layer.url))) return 'other-layer';
  const { sources } = rules;
  if (typeof sources === 'string') return sources;
  const drawn = new Set(sources.flatMap(({ pictures = [] }) => pictures));
  if (picturesIn(layer, kind).some((one) => !SYMBOL.test(one) && !drawn.has(markOf(one))))
    return 'other-layer';
  const from = sources.filter((source) => isFrom(printed, source));
  if (from.length === 0) {
    const isUnknown = sources.some(({ key, from }) => !from && (key === '' || key === printed.id));
    return isUnknown ? 'unknown-source' : 'other-layer';
  }
  if (!isPicture) {
    const shown = from.filter((source) => isAsShown(printed, source));
    if (shown.length === 0) return 'other-layer';
    if (!shown.some((source) => isAsFiltered(printed, source, rules))) return 'filter';
  }
  if (isAsked && questionsOf(layer, kind).some((key) => QUESTIONS.test(key.trim()))) return 'filter';
  const setting = rules.settings.get(printed.id);
  if (setting && !isPicture && !isAsWritten(printed, setting.labels)) return 'label';
  return isLabelled(printed, textOf(layer.url) || address, rules.policies) ? null : 'label';
}

/** Of an added layer. */
export const addedSource = ({ key, url }: LayerSetting): Source => ({
  ...{ key, kind: FEATURES, isBase: false, filters: [] },
  from: url === null ? null : [markOf(layerId(url))],
});
