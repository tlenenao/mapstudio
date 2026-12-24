import type { LayerFacts } from '../map/layer.ts';
import { canReadAddress, sameExactAddress, sameLayer } from '../schema/address.ts';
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

// `indicator`: the name of the one that reads this layer and hides its small numbers.
export type ProtectedLayer = { url: string; indicator: string };

/** The layers whose rows an indicator reads while it hides its small numbers. */
export const protectedLayers = (
  indicators: readonly Pick<Indicator, 'name' | 'source' | 'references' | 'disclosureThreshold'>[],
): ProtectedLayer[] =>
  indicators
    .filter(({ disclosureThreshold }) => disclosureThreshold !== null)
    .flatMap(({ name, source, references }) =>
      [source, ...references.map((reference) => reference.source)].flatMap((one) =>
        one ? [{ url: one.layerUrl, indicator: name }] : [],
      ),
    );

/** Whether this address may lead to one of them. In doubt, yes: see `sameLayer`. */
export const isProtected = (address: string, layers: readonly ProtectedLayer[]): boolean =>
  layers.some(({ url }) => sameLayer(address, url));

/** The policy of the layer at this address: its own, or that of its other door. Of two, the one that shows less. */
export function policyFor(address: string, policies: readonly LayerPolicy[]): LayerPolicy | null {
  if (!canReadAddress(address)) return null;
  const ordered = [...policies].sort((a, b) => Number(a.showsProtected) - Number(b.showsProtected));
  return (
    ordered.find(({ layer }) => sameExactAddress(address, layer)) ??
    ordered.find(({ layer }) => canReadAddress(layer) && sameLayer(address, layer)) ??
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

export type PolicyProblem =
  | {
      // From the setting of the layer: `style.spec.type`, `filters.0.field`.
      path: string;
      kind: 'type' | 'palette' | 'size' | 'label' | 'filter' | 'expert' | 'protected';
    }
  // The layer of this indicator has an address that cannot be read: it may be this one. The indicator is to correct.
  | { path: 'url'; kind: 'unreadable-source'; indicator: string };

/**
 * What the policies refuse in one layer of a map. The panel, the service and the export all call it.
 *
 * To call for EVERY layer of the map, not only for those of the definition: a layer of the web map that has no
 * setting is drawn too, and may be protected. Give it `neutralLayer(key, url)`.
 *
 * `sublayers`: that of its `LayerFacts`. Null, for a map image whose layers are not known, is refused as soon as one
 * layer is protected. The service does not see the map: for a setting without address it can only give an empty
 * list, and leave the judgement to the browser.
 */
export function policyProblems(
  { setting, sublayers }: { setting: LayerSetting; sublayers: LayerFacts['sublayers'] },
  policies: readonly LayerPolicy[],
  settings: {
    freeColors: boolean;
    labelFonts: readonly string[];
    protectedLayers: readonly ProtectedLayer[];
  },
): PolicyProblem[] {
  const { url, style, labels, filters } = setting;
  const policy = url === null ? null : policyFor(url, policies);
  const problems: PolicyProblem[] = [];
  const refuse = (kind: Exclude<PolicyProblem['kind'], 'unreadable-source'>, path: string) =>
    problems.push({ path, kind });

  // The SDK draws the raw rows: whatever the style, hidden or not. A signature is for one exact address.
  const unsigned = [...(url === null ? [] : [url]), ...(sublayers ?? [])].filter((address) => {
    const own = policyFor(address, policies);
    return !own?.showsProtected || !sameExactAddress(address, own.layer);
  });
  const met = settings.protectedLayers.filter((one) =>
    unsigned.some((address) => isProtected(address, [one])),
  );
  if (
    (sublayers === null && settings.protectedLayers.length > 0) ||
    met.some((one) => canReadAddress(one.url))
  )
    refuse('protected', 'url');
  const unreadable = met.filter((one) => !canReadAddress(one.url)).map(({ indicator }) => indicator);
  for (const indicator of new Set(unreadable))
    problems.push({ path: 'url', kind: 'unreadable-source', indicator });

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
