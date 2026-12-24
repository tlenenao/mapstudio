import { expect, test } from 'vitest';
import type { LayerSetting } from '../schema/map.ts';
import { layerSettingSchema } from '../schema/map.ts';
import type { MapSymbol, Renderer } from '../schema/renderer.ts';
import type { Label, StyleSpec, StyleType } from '../schema/style.ts';
import { neutralLayer, neutralSpec } from './neutral.ts';
import {
  isProtected,
  type LayerPolicy,
  layerPolicySchema,
  policyFor,
  policyProblems,
  protectedUrls,
} from './policy.ts';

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
  showsProtected: false,
};
const SETTINGS = { freeColors: true, labelFonts: ['Example Sans'], protectedUrls: [] as string[] };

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
  style: { from: 'repairs@2', spec: style, renderer },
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
  return policyProblems(setting, policy, { ...SETTINGS, ...settings }).map(
    ({ path, kind }) => `${kind} ${path}`,
  );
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
  expect(found(labelled(), OPEN, { labelFonts: [] })).toEqual(['label labels.font']);
});

// All of them lead to the layer of URL.
const SAME = [
  URL,
  `${URL}/`,
  `${URL}//`,
  ` ${URL} `,
  URL.toUpperCase(),
  URL.replace('Repairs', 'rEPAIRS'),
  URL.replace('https', 'http'),
  URL.replace('gis.example', 'gis.example:443'),
  URL.replace('gis.example', 'gis.example:6443'),
  URL.replace('gis.example', 'gis.example.'),
  URL.replace('gis.example', 'user:secret@gis.example'),
  URL.replace('Repairs', '%52epairs'),
  URL.replace('Repairs', '%2552epairs'),
  URL.replace('Repairs', 'Ｒepairs'),
  URL.replace('/Repairs', '%2FRepairs'),
  URL.replace('/Repairs', '//Repairs'),
  URL.replace('/Repairs', '/./x/../Repairs'),
  URL.replace('/Repairs', '/x/%2e%2e/Repairs'),
  URL.replace('/Repairs', ';v=1/Repairs'),
  URL.replace('FeatureServer', 'MapServer'),
  URL.replace('/3', '/03'),
  `${URL}?token=x`,
  `${URL}%3Ftoken%3Dx`,
  `${URL}?`,
  `${URL}#x`,
  `${URL}/query?where=1`,
  // The whole service.
  URL.replace('/3', ''),
  URL.replace('/3', '/'),
  URL.replace('/3', '/3x'),
];
// Cannot be compared: nobody knows what they lead to.
const UNREADABLE = [
  '',
  'repairs',
  'ftp://gis.example/Repairs/FeatureServer/3',
  'https://proxy.example/repairs',
  'https://gis.example/a%/FeatureServer/3',
  'https://gis.example/a%ff/FeatureServer/3',
  'https://gis_1.example/Repairs/FeatureServer/3',
  'https://gis.example/a(b)/FeatureServer/3',
  URL.replace('/3', '/12345678901'),
];
test.each([...SAME, ...UNREADABLE])('the layer is protected by "%s"', (address) => {
  expect(isProtected(URL, [OTHER, address])).toBe(true);
  expect(isProtected(address, [OTHER, URL])).toBe(true);
  expect(found(neutralLayer('repairs', URL), null, { protectedUrls: [address] })).toEqual(['protected url']);
});
test('accents are compared whatever their writing', () => {
  const [composed, decomposed, escaped] = ['R\u00e9parations', 'Re\u0301parations', 'R%C3%A9parations'].map(
    (name) => URL.replace('Repairs', name),
  ) as [string, string, string];
  expect(isProtected(composed, [decomposed])).toBe(true);
  expect(isProtected(escaped, [decomposed])).toBe(true);
  expect(isProtected(escaped, [URL])).toBe(false);
});
test.each([
  ['another layer', URL.replace('/3', '/33')],
  ['another service', OTHER],
  ['another folder', URL.replace('Atelier/', '')],
  ['another host', URL.replace('gis.', 'maps.')],
])('%s is not protected', (_, address) => {
  expect(isProtected(address, [URL])).toBe(false);
  expect(isProtected(URL, [address])).toBe(false);
});
test('nothing is protected where no indicator hides anything', () => {
  expect(isProtected('repairs', [])).toBe(false);
});

test('only a signed policy of this very layer shows a protected layer', () => {
  const settings = { protectedUrls: [URL] };
  const setting = neutralLayer('repairs', URL);
  const signed = { ...OPEN, showsProtected: true };
  expect(found(setting, OPEN, settings)).toEqual(['protected url']);
  expect(found(setting, signed, settings)).toEqual([]);
  // The same address, written in another way.
  const accented = URL.replace('Repairs', 'É');
  const written = accented.replace('gis.example', 'GIS.example:443').replace('É', '%C3%89');
  expect(
    found(neutralLayer('repairs', accented), { ...signed, layer: written }, { protectedUrls: [accented] }),
  ).toEqual([]);
  // The doubt that refuses a layer does not open it.
  for (const layer of [
    OTHER,
    URL.replace('/3', ''),
    URL.replace('gis.example', 'gis.example:6443'),
    URL.replace('FeatureServer', 'MapServer'),
    URL.replace('Repairs', 'repairs'),
    'repairs',
  ])
    expect(found(setting, { ...signed, layer }, settings)).toEqual(['protected url']);
  // Hidden is not enough: it is still in the definition, one gesture away.
  expect(found({ ...setting, visible: false }, null, settings)).toEqual(['protected url']);
  // Not a feature layer: no address to judge.
  expect(found(neutralLayer('tiles', null), null, settings)).toEqual([]);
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
  // Two for one layer: the one that shows less.
  const signed = { ...OPEN, id: 'signed', showsProtected: true };
  expect(policyFor(URL, [signed, OPEN])).toBe(OPEN);
});

test('an indicator that hides small numbers protects its layer and those it is compared to', () => {
  const source = (layerUrl: string) => ({ layerUrl, label: 'Repairs' });
  const reference = { id: 'all', label: 'All', level: null };
  const indicator = {
    source: source(URL),
    references: [
      { ...reference, source: source(OTHER) },
      { ...reference, source: null },
    ],
  };
  expect(protectedUrls([{ ...indicator, disclosureThreshold: 5 }])).toEqual([URL, OTHER]);
  expect(protectedUrls([{ ...indicator, disclosureThreshold: null }])).toEqual([]);
});

test('a policy is closed', () => {
  expect(layerPolicySchema.parse(OPEN)).toEqual(OPEN);
  const { showsProtected: _, ...unsigned } = OPEN;
  for (const bad of [
    unsigned,
    { ...OPEN, layer: `${URL}?token=x` },
    { ...OPEN, size: { min: 9, max: 4 } },
    { ...OPEN, types: ['pie'] },
    { ...OPEN, note: '' },
  ])
    expect(layerPolicySchema.safeParse(bad).success).toBe(false);
});
