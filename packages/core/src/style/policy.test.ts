import { expect, test } from 'vitest';
import type { LayerFacts } from '../map/layer.ts';
import type { LayerSetting } from '../schema/map.ts';
import { layerSettingSchema } from '../schema/map.ts';
import type { MapSymbol, Renderer } from '../schema/renderer.ts';
import type { Label, StyleSpec, StyleType } from '../schema/style.ts';
import { DEFAULT_THEME } from '../schema/theme.ts';
import { neutralLayer, neutralSpec } from './neutral.ts';
import { policyFor, policyProblems, protectedLayers, signaturesToReview } from './policy.ts';
import { type LayerPolicy, layerPolicySchema, type ProtectedLayer } from './policy-schema.ts';
import { resolve, type Statistics } from './resolve.ts';
import { POINTS } from './testing.ts';

const URL = 'https://gis.example/server/rest/services/Atelier/Repairs/FeatureServer/3';
const OTHER = 'https://gis.example/server/rest/services/Atelier/Tools/FeatureServer/3';
const OPEN: LayerPolicy = {
  id: 'repairs',
  version: 1,
  layer: URL,
  types: null,
  palettes: null,
  size: null,
  labelFields: null,
  filterFields: null,
  expert: true,
  showsProtected: [],
};
const SETTINGS = { freeColors: true, labelFonts: ['Example Sans'], protectedLayers: [] as ProtectedLayer[] };

const marker = (size: number): MapSymbol => ({
  type: 'esriSMS',
  style: 'esriSMSCircle',
  color: [0, 0, 0, 255],
  size,
});
const simple = (size: number): Renderer => ({ type: 'simple', symbol: marker(size) });
const proportional = (minSize: number, maxSize: number): Renderer => ({
  ...(simple(8) as Extract<Renderer, { type: 'simple' }>),
  visualVariables: [{ type: 'sizeInfo', field: 'cost', minDataValue: 0, maxDataValue: 9, minSize, maxSize }],
});
const spec = (type: StyleType, more: Partial<StyleSpec> = {}): StyleSpec => ({
  ...neutralSpec(type),
  field: type === 'single' || type === 'heatmap' ? null : 'cost',
  second: type === 'color-size' ? 'age' : null,
  ...more,
});
const styled = (style: StyleSpec | null, renderer = simple(8)): LayerSetting => ({
  ...neutralLayer('repairs', URL),
  style: { from: 'repairs@2', spec: style, renderer, edited: false },
});
const label = (more: Partial<Label> = {}): Label => ({
  text: { from: 'field', field: 'name' },
  font: 'Example Sans',
  bold: false,
  size: 8,
  color: '#000000',
  halo: null,
  placement: 'auto',
  scales: { min: null, max: null },
  once: true,
  ...more,
});
const labelled = (more?: Partial<Label>) => ({ ...neutralLayer('repairs', URL), labels: label(more) });
const found = (setting: LayerSetting, policy: LayerPolicy | null, settings = {}) => {
  expect(layerSettingSchema.safeParse(setting).error).toBeUndefined();
  return policyProblems({ setting, facts: 'map-not-seen' }, policy ? [policy] : [], {
    ...SETTINGS,
    ...settings,
  }).map(({ path, kind }) => `${kind} ${path}`);
};

const custom = spec('classes', { palette: { kind: 'custom', colors: ['#aabbcc'] } });
const byExpression = { text: { from: 'arcade', expression: '$feature.phone' } } as const;
const filtered: LayerSetting = {
  ...neutralLayer('repairs', URL),
  filters: ['zone', 'phone'].map((field) => ({ field, test: { is: 'entity' } })),
};
test.each<[string, LayerSetting, Partial<LayerPolicy>, string[]]>([
  ['a type', styled(spec('heatmap')), { types: ['classes'] }, ['type style.spec.type']],
  ['a palette', styled(spec('classes')), { palettes: ['series'] }, ['palette style.spec.palette']],
  ['free colours', styled(custom), { palettes: ['sequential'] }, ['palette style.spec.palette']],
  [
    'both sizes',
    styled(spec('size'), proportional(4, 30)),
    { size: { min: 5, max: 20 } },
    ['size style.spec.size.min', 'size style.spec.size.max'],
  ],
  [
    'the drawn size, when the style looks right',
    styled(spec('size', { size: { min: 5, max: 20 } }), proportional(5, 90)),
    { size: { min: 5, max: 20 } },
    ['size style.renderer'],
  ],
  ['a symbol', styled(spec('single'), simple(40)), { size: { min: 5, max: 20 } }, ['size style.renderer']],
  [
    'the symbol of a class',
    styled(spec('classes'), {
      type: 'classBreaks',
      field: 'cost',
      classBreakInfos: [
        { classMaxValue: 1, symbol: marker(8) },
        { classMaxValue: 2, symbol: marker(40) },
      ],
    }),
    { size: { min: 5, max: 20 } },
    ['size style.renderer'],
  ],
  [
    'the symbol of the other values',
    styled(spec('categories'), {
      type: 'uniqueValue',
      field1: 'kind',
      uniqueValueInfos: [],
      defaultSymbol: marker(40),
    }),
    { size: { min: 5, max: 20 } },
    ['size style.renderer'],
  ],
  ['the size of an expert', styled(null, simple(40)), { size: { min: 5, max: 20 } }, ['size style.renderer']],
  ['an expert', styled(null), { expert: false }, ['expert style.renderer']],
  ['a field of labels', labelled(), { labelFields: ['zone'] }, ['label labels.text.field']],
  [
    'an expression, that may read any field',
    labelled(byExpression),
    { labelFields: ['name'] },
    ['label labels.text.expression'],
  ],
  ['a field of filters', filtered, { filterFields: ['zone'] }, ['filter filters.1.field']],
])('a policy refuses %s, and names the exact place', (_, setting, change, expected) => {
  expect(found(setting, { ...OPEN, ...change })).toEqual(expected);
  expect(found(setting, OPEN)).toEqual([]);
});

test('the smallest size does not refuse symbols that grow from zero, the largest one does', () => {
  for (const type of ['size', 'color-size'] as const) {
    const amount = { min: 0, max: 90 };
    const statistics: Statistics =
      type === 'size' ? { kind: 'range', ...amount } : { kind: 'two-ranges', size: amount, color: amount };
    const chosen = spec(type, { size: { min: 5, max: 20 } });
    const renderer = resolve(chosen, statistics, POINTS, DEFAULT_THEME);
    expect(found(styled(chosen, renderer), { ...OPEN, size: { min: 5, max: 20 } })).toEqual([]);
    expect(found(styled(chosen, renderer), { ...OPEN, size: { min: 5, max: 19 } })).toEqual([
      'size style.spec.size.max',
    ]);
  }
  // Two numbers instead of stops, in proportion too.
  const four = styled(spec('size', { size: { min: 5, max: 20 } }), proportional(0, 20));
  expect(found(four, { ...OPEN, size: { min: 5, max: 20 } })).toEqual([]);
  // From zero, but by steps: small symbols for most of the values.
  const steps: Renderer = {
    ...(simple(8) as Extract<Renderer, { type: 'simple' }>),
    visualVariables: [
      {
        ...{ type: 'sizeInfo', field: 'cost' },
        stops: [
          { value: 0, size: 0 },
          { value: 1, size: 0.5 },
          { value: 100, size: 0.5 },
          { value: 101, size: 20 },
        ],
      },
    ],
  };
  expect(found(styled(null, steps), { ...OPEN, size: { min: 5, max: 20 } })).toEqual(['size style.renderer']);
  // That of a scale which starts elsewhere is judged.
  const small = styled(spec('size', { size: { min: 5, max: 20 } }), proportional(1, 20));
  expect(found(small, { ...OPEN, size: { min: 5, max: 20 } })).toEqual(['size style.renderer']);
});

test('sizes that a style does not use are not judged', () => {
  expect(found(styled(spec('classes')), { ...OPEN, size: { min: 5, max: 20 } })).toEqual([]);
});

test('without a policy, only free colours and experts are limited, by the deployment', () => {
  for (const setting of [
    styled(spec('heatmap')),
    styled(custom),
    styled(null),
    labelled(byExpression),
    filtered,
  ])
    expect(found(setting, null)).toEqual([]);
  const closed = { freeColors: false };
  expect(found(styled(spec('classes')), null, closed)).toEqual([]);
  expect(found(styled(custom), null, closed)).toEqual(['palette style.spec.palette']);
  expect(found(styled(null), null, closed)).toEqual(['expert style.renderer']);
  // A policy decides for experts. It never opens the colours of a deployment that closes them.
  expect(found(styled(null), OPEN, closed)).toEqual([]);
  expect(found(styled(custom), OPEN, closed)).toEqual(['palette style.spec.palette']);
});

test('a label has a font of the print server', () => {
  expect(found(labelled({ font: 'Other' }), null)).toEqual(['label labels.font']);
  expect(found({ ...labelled(), labels: 'none' }, null)).toEqual([]);
  expect(found(labelled(), OPEN, { labelFonts: [] })).toEqual(['label labels.font']);
});

const guard = (...urls: string[]) => ({
  protectedLayers: urls.map((url) => ({ url, indicator: 'pannes', name: 'Pannes', threshold: 5 })),
});
const SIGNED: LayerPolicy = { ...OPEN, showsProtected: [{ indicator: 'pannes', threshold: 5 }] };
const drawn = (url: string | null, sublayers: LayerFacts['sublayers'] = []) => ({ url, sublayers });
// Of a layer as the map draws it.
const judge = (
  url: string | null,
  facts: ReturnType<typeof drawn> | 'map-not-seen',
  settings = guard(URL),
  policies: LayerPolicy[] = [],
) =>
  policyProblems({ setting: neutralLayer('repairs', url), facts }, policies, {
    ...SETTINGS,
    ...settings,
  }).map((problem) => ('name' in problem ? `${problem.kind} ${problem.name}` : problem.kind));

test('a protected layer is refused, however its indicator writes it', () => {
  const setting = neutralLayer('repairs', URL);
  for (const address of [
    URL,
    `${URL}/`,
    URL.toLowerCase(),
    URL.replace('/3', ''),
    URL.replace('https', 'http'),
  ])
    expect(found(setting, null, guard(OTHER, address))).toEqual(['protected url']);
  expect(found(setting, null, guard(OTHER))).toEqual([]);
  // Hidden is not enough: it is still in the definition, one gesture away.
  expect(found({ ...setting, visible: false }, null, guard(URL))).toEqual(['protected url']);
});
test('an address that cannot be read refuses the layer, and names its indicator once', () => {
  expect(judge(URL, drawn(URL), guard('repairs', OTHER, 'https://proxy.example/x'))).toEqual([
    'unreadable-source Pannes',
  ]);
  expect(judge(URL, drawn(URL), guard('repairs', URL))).toEqual(['protected', 'unreadable-source Pannes']);
  expect(judge(URL, drawn(URL), guard('repairs', URL), [SIGNED])).toEqual([]);
});

test('what the web map draws is judged, not only what the setting says', () => {
  // The setting says nothing of its address.
  expect(judge(null, drawn(URL))).toEqual(['protected', 'other-layer']);
  // The web map has changed since.
  expect(judge(OTHER, drawn(URL))).toEqual(['protected', 'other-layer']);
  expect(judge(URL, drawn(OTHER))).toEqual(['protected', 'other-layer']);
  expect(judge(OTHER, drawn(URL), guard())).toEqual(['other-layer']);
  expect(judge(OTHER, drawn(null), guard())).toEqual(['other-layer']);
  // A signature of the one does not hold for the other.
  expect(judge(OTHER, drawn(URL), guard(URL), [{ ...SIGNED, layer: OTHER }])).toEqual([
    'protected',
    'other-layer',
  ]);
  // The same, written in another way.
  expect(judge(OTHER, drawn(OTHER.replace('gis.example', 'GIS.example:443')))).toEqual([]);
  // Not a feature layer: its address is not one that a setting holds.
  const service = OTHER.replace('FeatureServer/3', 'MapServer');
  expect(judge(null, drawn(service, [OTHER]))).toEqual([]);
  // The service has not seen the map.
  expect(judge(URL, 'map-not-seen')).toEqual(['protected']);
  expect(judge(null, 'map-not-seen')).toEqual([]);
  // A layer that was not found is not a map that was not seen.
  // @ts-expect-error
  expect(() => judge(null, null)).toThrow();
});

test('one layer written in two ways is no other layer', () => {
  for (const url of [OTHER.replace('https', 'http'), `${OTHER}/`, `${OTHER}?token=x`]) {
    expect(judge(OTHER, drawn(url))).toEqual([]);
    expect(judge(null, drawn(url))).toEqual(['other-layer']);
  }
  // Its service, or a source that cannot be read, is not this layer.
  for (const url of [OTHER.replace('/3', ''), 'https://geo.example/wms'])
    expect(judge(OTHER, drawn(url, [OTHER]), guard())).toEqual(['other-layer']);
  // A group has no address in its setting.
  expect(judge(null, drawn(OTHER.replace('FeatureServer/3', 'MapServer/2'), [OTHER]))).toEqual([]);
});

test('without an address in its setting, a layer keeps the limits of its policy', () => {
  const setting = { ...styled(spec('classes')), url: null };
  const limits = { ...OPEN, types: ['single' as const] };
  expect(policyProblems({ setting, facts: drawn(URL) }, [limits], SETTINGS)).toEqual([
    { path: 'url', kind: 'other-layer' },
    { path: 'style.spec.type', kind: 'type' },
  ]);
});

test('a map image is judged by the layers that it draws', () => {
  const door = (n: number) => URL.replace('FeatureServer/3', `MapServer/${n}`);
  const service = URL.replace('FeatureServer/3', 'MapServer');
  const signed = (n: number) => ({ ...SIGNED, id: `door-${n}`, layer: door(n) });
  expect(judge(null, drawn(service, [door(1), door(2)]))).toEqual([]);
  expect(judge(null, drawn(service, [door(1), door(3)]))).toEqual(['protected']);
  // Signed one by one.
  expect(judge(null, drawn(service, [door(1), door(3)]), guard(URL), [signed(3)])).toEqual([]);
  expect(judge(null, drawn(service, [door(3), door(4)]), guard(URL, door(4)), [signed(3)])).toEqual([
    'protected',
  ]);
  // Without a list, the whole service: tiles, the door of a standard.
  const wms = service.replace('/rest/', '/').concat('/WMSServer');
  for (const address of [service, wms]) {
    expect(judge(null, drawn(address, []))).toEqual(['protected']);
    expect(judge(null, drawn(address, null))).toEqual(['protected']);
  }
});

test('a source that cannot be read is refused only on the host of a protected layer', () => {
  expect(judge(null, drawn('https://geo.example/wms'))).toEqual([]);
  expect(judge(null, drawn('https://GIS.example:8443/wms'))).toEqual(['unknown-source']);
  expect(judge(null, drawn('https://gis.example/wms'), guard())).toEqual([]);
  expect(judge(null, drawn('repairs'))).toEqual(['unknown-source']);
  // A map image without a known list: by its host too.
  const image = (host: string) => `https://${host}/server/rest/services/Zones/MapServer`;
  expect(judge(null, drawn(image('gis.example'), null))).toEqual(['unknown-source']);
  expect(judge(null, drawn(image('geo.example'), null))).toEqual([]);
  expect(judge(null, drawn(null, null))).toEqual(['unknown-source']);
  // No address at all: drawings of the web map itself.
  expect(judge(null, drawn(null))).toEqual([]);
});

test('on the host of a protected layer, vector tiles pass and images need their leaves', () => {
  const services = 'https://gis.example/server/rest/services';
  const tiles = `${services}/Fond/VectorTileServer`;
  for (const address of [tiles, `${tiles}/resources/styles/root.json`])
    expect(judge(null, drawn(address))).toEqual([]);
  for (const address of [
    `${services}/Fond/MapServer`,
    `${services}/Fond/ImageServer`,
    'https://gis.example/wms',
    'https://gis.example/wms?map=/rest/services/Fond/VectorTileServer',
    'https://gis.example/wms/VectorTileServer',
    `${tiles}/../../wms`,
  ])
    expect(judge(null, drawn(address))).toEqual(['unknown-source']);
  for (const address of [`${services}/Fond/MapServer`, 'https://gis.example/wms']) {
    expect(judge(null, drawn(address, [OTHER]))).toEqual([]);
    expect(judge(null, drawn(address, [URL]))).toEqual(['protected']);
  }
});

test('only a signature for this very layer shows it', () => {
  const setting = neutralLayer('repairs', URL);
  expect(found(setting, OPEN, guard(URL))).toEqual(['protected url']);
  expect(found(setting, SIGNED, guard(URL))).toEqual([]);
  // The same address, written in another way.
  const accented = URL.replace('Repairs', 'É');
  const written = accented.replace('gis.example', 'GIS.example:443').replace('É', '%C3%89');
  expect(found(neutralLayer('repairs', accented), { ...SIGNED, layer: written }, guard(accented))).toEqual(
    [],
  );
  // The doubt that refuses a layer does not open it.
  for (const layer of [
    OTHER,
    URL.replace('/3', ''),
    URL.replace('gis.example', 'gis.example:6443'),
    URL.replace('FeatureServer', 'MapServer'),
    URL.replace('Repairs', 'repairs'),
    'repairs',
  ])
    expect(found(setting, { ...SIGNED, layer }, guard(URL))).toEqual(['protected url']);
  // Two policies for one layer: both must sign.
  expect(judge(URL, drawn(URL), guard(URL), [SIGNED, OPEN])).toEqual(['protected']);
});
test('a signature holds for the indicators and the thresholds that it names', () => {
  const at = (indicator: string, threshold: number) => ({ url: URL, indicator, name: indicator, threshold });
  const settings = (...protectedLayers: ProtectedLayer[]) => ({ protectedLayers });
  const layer = neutralLayer('repairs', URL);
  expect(found(layer, SIGNED, settings(at('pannes', 5)))).toEqual([]);
  // A lower threshold hides less than what was accepted, a higher one more.
  expect(found(layer, SIGNED, settings(at('pannes', 4)))).toEqual([]);
  expect(found(layer, SIGNED, settings(at('pannes', 6)))).toEqual(['protected url']);
  // Another indicator hides its numbers since.
  expect(found(layer, SIGNED, settings(at('pannes', 5), at('retours', 5)))).toEqual(['protected url']);
});

test('the policy of a layer is found by its address', () => {
  const policies = [{ ...OPEN, id: 'tools', layer: OTHER }, OPEN];
  for (const address of [URL, `${URL}/`, URL.toLowerCase(), URL.replace('gis.example', 'GIS.example:443')])
    expect(policyFor(address, policies)).toBe(OPEN);
  expect(policyFor(URL.replace('/3', '/4'), policies)).toBeNull();
  expect(policyFor('repairs', policies)).toBeNull();
  // The limits of a service hold by its other door. Its own policy comes first.
  const door = URL.replace('FeatureServer', 'MapServer');
  expect(policyFor(door, policies)).toBe(OPEN);
  const own = { ...OPEN, id: 'door', layer: door };
  expect(policyFor(door, [...policies, own])).toBe(own);
});

test('an indicator that hides small numbers protects its layer and those it is compared to', () => {
  const source = (layerUrl: string) => ({ layerUrl, label: 'Repairs' });
  const reference = { id: 'all', label: 'All', level: null };
  const indicator = {
    id: 'pannes',
    name: 'Pannes',
    source: source(URL),
    references: [
      { ...reference, source: source(OTHER) },
      { ...reference, source: null },
    ],
  };
  expect(protectedLayers([{ ...indicator, disclosureThreshold: 5 }])).toEqual(
    guard(URL, OTHER).protectedLayers,
  );
  expect(protectedLayers([{ ...indicator, disclosureThreshold: null }])).toEqual([]);
});

const reading = (id: string, threshold: number | null, ...urls: string[]) => {
  const [source, ...references] = urls.map((layerUrl) => ({ layerUrl, label: '' }));
  return {
    ...{
      id,
      name: id,
      disclosureThreshold: threshold,
      source: source as { layerUrl: string; label: string },
    },
    references: references.map((one) => ({ id: 'r', label: 'R', level: null, source: one })),
  };
};

test('the map of a layer follows the rule of its figures: a reference to a protected layer protects it', () => {
  const FAR = URL.replace('Repairs', 'Far');
  const at = (url: string, indicator: string, threshold: number) => ({
    url,
    indicator,
    name: indicator,
    threshold,
  });
  const pannes = reading('pannes', 5, URL);
  const linked = reading('linked', null, OTHER, URL);
  expect(protectedLayers([pannes, linked, reading('plain', null, OTHER), reading('far', null, FAR)])).toEqual(
    [
      // One signature opens each layer: nothing more to sign for the first one.
      ...[at(URL, 'pannes', 5), at(OTHER, 'linked', 5)],
    ],
  );
  // From one layer to the next, and up to the highest threshold.
  const low = reading('low', 3, FAR, OTHER);
  expect(protectedLayers([low, linked, pannes])).toEqual([
    ...[at(FAR, 'low', 5), at(OTHER, 'low', 5), at(OTHER, 'linked', 5), at(URL, 'pannes', 5)],
  ]);
  const problems = (policies: LayerPolicy[]) =>
    policyProblems({ setting: neutralLayer('one', OTHER), facts: 'map-not-seen' }, policies, {
      ...SETTINGS,
      protectedLayers: protectedLayers([pannes, linked]),
    });
  expect(problems([])).toEqual([{ path: 'url', kind: 'protected' }]);
  const signed = { ...OPEN, layer: OTHER, showsProtected: [{ indicator: 'linked', threshold: 5 }] };
  expect(problems([signed])).toEqual([]);
  expect(signaturesToReview([signed], [pannes, linked])).toEqual([]);
});

test('a policy is closed', () => {
  for (const good of [OPEN, SIGNED]) expect(layerPolicySchema.parse(good)).toEqual(good);
  const { showsProtected: _, ...unsigned } = OPEN;
  for (const bad of [
    unsigned,
    { ...OPEN, layer: `${URL}?token=x` },
    { ...OPEN, size: { min: 9, max: 4 } },
    { ...OPEN, types: ['pie'] },
    { ...OPEN, note: '' },
    { ...OPEN, showsProtected: true },
    { ...OPEN, showsProtected: [{ indicator: 'pannes' }] },
  ])
    expect(layerPolicySchema.safeParse(bad).success).toBe(false);
});

test('a signature is to review when its indicator hides more, or reads another layer', () => {
  const pannes = (threshold: number | null, layerUrl = URL, reference: string | null = null) => ({
    ...{ id: 'pannes', name: 'Pannes', disclosureThreshold: threshold, source: { layerUrl, label: '' } },
    references:
      reference === null
        ? []
        : [{ id: 'r', label: 'R', level: null, source: { layerUrl: reference, label: '' } }],
  });
  const review = (...indicators: ReturnType<typeof pannes>[]) => signaturesToReview([SIGNED], indicators);
  const signature = {
    ...{ policy: 'repairs', layer: URL, indicator: 'pannes', name: 'Pannes', signed: 5 },
  };
  expect(review(pannes(5))).toEqual([]);
  // It hides less: what was signed for still holds.
  expect(review(pannes(3))).toEqual([]);
  expect(review(pannes(11))).toEqual([{ ...signature, threshold: 11, reason: 'threshold' }]);
  expect(review(pannes(5, OTHER))).toEqual([{ ...signature, threshold: 5, reason: 'source' }]);
  // The layer to sign for is another one, whatever the threshold.
  expect(review(pannes(11, OTHER))).toEqual([{ ...signature, threshold: 11, reason: 'source' }]);
  // Of all its versions, the highest threshold on this layer counts, and one that moved away changes nothing.
  expect(review(pannes(null), pannes(5), pannes(11), pannes(20, OTHER))).toEqual([
    { ...signature, threshold: 11, reason: 'threshold' },
  ]);
  expect(review(pannes(5), pannes(20, OTHER))).toEqual([]);
  // Read as a reference, or by the other door of the service.
  expect(review(pannes(5, OTHER, URL))).toEqual([]);
  expect(review(pannes(5, URL.replace('Feature', 'Map')))).toEqual([]);
  // It hides nothing, or is no longer offered: the signature opens nothing.
  expect(review(pannes(null, OTHER))).toEqual([]);
  expect(review()).toEqual([]);
});

test.each([
  [11, 5],
  [5, 11],
])(
  'keeps the highest threshold of an indicator, whatever the order of its versions: %i then %i',
  (...both) => {
    const versions = both.map((threshold) => reading('pannes', threshold, URL));
    expect(protectedLayers(versions).map(({ threshold }) => threshold)).toEqual([11]);
  },
);
