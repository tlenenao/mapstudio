import type { Auth } from '@mapstudio/auth';
import type { AppSettings, Definition } from '@mapstudio/core';
import { LOCATED, SETTINGS } from '@mapstudio/data/testing';
import { createElement } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { readFigures } from '../../../server/src/jobs/data.ts';
import {
  ADDED,
  chart,
  indicatorsOf,
  kpi,
  layersOf,
  pageWith,
  sixBlocks,
  table,
  ZONINGS,
} from '../../../server/src/testing/figures.ts';
import type { BlockData } from './bindings.ts';
import { openData } from './open.ts';
import { useBlockData } from './useBlockData.ts';

// Just enough of a page for a component that draws nothing.
const node = <T extends object>(type: number, more: T) =>
  Object.assign(new EventTarget(), { nodeType: type, nodeName: 'DIV', tagName: 'DIV', ...more });
const win = Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, event: undefined });
const doc = node(9, { defaultView: win, visibilityState: 'visible' });
// For the whole file: React may still work after a test.
Object.assign(globalThis, { window: Object.assign(win, { document: doc }), document: doc });

const token = async () => ({ token: 't', expiresAt: Number.POSITIVE_INFINITY });
const tokens = { freshToken: token, refresh: token };
const portalUrl = 'https://portal.example/server';
const NOW = new Date('2026-01-15T10:00:00Z');

/** What the editor shows of a page, by the real hook, cache and data client. */
async function inEditor(definition: Definition, settings: AppSettings) {
  const { createRoot } = await import('react-dom/client');
  const auth = { ...tokens, subscribe: () => () => {}, getState: () => ({ status: 'signed-in' }) };
  const session = openData(
    auth as unknown as Auth,
    { portalUrl, clientId: 'x' },
    settings,
    async () => settings,
  );
  const root = createRoot(node(1, { ownerDocument: doc }) as unknown as Element);
  let shown: ReadonlyMap<string, BlockData> = new Map();
  const Shown = () => {
    shown = useBlockData(session, definition);
    return null;
  };
  root.render(createElement(Shown));
  try {
    await vi.waitFor(() => {
      expect(shown.size).toBeGreaterThan(0);
      for (const { status } of shown.values()) expect(status).toBe('ready');
    }, 5000);
  } finally {
    root.unmount();
    session.cache.unmount();
    session.cache.clear();
  }
  return [...shown].map(([block, data]) => {
    if (data.status !== 'ready' || data.failed) throw new Error(`${block} is not whole`);
    const { result, others, reference, shapes = null } = data.loaded;
    return { block, result, others, reference, shapes };
  });
}
/** But for the moment when the layer was asked. */
const undated = (figures: unknown) =>
  JSON.parse(JSON.stringify(figures, (key, value) => (key === 'queriedAt' ? undefined : value)));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const inZone = (() => {
  const page = pageWith(
    kpi('total', { reference: 'sector', compare: 'previous-year' }),
    table('two', { with: ['parts@1'], groupBy: { kind: 'dimension', dimension: 'outcome', limit: 5 } }),
    chart('around', undefined, 'locator-map'),
  );
  page.parameters.entity = { level: 'zone', code: 'Z03' };
  return page;
})();
const zones = pageWith(
  table('two', { with: ['parts@1'], groupBy: { kind: 'dimension', dimension: 'zone', limit: 2 } }),
  chart('map', undefined, 'schematic-map'),
  chart('split', {
    groupBy: { kind: 'dimension', dimension: 'zone', limit: 4 },
    splitBy: { kind: 'dimension', dimension: 'outcome', limit: 3 },
  }),
);
test.each<[string, Definition, number | null]>([
  ['six blocks', sixBlocks(), null],
  ['an entity, with its reference and its contours', inZone, null],
  ['a map, a crossed chart and two indicators', zones, null],
  ['a layer with a threshold', pageWith(kpi('total'), chart('zones')), 5],
])('a job reads the figures of the editor: %s', async (_label, definition, threshold) => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubGlobal('fetch', layersOf().fetch);
  const thresholds = threshold ? [{ layer: LOCATED.source.layerUrl, threshold }] : [];
  const settings = { ...SETTINGS, thresholds, zonings: ZONINGS, projection: 3035, timeZone: 'Europe/Berlin' };
  const expected = await inEditor(definition, { ...settings, indicators: [LOCATED, ADDED] });
  const { results } = await readFigures(definition, {
    ...{ lease: tokens, trustedUrls: [portalUrl], settings, now: NOW },
    indicators: indicatorsOf(LOCATED, ADDED),
    signal: new AbortController().signal,
  });
  expect(undated(results)).toEqual(undated(expected));
});
