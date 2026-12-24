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

type Address = { host: string; port: string; service: string; server: string; layer: number | null };

// The service and the layer that an address leads to, or null when nobody can say.
// Letters are compared without their case: ArcGIS does not tell `Repairs` from `repairs`.
function readAddress(address: string): Address | null {
  try {
    let text = address;
    // Escapes may hide others. A broken one throws.
    for (let next = decodeURIComponent(text); next !== text; next = decodeURIComponent(text)) text = next;
    // The parser drops the user, the query and the default port, and follows the `..`.
    const url = new URL(text.normalize('NFKC'));
    if (!/^https?:$/.test(url.protocol)) return null;
    const path = decodeURIComponent(url.pathname)
      .normalize('NFKC')
      .replace(/;[^/]*/g, '')
      .replace(/\/+/g, '/')
      .toUpperCase();
    const found = /^(.*)\/(FEATURESERVER|MAPSERVER)(?:\/(\d+)(?=\/|$)|(?=\/|$))/.exec(path);
    if (!found) return null;
    const [, service = '', server = '', layer] = found;
    return {
      host: url.hostname.replace(/\.+$/, ''),
      port: url.port,
      service,
      server,
      // Null: the whole service.
      layer: layer === undefined ? null : Number(layer),
    };
  } catch {
    return null;
  }
}

const sameLayer = (a: Address, b: Address) =>
  a.host === b.host && a.service === b.service && a.layer === b.layer;
// By the same door too: port, and `MapServer` or `FeatureServer`.
const sameDoor = (a: Address, b: Address) => sameLayer(a, b) && a.port === b.port && a.server === b.server;

/**
 * Whether this address may lead to one of the protected layers. In doubt, yes: another port, the other kind of
 * server, a whole service, an address that cannot be read.
 * A second name of the same host, or a second service on the same data, cannot be seen from here.
 */
export function isProtected(address: string, protectedUrls: readonly string[]): boolean {
  const asked = readAddress(address);
  return protectedUrls.some((url) => {
    const hidden = readAddress(url);
    if (!asked || !hidden) return true;
    return sameLayer(
      asked,
      asked.layer === null || hidden.layer === null ? { ...hidden, layer: asked.layer } : hidden,
    );
  });
}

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
  const asked = readAddress(address);
  if (!asked) return null;
  const by = (same: typeof sameLayer) => {
    const all = policies.filter(({ layer }) => {
      const read = readAddress(layer);
      return read !== null && same(asked, read);
    });
    return all.find(({ showsProtected }) => !showsProtected) ?? all[0];
  };
  return by(sameDoor) ?? by(sameLayer) ?? null;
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

  // The SDK draws the raw rows: whatever the style, hidden or not.
  if (url !== null && isProtected(url, settings.protectedUrls)) {
    const [asked, signed] = [readAddress(url), policy?.showsProtected ? readAddress(policy.layer) : null];
    if (!asked || !signed || !sameDoor(asked, signed)) refuse('protected', 'url');
  }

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
