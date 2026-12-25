import { expect, test } from 'vitest';
import { canReadAddress, isWholeService, maybeSameHost, sameExactAddress, sameLayer } from './address.ts';

const URL = 'https://gis.example/server/rest/services/Atelier/Repairs/FeatureServer/3';
const OTHER = 'https://gis.example/server/rest/services/Atelier/Tools/FeatureServer/3';

// All of them may lead to the layer of URL.
const SAME = [
  URL,
  `${URL}/`,
  `${URL}//`,
  ` ${URL} `,
  URL.toUpperCase(),
  URL.replace('Repairs', 'rEPAIRS'),
  URL.replace('/rest/services/', '/rest/SERVICES/'),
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
  // Its doors for other standards have no `/rest`.
  URL.replace('/rest/', '/').replace('FeatureServer/3', 'MapServer/WMSServer'),
  URL.replace('/rest/', '/').replace('FeatureServer/3', 'MapServer/WFSServer?service=WFS'),
  URL.replace('/rest/', '/').replace('FeatureServer/3', 'FeatureServer/WFSServer'),
  // Another door of the same host: port 6443, or another web adaptor.
  URL.replace('/server/', ':6443/arcgis/'),
  URL.replace('/server/', '/'),
  URL.replace('/server/', '/portal/sharing/servers/a1/'),
  // The whole service.
  URL.replace('/3', ''),
  URL.replace('/3', '/'),
  URL.replace('/3', '/3x'),
];
test.each(SAME)('"%s" may be the same layer, and is not the same address', (address) => {
  expect(canReadAddress(address)).toBe(true);
  expect(sameLayer(URL, address)).toBe(true);
  expect(sameLayer(address, URL)).toBe(true);
  expect(sameLayer(OTHER, address)).toBe(false);
  // `:443` is the one that a browser drops.
  expect(sameExactAddress(URL, address)).toBe(
    [URL, URL.replace('.example', '.example:443')].includes(address),
  );
});
test('names that the schemas of a map refuse are compared too', () => {
  for (const [a, b] of [
    ['Atelier%20(1)', 'atelier (1)'],
    ["l'atelier", 'L%27Atelier'],
    ['A+B', 'a%2Bb'],
    ['R\u00e9parations', 'Re\u0301parations'],
    ['R\u00e9parations', 'R%C3%A9parations'],
  ] as const) {
    expect(sameLayer(URL.replace('Repairs', a), URL.replace('Repairs', b))).toBe(true);
    expect(sameLayer(URL.replace('Repairs', a), URL)).toBe(false);
  }
  const host = URL.replace('gis.example', 'gis_1.example');
  expect(sameLayer(host, `${host}/`)).toBe(true);
  expect(sameLayer(host, URL)).toBe(false);
  const far = URL.replace('/3', '/12345678901234567890');
  expect(sameLayer(far, far)).toBe(true);
  expect(sameLayer(far, far.replace('890', '891'))).toBe(false);
});
test.each([
  '',
  'repairs',
  'ftp://gis.example/Repairs/FeatureServer/3',
  'https://proxy.example/repairs',
  'https://gis.example/a%/FeatureServer/3',
  'https://gis.example/a%ff/FeatureServer/3',
  `https://gis.example/%${'25'.repeat(20)}41/FeatureServer/3`,
  `https://gis.example/${'x'.repeat(5000)}/FeatureServer/3`,
])('nobody knows what "%.60s" leads to: it may be any layer', (address) => {
  expect(canReadAddress(address)).toBe(false);
  expect(sameLayer(URL, address)).toBe(true);
  expect(sameLayer(address, URL)).toBe(true);
  expect(sameExactAddress(address, address)).toBe(false);
});
test.each([
  ['another layer', URL.replace('/3', '/33')],
  ['another service', OTHER],
  ['another folder', URL.replace('Atelier/', '')],
  ['another host', URL.replace('gis.', 'maps.')],
])('%s is not the same', (_, address) => {
  expect(sameLayer(address, URL)).toBe(false);
  expect(sameLayer(URL, address)).toBe(false);
});
test('hosts are compared for the addresses that cannot be read', () => {
  const wms = 'https://GIS.example.:8443/wms?map=100%';
  expect(maybeSameHost(wms, URL)).toBe(true);
  expect(maybeSameHost('https://geo.example/wms', URL)).toBe(false);
  // No host to compare: in doubt, the same.
  for (const bad of ['', 'repairs', 'ftp://geo.example/wms']) {
    expect(maybeSameHost(bad, URL)).toBe(true);
    expect(maybeSameHost(URL, bad)).toBe(true);
  }
});
test('a service is not one of its layers', () => {
  expect(isWholeService(URL.replace('FeatureServer/3', 'MapServer'))).toBe(true);
  expect(isWholeService(URL)).toBe(false);
  expect(isWholeService('https://geo.example/wms')).toBe(false);
});
test('one address has several writings', () => {
  const accented = URL.replace('Repairs', 'Réparations');
  expect(sameExactAddress(URL, URL.replace('gis.example', 'GIS.Example:443'))).toBe(true);
  for (const same of ['R%C3%A9parations', 'R%c3%a9parations'])
    expect(sameExactAddress(accented, URL.replace('Repairs', same))).toBe(true);
  expect(sameExactAddress(URL, OTHER)).toBe(false);
});
