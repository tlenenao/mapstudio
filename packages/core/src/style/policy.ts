import { withPageThreshold } from '../disclosure/threshold.ts';
import type { LayerFacts } from '../map/layer.ts';
import {
  canReadAddress,
  exactLayer,
  hostOf,
  isVectorTiles,
  isWholeService,
  layerId,
  sameLayer,
  sameTarget,
  type Target,
  targetOf,
} from '../schema/address.ts';
import { idSchema } from '../schema/common.ts';
import { fieldSchema, type Indicator } from '../schema/indicator.ts';
import { type LayerSetting, layerUrlSchema } from '../schema/map.ts';
import type { Renderer } from '../schema/renderer.ts';
import { styleTypeSchema } from '../schema/style.ts';
import { z } from '../schema/zod.ts';

// What the person in charge of the data allows for a layer. Null: no limit.
export const layerPolicySchema = z.strictObject({
  id: idSchema,
  version: z.int().min(1).max(999_999),
  layer: layerUrlSchema,
  types: z.array(styleTypeSchema).max(20).nullable(),
  palettes: z
    .array(z.enum(['sequential', 'diverging', 'series', 'custom']))
    .max(10)
    .nullable(),
  // Points.
  size: z
    .strictObject({ min: z.number().min(0), max: z.number().min(0) })
    .refine(({ min, max }) => min <= max, { error: 'from the smallest to the largest' })
    .nullable(),
  labelFields: z.array(fieldSchema).max(500).nullable(),
  filterFields: z.array(fieldSchema).max(500).nullable(),
  expert: z.boolean(),
  // The indicators that hide small numbers of this layer, and although which its rows may be drawn. Signed for
  // a threshold, or a lower one. An indicator that is not here, or that hides more since, closes the layer again.
  showsProtected: z
    .array(z.strictObject({ indicator: idSchema, threshold: z.int().min(3).max(1000) }))
    .max(200),
});
export type LayerPolicy = z.infer<typeof layerPolicySchema>;

// A layer that this indicator reads while it hides the numbers under its threshold.
export const protectedLayerSchema = z.strictObject({
  url: z.string(),
  indicator: z.string(),
  name: z.string(),
  threshold: z.int(),
});
export type ProtectedLayer = z.infer<typeof protectedLayerSchema>;

type Reader = Pick<Indicator, 'id' | 'name' | 'disclosureThreshold'> & {
  source: { layerUrl: string };
  references: readonly { source: { layerUrl: string } | null }[];
};
/**
 * The layers whose rows an indicator reads while it hides its small numbers. Every version counts: see `readersOf`.
 * An indicator without a threshold has one for its figures when it is compared to a protected layer: the map of its
 * own layer then follows the same rule. It is the one to sign for, unless the layer has as much by itself.
 * Of the versions of an indicator, the one that hides the most of a layer is the one to sign for.
 */
export function protectedLayers(indicators: readonly Reader[]): ProtectedLayer[] {
  const raised = withPageThreshold(
    indicators.map((indicator) => ({ indicator, spread: false })),
    [],
  );
  const all = indicators.map(({ id, name, source, references, disclosureThreshold: own }, i) => ({
    ...{ id, name, own: own ?? 0, shared: raised[i]?.disclosureThreshold ?? 0 },
    urls: [source, ...references.map((one) => one.source)].flatMap((one) => (one ? [one.layerUrl] : [])),
  }));
  const highest = new Map<string, number>();
  for (const { own, urls } of all)
    for (const url of urls) highest.set(layerId(url), Math.max(highest.get(layerId(url)) ?? 0, own));
  const found = new Map<string, ProtectedLayer>();
  for (const { id: indicator, name, own, shared, urls } of all) {
    const isLinked = new Set(urls.map(layerId)).size > 1;
    for (const url of urls) {
      const threshold = isLinked && (highest.get(layerId(url)) ?? 0) < shared ? shared : own;
      const key = JSON.stringify([indicator, url]);
      if (threshold > (found.get(key)?.threshold ?? 0)) found.set(key, { url, indicator, name, threshold });
    }
  }
  return [...found.values()];
}

/** A signature that no longer opens what it was given for. */
export const signatureSchema = z.strictObject({
  policy: idSchema,
  layer: layerUrlSchema,
  indicator: idSchema,
  name: z.string(),
  // The threshold that was signed for, and that of the indicator now.
  signed: z.int(),
  threshold: z.int(),
  // `source`: no version of the indicator reads this layer.
  reason: z.enum(['threshold', 'source']),
});
export type Signature = z.infer<typeof signatureSchema>;

/** To look at again after an indicator has changed. One that hides less, or nothing, needs no new signature. */
export const signaturesToReview = (
  policies: readonly Pick<LayerPolicy, 'id' | 'layer' | 'showsProtected'>[],
  indicators: Parameters<typeof protectedLayers>[0],
): Signature[] => {
  const layers = protectedLayers(indicators);
  return policies.flatMap(({ id: policy, layer, showsProtected }) =>
    showsProtected.flatMap(({ indicator, threshold: signed }) => {
      const read = layers.filter((one) => one.indicator === indicator);
      const here = read.filter(({ url }) => sameLayer(url, layer));
      const isRead = here.length > 0;
      const [highest] = (isRead ? here : read).toSorted((a, b) => b.threshold - a.threshold);
      if (!highest) return [];
      const { name, threshold } = highest;
      if (isRead && threshold <= signed) return [];
      const reason = isRead ? ('threshold' as const) : ('source' as const);
      return [{ policy, layer, indicator, name, signed, threshold, reason }];
    }),
  );
};

// A list of the catalogue is read once for all the layers of a map, and not once for each.
function readOnce<T, R>(read: (list: readonly T[]) => R): (list: readonly T[]) => R {
  const known = new WeakMap<readonly T[], { read: R }>();
  return (list) => {
    const found = known.get(list) ?? { read: read(list) };
    known.set(list, found);
    return found.read;
  };
}
const byAddress = readOnce((policies: readonly LayerPolicy[]) =>
  Map.groupBy(policies, ({ layer }) => exactLayer(layer)),
);
const policiesAt = (address: string, policies: readonly LayerPolicy[]): readonly LayerPolicy[] => {
  const exact = exactLayer(address);
  return exact === null ? [] : (byAddress(policies).get(exact) ?? []);
};
const byService = readOnce((policies: readonly LayerPolicy[]) =>
  Map.groupBy(policies, ({ layer }) => targetOf(layer)?.service),
);
const targetsOf = readOnce((layers: readonly ProtectedLayer[]) =>
  layers.map((one) => ({ one, host: hostOf(one.url), target: targetOf(one.url) })),
);

/** The policy of the layer at this address: its own, or that of its other door. */
export function policyFor(address: string, policies: readonly LayerPolicy[]): LayerPolicy | null {
  const target = targetOf(address);
  if (!target) return null;
  return (
    policiesAt(address, policies)[0] ??
    byService(policies)
      .get(target.service)
      ?.find(({ layer }) => sameLayer(address, layer)) ??
    null
  );
}

// By every policy of this exact address.
function isSigned(address: string, one: ProtectedLayer, policies: readonly LayerPolicy[]): boolean {
  const own = policiesAt(address, policies);
  return (
    own.length > 0 &&
    own.every(({ showsProtected }) =>
      showsProtected.some(
        ({ indicator, threshold }) => indicator === one.indicator && one.threshold <= threshold,
      ),
    )
  );
}

// Points. A variable replaces the size of the symbols.
function drawnSizes(renderer: Renderer): number[] {
  if (renderer.type === 'heatmap' || renderer.type === 'dotDensity') return [];
  const variable = renderer.visualVariables?.find((one) => one.type === 'sizeInfo');
  if (variable) {
    const { minDataValue, maxDataValue, minSize, maxSize } = variable;
    // The schema wants stops, or the four numbers.
    const stops = variable.stops ?? [
      { value: minDataValue as number, size: minSize as number },
      { value: maxDataValue as number, size: maxSize as number },
    ];
    const last = stops.at(-1) as (typeof stops)[number];
    // The area, or the size, follows the value, from nothing for zero.
    const follows = (power: number) =>
      stops.every(
        ({ value, size }) => Math.abs(size - last.size * (value / last.value) ** power) <= 0.01 * last.size,
      );
    const isProportional = stops[0]?.value === 0 && (follows(0.5) || follows(1));
    // No smallest size can be asked of it, only a largest one.
    return isProportional ? [last.size] : stops.map(({ size }) => size);
  }
  const symbols =
    renderer.type === 'simple'
      ? [renderer.symbol]
      : [
          renderer.defaultSymbol,
          ...(renderer.type === 'uniqueValue' ? renderer.uniqueValueInfos : renderer.classBreakInfos).map(
            ({ symbol }) => symbol,
          ),
        ];
  return symbols.flatMap((symbol) => (symbol?.type === 'esriSMS' ? [symbol.size] : []));
}

// Those of `PolicyProblem`. `map-not-seen`: the Portal did not show the map, and something is protected.
// `map-too-large`: the same, for good. `too-many-maps`: in one page.
// `too-long`: with `map-refused`, too many drawings for the PDF of a printer.
export const refusalKindSchema = z.enum([
  ...(['type', 'palette', 'size', 'label', 'filter', 'expert', 'protected'] as const),
  ...(['unknown-source', 'other-layer', 'unreadable-source', 'map-not-seen'] as const),
  ...(['map-too-large', 'too-many-maps', 'too-long'] as const),
]);
export type RefusalKind = z.infer<typeof refusalKindSchema>;

export type PolicyProblem =
  | {
      // From the setting of the layer: `style.spec.type`, `filters.0.field`.
      path: string;
      // `protected`: an indicator hides small numbers of this layer.
      // `unknown-source`: nobody can say what it draws, and it is on the host of a protected layer.
      // `other-layer`: the web map no longer draws the layer that the setting was made for.
      kind:
        | 'type'
        | 'palette'
        | 'size'
        | 'label'
        | 'filter'
        | 'expert'
        | 'protected'
        | 'unknown-source'
        | 'other-layer';
    }
  // The layer of this indicator has an address that cannot be read: it may be this one. The indicator is to correct.
  | { path: 'url'; kind: 'unreadable-source'; indicator: string; name: string };
type Seen = Pick<LayerFacts, 'url' | 'sublayers'>;

// The address of a feature layer, the only one that a setting holds.
const featureLayer = ({ url, sublayers }: Seen): string | null =>
  url !== null && sublayers?.length === 0 && canReadAddress(url) && !isWholeService(url) ? url : null;

// The SDK draws the raw rows: whatever the style, hidden or not.
function sourceProblems(
  url: string | null,
  facts: Seen | 'map-not-seen',
  policies: readonly LayerPolicy[],
  layers: readonly ProtectedLayer[],
): PolicyProblem[] {
  const map = facts === 'map-not-seen' ? { url: null, sublayers: [] } : facts;
  const list = map.sublayers ?? [];
  // An image, tiled or not, or a source that cannot be read: judged by its leaves when they are known.
  const image = map.url !== null && (isWholeService(map.url) || !canReadAddress(map.url));
  // Vector tiles are prepared ones, not the rows of a layer: an internal basemap is often on the same host.
  const tiles = map.url !== null && isVectorTiles(map.url) && !canReadAddress(map.url);
  const noLeaves = map.sublayers === null || (image && !tiles && list.length === 0);
  const seen = map.url !== null && !tiles && !(image && list.length > 0) ? [map.url] : [];
  const addresses = [...(url === null ? [] : [url]), ...seen, ...list];
  // A map may hold 1000 addresses, and the catalogue as many protected layers: each address is read once.
  const services = new Map<string, { address: string; to: Target }[]>();
  const hosts = new Set<string | null>();
  for (const address of new Set(addresses)) {
    const to = targetOf(address);
    if (!to) hosts.add(hostOf(address));
    else if (services.has(to.service)) services.get(to.service)?.push({ address, to });
    else services.set(to.service, [{ address, to }]);
  }
  // A null host may be any of them.
  if (noLeaves) hosts.add(map.url === null ? null : hostOf(map.url));
  let met = false;
  let unknown = false;
  const unreadable = new Map<string, PolicyProblem>();
  for (const { one, host, target } of targetsOf(layers)) {
    unknown ||= hosts.size > 0 && (host === null || hosts.has(null) || hosts.has(host));
    if (target) {
      met ||= (services.get(target.service) ?? []).some(
        ({ address, to }) => sameTarget(to, target) && !isSigned(address, one, policies),
      );
      continue;
    }
    const { indicator, name } = one;
    if (unreadable.has(indicator)) continue;
    if ([...services.values()].some((all) => all.some(({ address }) => !isSigned(address, one, policies))))
      unreadable.set(indicator, { path: 'url', kind: 'unreadable-source', indicator, name });
  }
  const problems: PolicyProblem[] = [];
  if (met) problems.push({ path: 'url', kind: 'protected' });
  else if (unknown) problems.push({ path: 'url', kind: 'unknown-source' });
  problems.push(...unreadable.values());
  if (facts !== 'map-not-seen') {
    // `http`, a final slash or a query do not make another layer.
    const now = featureLayer(facts);
    if (url === null || now === null ? url !== now : !sameLayer(url, now))
      problems.push({ path: 'url', kind: 'other-layer' });
  }
  return problems;
}

/**
 * What the policies refuse in one layer of a map. The panel, the service and the export all call it.
 *
 * To call for EVERY layer of the map, not only for those of the definition: a layer of the web map that has no
 * setting is drawn too, and so are those of the basemap. Give them `neutralLayer(key, url)`,
 * with a null `url` for what is not a feature layer: group, map image, tiles, WMS.
 *
 * `facts`: what the map says of the layer, always given by the browser. `map-not-seen` is for the service only: it
 * judges the address of the setting. Without one it can judge neither the source nor the limits of the policy, and
 * leaves them to the browser.
 *
 * What cannot be seen from here: a protected layer behind another name of its host, a proxy on another host or another service on
 * the same data. A WMS, a tiled map or any other image is refused on the host of a protected layer only, unless its
 * leaves are known. `VectorTileServer` is allowed there by name: tiles made from a protected layer would pass.
 */
export function policyProblems(
  { setting, facts }: { setting: LayerSetting; facts: Seen | 'map-not-seen' },
  policies: readonly LayerPolicy[],
  settings: {
    freeColors: boolean;
    labelFonts: readonly string[];
    protectedLayers: readonly ProtectedLayer[];
  },
): PolicyProblem[] {
  const { url, style, labels, filters } = setting;
  // A setting that lacks its address does not escape the limits.
  const address = url ?? (facts === 'map-not-seen' ? null : featureLayer(facts));
  const policy = address === null ? null : policyFor(address, policies);
  const problems = sourceProblems(url, facts, policies, settings.protectedLayers);
  const refuse = (kind: Exclude<PolicyProblem['kind'], 'unreadable-source'>, path: string) =>
    problems.push({ path, kind });

  if (style) {
    const { spec, renderer } = style;
    if (!spec) {
      if (!(policy?.expert ?? settings.freeColors)) refuse('expert', 'style.renderer');
    } else {
      if (policy?.types && !policy.types.includes(spec.type)) refuse('type', 'style.spec.type');
      const { kind } = spec.palette;
      if (
        (kind === 'custom' && !settings.freeColors) ||
        (policy?.palettes && !policy.palettes.includes(kind))
      )
        refuse('palette', 'style.spec.palette');
    }
    if (policy?.size) {
      const { min, max } = policy.size;
      const outside = (size: number) => size < min || size > max;
      const before = problems.length;
      // The other types keep sizes that they do not use.
      if (spec?.type === 'size' || spec?.type === 'color-size')
        for (const end of ['min', 'max'] as const)
          if (outside(spec.size[end])) refuse('size', `style.spec.size.${end}`);
      if (problems.length === before && drawnSizes(renderer).some(outside)) refuse('size', 'style.renderer');
    }
  }

  if (labels && labels !== 'none') {
    const { text, font } = labels;
    if (!settings.labelFonts.includes(font)) refuse('label', 'labels.font');
    if (policy?.labelFields) {
      // An expression may read any field.
      if (text.from === 'arcade') refuse('label', 'labels.text.expression');
      else if (!policy.labelFields.includes(text.field)) refuse('label', 'labels.text.field');
    }
  }
  filters.forEach(({ field }, f) => {
    if (policy?.filterFields && !policy.filterFields.includes(field)) refuse('filter', `filters.${f}.field`);
  });
  return problems;
}
