import { REPAIRS, SETTINGS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { refusalOf } from './LayerPicker.tsx';

const PORTAL = 'https://portal.example/portal';
const SERVER = 'https://layers.example/server';
const ADDRESS = `${SERVER}/rest/services/A/FeatureServer/0`;
const session = {
  portalUrl: PORTAL,
  settings: { ...SETTINGS, trustedUrls: [SERVER], indicators: [], policies: [] },
};

test('an address to add is that of a layer, on a trusted server, that nothing protects', () => {
  expect(refusalOf(ADDRESS, session)).toBeNull();
  for (const wrong of ['', 'zones', ADDRESS.slice(0, -2), `${ADDRESS}?token=abc`, `${ADDRESS}/query`])
    expect(refusalOf(wrong, session), wrong).toBe('address');
  expect(refusalOf('https://layers.example/other/A/FeatureServer/0', session)).toBe('untrusted');
  expect(refusalOf('https://elsewhere.example/server/A/FeatureServer/0', session)).toBe('untrusted');
  const open = { ...session.settings, publicUrls: ['https://elsewhere.example/server'] };
  expect(
    refusalOf('https://elsewhere.example/server/A/FeatureServer/0', { ...session, settings: open }),
  ).toBeNull();
  const hidden = { ...REPAIRS, disclosureThreshold: 5, source: { layerUrl: ADDRESS, label: 'A' } };
  const { settings } = session;
  expect(refusalOf(ADDRESS, { ...session, settings: { ...settings, indicators: [hidden] } })).toBe(
    'protected',
  );
});
