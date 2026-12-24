import { isLayerAddress, sameLayer } from '../schema/address.ts';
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
  // Its rows may be drawn although an indicator that reads them hides small numbers.
  showsProtected: z.boolean(),
});
export type LayerPolicy = z.infer<typeof layerPolicySchema>;

// In browsers and in Node alike, but in none of the types that this package may use.
declare const URL: new (url: string) => { protocol: string; hostname: string; pathname: string };

// What an address leads to, or null when nobody can say. An indicator may have been written with `http`, a final
// slash, the address of a whole service or of a query: `sameLayer` alone would call all of these another layer.
function readAddress(address: string): { service: string; layer: string | null } | null {
  try {
    let text = address;
    // Escapes may hide others. A broken one throws.
    for (let next = decodeURIComponent(text); next !== text; next = decodeURIComponent(text)) text = next;
    // The parser drops the user, the port and the query, and follows the `..`.
    const { protocol, hostname, pathname } = new URL(text.normalize('NFKC'));
    if (!/^https?:$/.test(protocol)) return null;
    // Without the case: ArcGIS does not tell `Repairs` from `repairs`.
    const path = decodeURIComponent(pathname)
      .normalize('NFKC')
      .replace(/;[^/]*/g, '')
      .replace(/\/+/g, '/')
      .toUpperCase();
    const found = /^(.*)\/(?:FEATURESERVER|MAPSERVER)(?:\/(\d+)(?=\/|$)|(?=\/|$))/.exec(path);
    if (!found) return null;
    const [, folders = '', layer] = found;
    return {
      service: `https://${hostname.replace(/\.+$/, '')}${folders}/FeatureServer`,
      // Null: the whole service.
      layer: layer === undefined ? null : `${Number(layer)}`,
    };
  } catch {
    return null;
  }
}

// By any door: port, `MapServer` or `FeatureServer`. Null: nobody can say.
function maybeSame(a: string, b: string): boolean | null {
  const [one, two] = [readAddress(a), readAddress(b)];
  if (!one || !two) return null;
  const first = `${one.service}/${one.layer ?? two.layer ?? 0}`;
  const second = `${two.service}/${two.layer ?? one.layer ?? 0}`;
  return isLayerAddress(first) && isLayerAddress(second) ? sameLayer(first, second) : null;
}

/**
 * Whether this address may lead to one of the protected layers. In doubt, yes: another port, the other kind of
 * server, a whole service, an address that cannot be read.
 * A second name of the same host, or a second service on the same data, cannot be seen from here.
 */
export const isProtected = (address: string, protectedUrls: readonly string[]): boolean =>
  protectedUrls.some((url) => maybeSame(address, url) !== false);

/** The layers whose rows an indicator reads while it hides its small numbers. */
export const protectedUrls = (
  indicators: readonly Pick<Indicator, 'source' | 'references' | 'disclosureThreshold'>[],
): string[] =>
  indicators
    .filter(({ disclosureThreshold }) => disclosureThreshold !== null)
    .flatMap(({ source, references }) => [source, ...references.map((reference) => reference.source)])
    .flatMap((source) => (source ? [source.layerUrl] : []));

/** The policy of the layer at this address: its own, or that of its other door. Of two, the one that shows less. */
export function policyFor(address: string, policies: readonly LayerPolicy[]): LayerPolicy | null {
  const ordered = [...policies].sort((a, b) => Number(a.showsProtected) - Number(b.showsProtected));
  return (
    ordered.find(({ layer }) => sameLayer(address, layer)) ??
    ordered.find(({ layer }) => maybeSame(address, layer)) ??
    null
  );
}

// Points. A variable replaces the size of the symbols.
function drawnSizes(renderer: Renderer): number[] {
  if (renderer.type === 'heatmap' || renderer.type === 'dotDensity') return [];
  const variable = renderer.visualVariables?.find((one) => one.type === 'sizeInfo');
  if (variable)
    return (
      variable.stops?.map(({ size }) => size) ??
      [variable.minSize, variable.maxSize].filter((size) => size !== undefined)
    );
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

export type PolicyProblem = {
  // From the setting of the layer: `style.spec.type`, `filters.0.field`.
  path: string;
  kind: 'type' | 'palette' | 'size' | 'label' | 'filter' | 'expert' | 'protected';
};

/**
 * What the policy of its layer refuses in a setting. The panel, the service and the export all call it.
 * For every layer of the map, those of the web map included: one that has no setting takes `neutralLayer`.
 */
export function policyProblems(
  { url, style, labels, filters }: LayerSetting,
  policy: LayerPolicy | null,
  settings: { freeColors: boolean; labelFonts: readonly string[]; protectedUrls: readonly string[] },
): PolicyProblem[] {
  const problems: PolicyProblem[] = [];
  const refuse = (kind: PolicyProblem['kind'], path: string) => problems.push({ path, kind });

  // The SDK draws the raw rows: whatever the style, hidden or not. A signature is for one exact address.
  if (url !== null && isProtected(url, settings.protectedUrls))
    if (!policy?.showsProtected || !sameLayer(url, policy.layer)) refuse('protected', 'url');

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

  if (labels) {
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
