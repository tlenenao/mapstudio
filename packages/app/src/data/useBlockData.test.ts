import type { Auth } from '@mapstudio/auth';
import {
  type DataResult,
  type Definition,
  type Indicator,
  neutralOptions,
  neutralRequest,
  newDefinition,
  pageOf,
  type ZoneShapes,
} from '@mapstudio/core';
import { type DataClient, DataError, type DataScope, type Frame } from '@mapstudio/data';
import { PARTS, REPAIRS, SETTINGS, WAIT_TIME, ZONES } from '@mapstudio/data/testing';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { ready } from '../page/testing.ts';
import { ApiFailure } from '../persistence/api.ts';
import { refusalTexts } from '../texts/refusals.ts';
import { texts } from '../texts.ts';
import type { BlockData } from './bindings.ts';
import { messageOf } from './messages.ts';
import { openData } from './open.ts';
import { follow, retryFailed, useBlockData, useVersions, type VersionState } from './useBlockData.ts';

const result = (total: number) =>
  ({
    ...{ indicator: 'x@1', total, period: null, compare: 'none', points: [] as DataResult['points'] },
    grouping: { kind: 'none' },
  }) as DataResult;
const loading: BlockData = { status: 'loading' };

test('nothing changed: the same Map, and the same entries', () => {
  const [a, b] = [result(1), result(2)];
  const before = follow(new Map(), [
    ['a', ready(a), 'x@1'],
    ['b', ready(b), 'x@1'],
    ['c', { status: 'error', message: 'x' }, 'x@1'],
    ['d', loading, 'x@1'],
  ]);
  const again = follow(before, [
    ['a', ready(a), 'x@1'],
    ['b', ready(b), 'x@1'],
    ['c', { status: 'error', message: 'x' }, 'x@1'],
    ['d', { status: 'loading' }, 'x@1'],
  ]);
  expect(again).toBe(before);
  const changed = follow(before, [
    ['a', ready(a), 'x@1'],
    ['b', ready(result(3)), 'x@1'],
    ['c', { status: 'error', message: 'y' }, 'x@1'],
    ['d', loading, 'x@1'],
  ]);
  expect(changed).not.toBe(before);
  expect(changed.get('a')).toBe(before.get('a'));
  expect(changed.get('c')).toEqual({ status: 'error', message: 'y' });
});
test('a block that leaves the page leaves the Map', () => {
  const before = follow(new Map(), [
    ['a', loading, 'x@1'],
    ['b', loading, 'x@1'],
  ]);
  expect([...follow(before, [['b', loading, 'x@1']]).keys()]).toEqual(['b']);
});
test('the last value stays while the next one loads, however many times the request changes', () => {
  const value = result(240);
  const first = follow(new Map(), [['a', ready(value), 'x@1']]);
  const second = follow(first, [['a', loading, 'x@1']]);
  expect(second.get('a')).toEqual({
    status: 'loading',
    previous: { result: value, others: [], reference: null },
  });
  expect(follow(second, [['a', loading, 'x@1']])).toBe(second);
  const failed = follow(second, [['a', { status: 'error', message: 'x' }, 'x@1']]);
  expect(follow(failed, [['a', loading, 'x@1']]).get('a')).toEqual({ status: 'loading' });
});
test('every failure has its sentence, which quotes nobody', () => {
  expect(messageOf(new DataError('changed'))).toBe('Les données ont changé pendant la lecture.');
  expect(messageOf(new DataError('refused', 'period-not-started'))).toBe(
    'Cette période n’a pas encore commencé.',
  );
  expect(messageOf(new DataError('refused'))).toBe(texts.data.errors.refused);
  // Of the territories, not of the figures: a shorter period would change nothing.
  expect(messageOf(new DataError('refused', 'too-many-entities'))).toMatch(/liste des territoires/);
  expect(messageOf(new DataError('denied', 'entities-denied'))).toMatch(/liste des territoires/);
  expect(messageOf(new ApiFailure('offline'))).toBe(texts.data.unread);
  expect(messageOf(new ApiFailure('unauthenticated'))).toBe(texts.data.errors.token);
  expect(messageOf(new Error('select * from secret'))).toBe(texts.data.errors.unexpected);
});

/** The real hook and cache, in just enough of a page for a component that draws nothing. */
describe('in a page', async () => {
  const node = <T extends object>(type: number, more: T) =>
    Object.assign(new EventTarget(), { nodeType: type, nodeName: 'DIV', tagName: 'DIV', ...more });
  const win = Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, event: undefined });
  const doc = node(9, { defaultView: win, visibilityState: 'visible' });
  vi.stubGlobal('window', Object.assign(win, { document: doc }));
  vi.stubGlobal('document', doc);
  const { createRoot } = await import('react-dom/client');

  const page = (indicator: Indicator, year: number, own = {}): Definition => {
    const definition = newDefinition('p');
    const block: Definition['pages'][number]['blocks'][number] = {
      id: 'a',
      type: 'kpi',
      mode: 'auto',
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
      alt: null,
      group: null,
      ...{ label: null, kind: 'figure', target: null },
      data: {
        from: 'catalogue',
        request: {
          ...neutralRequest(),
          indicator: `${indicator.id}@${indicator.version}`,
          groupBy: { kind: 'none' },
          compare: 'none',
          ...own,
        },
      },
    };
    return {
      ...definition,
      parameters: { ...definition.parameters, period: { kind: 'year', year } },
      pages: [{ ...pageOf(definition), blocks: [block] }],
    };
  };
  const token = async () => ({ token: 't', expiresAt: Number.POSITIVE_INFINITY });
  const auth = {
    ...{ subscribe: () => () => {}, getState: () => ({ status: 'signed-in' }) },
    ...{ freshToken: token, refresh: token },
  } as unknown as Auth;
  const unknown = () => Response.json({ error: 'not-found' }, { status: 404 });
  const never = () => new Promise<never>(() => {});
  // Its reference is read in another layer.
  const WIDER: Indicator = {
    ...REPAIRS,
    id: 'wider',
    references: [
      { id: 'all', label: 'Tout l’atelier', source: { ...REPAIRS.source, layerId: 7 }, keys: [] },
    ] as unknown as Indicator['references'],
  };
  const NORTH = { level: 'zone', code: '1' };
  function open() {
    const settings = {
      ...{ ...SETTINGS, indicators: [REPAIRS, WAIT_TIME, PARTS, WIDER], projection: 3035 },
      zonings: [{ ...ZONES, hasShapes: true }],
    };
    const fingerprint = vi.fn<DataClient['fingerprint']>(async () => 'f1');
    const run = vi.fn(
      async (
        indicator: Indicator,
        _request: unknown,
        _scope: DataScope,
        _signal?: AbortSignal,
        _keys?: readonly string[],
        _frame?: Frame | null,
      ) =>
        ({
          ...{ indicator: `${indicator.id}@${indicator.version}`, total: 240 },
          points: [{ key: 'b' }, { key: 'a' }],
        }) as DataResult,
    );
    const reference = vi.fn<DataClient['reference']>(async () => ({ name: 'Tout', total: 9 }) as DataResult);
    const shapes = vi.fn<DataClient['shapes']>(async () => ({ zoning: 'zone', zones: [] }));
    const service = vi.fn(async (_path: string, _init?: RequestInit) => unknown());
    vi.stubGlobal('fetch', service);
    const session = {
      ...openData(
        auth,
        { portalUrl: 'https://portal.example/portal', clientId: 'x' },
        settings,
        async () => settings,
      ),
      data: { fingerprint, run, reference, shapes } as unknown as DataClient,
    };
    const root = createRoot(node(1, { ownerDocument: doc }) as unknown as Element);
    let shown: BlockData | undefined;
    let all: ReadonlyMap<string, BlockData> = new Map();
    let versions: ReadonlyMap<string, VersionState> = new Map();
    const Shown = ({ definition }: { definition: Definition }) => {
      all = useBlockData(session, definition);
      versions = useVersions(session, definition);
      shown = all.get('a');
      return null;
    };
    return {
      fingerprint,
      run,
      reference,
      shapes,
      settings,
      service,
      retry: () => retryFailed(session),
      all: () => all,
      version: (ref: string) => versions.get(ref),
      versions: () => versions,
      show: (definition: Definition) => root.render(createElement(Shown, { definition })),
      expectShown: (expected: unknown) =>
        vi.waitFor(() => expect(shown).toMatchObject(expected as object), 3000),
      last: () => shown,
      close: () => {
        root.unmount();
        session.cache.unmount();
        session.cache.clear();
      },
    };
  }
  const see = (visibilityState: string) => {
    doc.visibilityState = visibilityState;
    for (const target of [doc, win]) target.dispatchEvent(new Event('visibilitychange'));
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  const total = (value: number) => ({ status: 'ready', loaded: { result: { total: value } } });

  let tab: ReturnType<typeof open>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-01-15T22:58:00Z') });
    tab = open();
  });
  afterEach(() => {
    tab.close();
    see('visible');
    vi.useRealTimers();
  });

  test('on return to the tab, a layer that changed is read again, after 60 seconds only', async () => {
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown(total(240));
    tab.fingerprint.mockResolvedValue('f2');
    tab.run.mockResolvedValue({ total: 241 } as DataResult);
    vi.setSystemTime(Date.now() + 59_000);
    see('hidden');
    see('visible');
    await settle();
    expect(tab.fingerprint).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 2_000);
    see('hidden');
    see('visible');
    await tab.expectShown(total(241));
    expect([tab.fingerprint.mock.calls.length, tab.run.mock.calls.length]).toEqual([2, 2]);
  });
  test('a renewal that failed, whatever the reason, is tried again on the next return', async () => {
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown(total(240));
    tab.fingerprint.mockRejectedValueOnce(new DataError('token')).mockResolvedValue('f2');
    vi.setSystemTime(Date.now() + 61_000);
    see('hidden');
    see('visible');
    await settle();
    expect(tab.fingerprint).toHaveBeenCalledTimes(2);
    tab.run.mockResolvedValue({ total: 241 } as DataResult);
    see('hidden');
    see('visible');
    await tab.expectShown(total(241));
  });
  test('on a tab that stays visible, a new period renews a fingerprint of over 60 seconds, once', async () => {
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown(total(240));
    tab.fingerprint.mockResolvedValue('f2');
    tab.show(page(REPAIRS, 2023));
    await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(2));
    await settle();
    expect(tab.fingerprint).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    // Drawn again with the same questions: nothing is asked.
    tab.show(page(REPAIRS, 2023));
    await settle();
    expect(tab.fingerprint).toHaveBeenCalledTimes(1);
    tab.run.mockResolvedValue({ total: 241 } as DataResult);
    tab.show(page(REPAIRS, 2022));
    await vi.waitFor(() => expect(tab.fingerprint).toHaveBeenCalledTimes(2));
    await tab.expectShown(total(241));
    await settle();
    // 2022 under each fingerprint.
    expect([tab.fingerprint.mock.calls.length, tab.run.mock.calls.length]).toEqual([2, 4]);
  });
  test('a new period does not ask again for a fingerprint that was denied', async () => {
    tab.fingerprint.mockRejectedValue(new DataError('denied'));
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown({ status: 'error', message: texts.data.errors.denied });
    tab.show(page(REPAIRS, 2023));
    await settle();
    expect(tab.fingerprint).toHaveBeenCalledTimes(1);
  });
  test('a second attempt due in a hidden tab is made on return', async () => {
    tab.run.mockRejectedValueOnce(new DataError('unreachable'));
    tab.show(page(REPAIRS, 2024));
    await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(1));
    see('hidden');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(tab.run).toHaveBeenCalledTimes(1);
    see('visible');
    await tab.expectShown(total(240));
  });
  test.each([
    ['unreachable', 3],
    ['timeout', 3],
    ['denied', 1],
    ['refused', 1],
  ] as const)('on return to the tab, after %s: %i requests in all', async (code, requests) => {
    tab.run.mockRejectedValue(new DataError(code));
    tab.show(page(REPAIRS, 2024));
    // The failure of the result, although the fingerprint is known.
    await tab.expectShown({ status: 'error', message: texts.data.errors[code] });
    see('hidden');
    see('visible');
    await settle();
    expect(tab.run).toHaveBeenCalledTimes(requests);
  });
  test('the failure of the fingerprint is that of the block', async () => {
    tab.fingerprint.mockRejectedValue(new DataError('denied'));
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown({ status: 'error', message: texts.data.errors.denied });
    expect(tab.run).not.toHaveBeenCalled();
  });
  test('the figure of an indicator never waits under the name of another', async () => {
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown(total(240));
    tab.run.mockImplementation(never);
    tab.show(page(REPAIRS, 2023));
    await tab.expectShown({ status: 'loading', previous: { result: { total: 240 } } });
    tab.show(page(WAIT_TIME, 2023));
    await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(3));
    expect(tab.last()).toEqual({ status: 'loading' });
  });
  describe('a version that the settings do not offer', () => {
    // What was published since hides nothing: the rule of masking is that of the version read.
    const OLD: Indicator = { ...REPAIRS, version: 7, name: 'Ancien nom', disclosureThreshold: 5 };
    const entry = (content: unknown, retired = false) => Response.json({ content, retired });
    test('is read once for ten blocks, and its data are asked with its own rules', async () => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      tab.service.mockReturnValue(promise);
      const definition = page(OLD, 2024);
      const { blocks } = pageOf(definition);
      const [block] = blocks;
      if (!block) throw new Error('no block');
      for (let i = 0; i < 9; i++) blocks.push({ ...block, id: `b${i}` });
      tab.show(definition);
      await tab.expectShown({ status: 'loading' });
      expect(tab.fingerprint).not.toHaveBeenCalled();
      resolve(entry(OLD, true));
      await tab.expectShown(total(240));
      expect([...tab.all().values()].map(({ status }) => status)).toEqual(Array(10).fill('ready'));
      expect(tab.version('repairs@7')).toEqual({
        status: 'ready',
        indicator: OLD,
        retired: true,
        isRaised: false,
      });
      expect(tab.service.mock.calls.map(([path]) => path)).toEqual(['/api/catalogue/indicator/repairs/7']);
      expect(tab.service.mock.calls[0]?.[1]?.headers).toMatchObject({ 'X-Esri-Authorization': 'Bearer t' });
      expect(tab.run.mock.calls.map(([indicator]) => indicator)).toEqual([OLD]);
      // Neither the return to the tab nor another page asks again: a version never changes.
      tab.show(page(REPAIRS, 2024));
      await vi.waitFor(() => expect(tab.version('repairs@7')).toBeUndefined());
      vi.setSystemTime(Date.now() + 3_600_000);
      see('hidden');
      see('visible');
      tab.show(definition);
      await vi.waitFor(() => expect(tab.version('repairs@7')).toMatchObject({ status: 'ready' }));
      expect(tab.service).toHaveBeenCalledTimes(1);
    });
    test('with a raised threshold, it is asked with that one, and says so', async () => {
      const raised = { ...OLD, disclosureThreshold: 11 };
      tab.settings.thresholds = [{ layer: OLD.source.layerUrl, threshold: 11 }];
      tab.service.mockResolvedValue(entry(OLD));
      tab.show(page(OLD, 2024));
      await tab.expectShown(total(240));
      expect(tab.version('repairs@7')).toEqual({
        ...{ status: 'ready', indicator: OLD, retired: false, isRaised: true },
      });
      expect(tab.run.mock.calls.map(([indicator]) => indicator)).toEqual([raised]);
    });
    test('beside another version of the same indicator, each block keeps its own', async () => {
      const older = { ...OLD, version: 6, disclosureThreshold: null };
      tab.service.mockImplementation(async (path) => entry(path.endsWith('/7') ? OLD : older));
      const definition = page(OLD, 2024);
      const [other] = pageOf(page(older, 2024)).blocks;
      if (!other) throw new Error('no block');
      pageOf(definition).blocks.push({ ...other, id: 'b' });
      tab.show(definition);
      await vi.waitFor(() =>
        expect([...tab.all()]).toMatchObject([
          ['a', { status: 'ready', loaded: { result: { indicator: 'repairs@7' } } }],
          ['b', { status: 'ready', loaded: { result: { indicator: 'repairs@6' } } }],
        ]),
      );
      expect(tab.run.mock.calls.map(([indicator]) => indicator)).toEqual([
        OLD,
        // One threshold for a layer: the highest.
        { ...older, disclosureThreshold: 5 },
      ]);
    });
    test.each([
      ['offered', REPAIRS],
      ['read', OLD],
    ])(
      '%s, keeps the same Map while the page is edited: the settings do not render again',
      async (_, one) => {
        tab.service.mockImplementation(async () => entry(OLD));
        tab.show(page(one, 2024));
        await tab.expectShown(total(240));
        const before = tab.versions();
        tab.show(page(one, 2023));
        await settle();
        expect(tab.versions()).toBe(before);
      },
    );
    test('offered, is not asked to the service', async () => {
      tab.show(page(REPAIRS, 2024));
      await tab.expectShown(total(240));
      expect(tab.version('repairs@1')).toEqual({
        status: 'ready',
        indicator: REPAIRS,
        retired: false,
        isRaised: false,
      });
      expect(tab.service).not.toHaveBeenCalled();
    });
    test('unknown to the service, says so and is never asked again', async () => {
      tab.show(page(OLD, 2024));
      await tab.expectShown({ status: 'error', message: texts.data.unknownIndicator, isLasting: true });
      vi.setSystemTime(Date.now() + 3_600_000);
      see('hidden');
      see('visible');
      await tab.retry();
      await settle();
      expect(tab.service).toHaveBeenCalledTimes(1);
      expect(tab.fingerprint).not.toHaveBeenCalled();
    });
    // Only the service can say that a version does not exist.
    test.each<[string, () => Response]>([
      ['the page of a proxy', () => new Response('<html>', { status: 404 })],
      ['something else', () => new Response('<html>')],
      ['another shape', () => entry({ id: 'repairs' })],
      ['no content', () => entry(null)],
      ['another version', () => entry({ ...OLD, version: 6 })],
      ['a failure', () => Response.json({ error: 'unavailable' }, { status: 503 })],
    ])('answered by %s, says that it was not read, and is asked again on demand', async (_, answer) => {
      tab.service.mockImplementation(async () => answer());
      tab.show(page(OLD, 2024));
      await tab.expectShown({ status: 'error', message: texts.data.unread });
      // The second attempt is made alone, and there is no third.
      expect(tab.service).toHaveBeenCalledTimes(2);
      tab.service.mockImplementation(async () => entry(OLD));
      await tab.retry();
      await tab.expectShown(total(240));
    });
  });
  test('a block with its own period and entity ignores those of the page', async () => {
    const own = { period: { kind: 'year', year: 2020 }, entity: null };
    tab.show(page(REPAIRS, 2024, own));
    await tab.expectShown(total(240));
    const other = page(REPAIRS, 2023, own);
    tab.show({ ...other, parameters: { ...other.parameters, entity: { level: 'zone', code: '1' } } });
    await settle();
    expect(tab.run).toHaveBeenCalledTimes(1);
  });
  describe('several asks', () => {
    const versionOf = ({ id, version }: Indicator) => `${id}@${version}`;
    const wide = { reference: 'all', entity: NORTH };
    test('another indicator takes the groups of the main one, once they are known', async () => {
      const groupBy = { kind: 'dimension', dimension: 'zone', limit: 4 };
      tab.show(page(REPAIRS, 2024, { groupBy, with: [versionOf(PARTS)] }));
      await tab.expectShown({
        loaded: { result: { indicator: 'repairs@1' }, others: [{ indicator: 'parts@1' }] },
      });
      expect(tab.run.mock.calls.map(([{ id }, , , , keys]) => [id, keys])).toEqual([
        ['repairs', undefined],
        ['parts', ['b', 'a']],
      ]);
      // Without groups of its own to follow.
      tab.show(page(REPAIRS, 2023, { groupBy: { kind: 'time', unit: 'month' }, with: [versionOf(PARTS)] }));
      await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(4));
      expect(tab.run.mock.calls[3]?.[4]).toBeUndefined();
    });
    test('the block waits for all of them, and only shows the last value whole', async () => {
      const { promise, resolve } = Promise.withResolvers<DataResult>();
      tab.reference.mockReturnValue(promise);
      tab.show(page(REPAIRS, 2024, wide));
      await vi.waitFor(() => expect(tab.reference).toHaveBeenCalledTimes(1));
      await settle();
      expect(tab.last()).toEqual({ status: 'loading' });
      resolve(result(9));
      await tab.expectShown({ status: 'ready', loaded: { result: { total: 240 }, reference: { total: 9 } } });
      expect(tab.reference.mock.calls[0]?.[1]).toMatchObject({ reference: 'all' });
      expect(tab.reference.mock.calls[0]?.[2]).toMatchObject({ entity: NORTH });
    });
    test('without an entity, no reference is asked', async () => {
      tab.show(page(REPAIRS, 2024, { reference: 'all' }));
      await tab.expectShown({ status: 'ready', loaded: { reference: null } });
      expect(tab.reference).not.toHaveBeenCalled();
    });
    test('one that failed is said beside the value, and is the only one asked again', async () => {
      tab.reference.mockRejectedValue(new DataError('denied'));
      tab.run.mockImplementation(async ({ id }) => {
        if (id === 'parts') throw new DataError('refused');
        return { ...result(240), points: [] };
      });
      tab.show(page(REPAIRS, 2024, { ...wide, with: [versionOf(PARTS)] }));
      const { noReference, noOther, errors } = texts.data;
      await tab.expectShown({
        ...{ status: 'ready', loaded: { result: { total: 240 }, others: [], reference: null } },
        failed: [noOther('Pièces changées', errors.refused), noReference(errors.denied)],
      });
      tab.run.mockResolvedValue(result(5));
      tab.reference.mockResolvedValue(result(9));
      await tab.retry();
      await tab.expectShown({
        loaded: { result: { total: 240 }, others: [{ total: 5 }], reference: { total: 9 } },
      });
      expect(tab.last()).not.toHaveProperty('failed');
      expect(tab.run.mock.calls.map(([{ id }]) => id)).toEqual(['repairs', 'parts', 'parts']);
    });
    test('what another try cannot change says so, unless another part can still come', async () => {
      const refused = new DataError('refused', 'unknown-dimension');
      tab.reference.mockRejectedValue(new DataError('denied'));
      tab.run.mockImplementation(async ({ id }) => {
        if (id === 'parts') throw refused;
        return result(240);
      });
      tab.show(page(REPAIRS, 2024, { with: [versionOf(PARTS)] }));
      await tab.expectShown({ status: 'ready', failed: [expect.any(String)], isLasting: true });
      tab.show(page(REPAIRS, 2024, { ...wide, with: [versionOf(PARTS)] }));
      await tab.expectShown({ status: 'ready', failed: [expect.any(String), expect.any(String)] });
      expect(tab.last()).not.toHaveProperty('isLasting');
      tab.run.mockRejectedValue(new DataError('refused', 'unknown-entity'));
      tab.show(page(REPAIRS, 2023));
      await tab.expectShown({
        ...{ status: 'error', isLasting: true },
        message: refusalTexts.refusals['unknown-entity'],
      });
    });
    test('the main one that failed is the failure of the block', async () => {
      tab.run.mockRejectedValue(new DataError('denied'));
      tab.show(page(REPAIRS, 2024, wide));
      await tab.expectShown({ status: 'error', message: texts.data.errors.denied });
    });
    test('a reference with a layer of its own is read again when that layer changes', async () => {
      tab.fingerprint.mockImplementation(async ({ source }) => (source === WIDER.source ? 'own' : 'f1'));
      tab.show(page(WIDER, 2024, wide));
      await tab.expectShown({ status: 'ready' });
      tab.fingerprint.mockImplementation(async ({ source }) => (source === WIDER.source ? 'own' : 'f2'));
      vi.setSystemTime(Date.now() + 61_000);
      see('hidden');
      see('visible');
      await vi.waitFor(() => expect(tab.reference).toHaveBeenCalledTimes(2));
      expect(tab.run).toHaveBeenCalledTimes(1);
    });
    test('an entity left before its answer: the request is stopped, and nothing old is shown as new', async () => {
      const signals: (AbortSignal | undefined)[] = [];
      tab.run.mockImplementation(async (_, __, { entity }, signal) => {
        signals.push(signal);
        return entity?.code === '2' ? never() : { ...result(entity ? 7 : 240), indicator: 'repairs@1' };
      });
      tab.show(page(REPAIRS, 2024));
      await tab.expectShown(total(240));
      tab.show(page(REPAIRS, 2024, { entity: { ...NORTH, code: '2' } }));
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      expect(tab.last()).toMatchObject({ status: 'loading', previous: { result: { total: 240 } } });
      tab.show(page(REPAIRS, 2024, { entity: NORTH }));
      await tab.expectShown(total(7));
      expect(signals.map((signal) => signal?.aborted)).toEqual([false, true, false]);
    });
    test('a filter that the second indicator does not have refuses the block: nothing is counted without it', async () => {
      const filter = {
        match: 'all',
        groups: [{ match: 'all', conditions: [{ op: 'not-empty', dimension: 'outcome' }] }],
      };
      tab.settings.indicators[1] = { ...PARTS, dimensions: [] };
      tab.show(page(REPAIRS, 2024, { with: ['parts@1'], filter }));
      await tab.expectShown({ status: 'error', message: refusalTexts.refusals['filter-not-computable'] });
      expect(tab.run).not.toHaveBeenCalled();
    });
    test('another indicator that the settings do not offer is read at its exact version', async () => {
      const older = { ...PARTS, version: 7 };
      tab.service.mockImplementation(async () => Response.json({ content: older, retired: false }));
      tab.show(page(REPAIRS, 2024, { with: ['parts@7'] }));
      await tab.expectShown({ status: 'ready', loaded: { others: [{ indicator: 'parts@7' }] } });
      expect(tab.run.mock.calls[1]?.[0]).toEqual(older);
    });
  });
  describe('a layer with a threshold', () => {
    const SAFE: Indicator = { ...REPAIRS, disclosureThreshold: 5 };
    const zone = { groupBy: { kind: 'dimension', dimension: 'zone', limit: 4 } };
    const month = { groupBy: { kind: 'time', unit: 'month' } };
    const both = (first: object, second: object, change: (block: object) => object = (one) => one) => {
      const definition = page(REPAIRS, 2024, first);
      const [other] = pageOf(page(REPAIRS, 2024, second)).blocks;
      pageOf(definition).blocks.push({ ...change(other as object), id: 'b' } as never);
      return definition;
    };
    beforeEach(() => {
      tab.settings.indicators[0] = SAFE;
    });
    test('the block that asks for too much says what to take away, and sends nothing', async () => {
      tab.show(both(zone, month));
      await tab.expectShown(total(240));
      expect(tab.all().get('b')).toEqual({
        ...{ status: 'error', isLasting: true },
        message: refusalTexts.refusals['protected-grouping'],
      });
      expect(tab.run).toHaveBeenCalledTimes(1);
      // What the whole page asks goes with the only request.
      expect(tab.run.mock.calls[0]?.[5]).toMatchObject({ groupBy: { zoning: 'zone' } });
    });
    test('a statistic of the author is refused on a layer with a threshold, and read on another', async () => {
      const own = (source: Indicator['source']) =>
        both({}, {}, (block) => ({ ...block, data: ownData('b', { source }) }));
      tab.show(own(REPAIRS.source));
      await tab.expectShown(total(240));
      expect(tab.all().get('b')).toEqual({
        ...{ status: 'error', isLasting: true },
        message: refusalTexts.refusals['protected-request'],
      });
      expect(tab.run).toHaveBeenCalledTimes(1);
      const source = {
        ...REPAIRS.source,
        layerUrl: 'https://maps.example/rest/services/Free/FeatureServer/0',
      };
      tab.settings.indicators.push({ ...REPAIRS, id: 'free', source });
      tab.show(own(source));
      await vi.waitFor(() => expect(tab.all().get('b')).toMatchObject({ status: 'ready' }));
      expect(tab.run.mock.calls[1]?.[0]).toMatchObject({ name: 'Prix', disclosureThreshold: 5 });
    });
    test('beside a statistic of the author, a refusal names the block that causes it', async () => {
      tab.settings.indicators[0] = REPAIRS;
      const { source, date, entityFields } = REPAIRS;
      const data = ownData('b', { name: 'Prix', source, date, entityFields });
      const beside = (first: object) => both(first, {}, (block) => ({ ...block, label: 'Prix moyen', data }));
      const conditions = [{ op: 'empty', dimension: 'zone' }];
      const filter = { match: 'all', groups: [{ match: 'all', conditions }] };
      tab.show(beside({ filter }));
      await tab.expectShown({
        status: 'error',
        message: `${refusalTexts.ownCause('Prix moyen')} ${refusalTexts.refusals['protected-request']}`,
      });
      expect(refusalTexts.ownCause('Prix moyen')).toMatch(/statistique propre du bloc « Prix moyen »/);
      // Its layer has a threshold without it: it is not the cause.
      tab.settings.thresholds = [{ layer: source.layerUrl, threshold: 5 }];
      tab.show(beside({ filter, compare: 'previous-year' }));
      await tab.expectShown({ message: refusalTexts.refusals['protected-request'] });
    });
    describe('the values beside a statistic of the author', () => {
      const { source, date, entityFields } = REPAIRS;
      const beside = (layerUrl = source.layerUrl) =>
        both({}, {}, (block) => ({
          ...{ ...block, label: null },
          data: ownData('b', { name: 'Prix', source: { ...source, layerUrl }, date, entityFields }),
        }));
      beforeEach(() => {
        tab.settings.indicators[0] = REPAIRS;
      });
      const answers = (more: Partial<DataResult>) =>
        tab.run.mockImplementation(async ({ id, version }) => ({
          ...{ ...result(240), indicator: `${id}@${version}` },
          ...more,
        }));
      const point = { key: '1', label: 'Nord', value: 3 };
      test.each([
        ['masked', { total: null, totalMasked: true as const }],
        ['put together', { points: [{ ...point, members: ['1', '2'] }] }],
      ])('are said to be protected when they are: %s', async (_, more) => {
        answers(more);
        tab.show(beside());
        await tab.expectShown({ status: 'ready', guard: 'Prix' });
        expect(tab.all().get('b')).not.toHaveProperty('guard');
      });
      test('are not when a group is only empty, nor on another layer of the same label', async () => {
        answers({ points: [{ ...point, value: null }] });
        tab.show(beside());
        await tab.expectShown({ status: 'ready' });
        expect(tab.last()).not.toHaveProperty('guard');
        answers({ total: null, totalMasked: true });
        const far = 'https://maps.example/rest/services/Far/FeatureServer/0';
        tab.settings.indicators.push({ ...REPAIRS, id: 'far', source: { ...source, layerUrl: far } });
        tab.fingerprint.mockResolvedValue('f9');
        tab.show(beside(far));
        await vi.waitFor(() => expect(tab.all().get('b')).toMatchObject({ status: 'ready' }));
        expect(tab.last()).not.toHaveProperty('guard');
      });
      test('are refused with their cause when only the reading tells it', async () => {
        tab.run.mockRejectedValue(new DataError('refused', 'protected-list'));
        tab.show(beside());
        await tab.expectShown({
          message: `${refusalTexts.ownCause('Prix')} ${refusalTexts.refusals['protected-list']}`,
        });
        expect(tab.all().get('b')).toMatchObject({ message: refusalTexts.refusals['protected-list'] });
      });
    });
    test('the pages of a document are judged together, as one', async () => {
      const definition = both(zone, month);
      const [first, second] = pageOf(definition).blocks;
      definition.pages = [
        { id: 'p', grid: null, blocks: [first as never] },
        { id: 'q', grid: null, blocks: [second as never] },
      ];
      tab.show(definition);
      await tab.expectShown(total(240));
      expect(tab.all().get('b')).toEqual({
        ...{ status: 'error', isLasting: true },
        message: `${refusalTexts.refusals['protected-grouping']} ${refusalTexts.allPages}`,
      });
      expect(tab.run).toHaveBeenCalledTimes(1);
      // The same question on two pages is one request.
      definition.pages = [
        definition.pages[0] as never,
        { id: 'q', grid: null, blocks: [{ ...first, id: 'b' } as never] },
      ];
      tab.show({ ...definition });
      await vi.waitFor(() => expect(tab.all().get('b')).toMatchObject(total(240)));
      expect(tab.run).toHaveBeenCalledTimes(1);
    });
    test('the thresholds of the catalogue count, without any indicator of the page that has one', async () => {
      tab.settings.indicators[0] = REPAIRS;
      tab.settings.thresholds = [{ layer: REPAIRS.source.layerUrl, threshold: 11 }];
      tab.show(both(zone, month));
      await tab.expectShown(total(240));
      expect(tab.all().get('b')).toMatchObject({ message: refusalTexts.refusals['protected-grouping'] });
      expect(tab.run.mock.calls.map(([one]) => one.disclosureThreshold)).toEqual([11]);
      expect(tab.run.mock.calls[0]?.[5]).toMatchObject({ groupBy: { zoning: 'zone' } });
    });
    test('a table typed on the page is not judged, and takes nothing from the rule of the others', async () => {
      const definition = both(zone, month);
      definition.tables.push({
        ...{ id: 't', name: 'Visites', source: 'Comptage', date: '2026-01-10' },
        columns: [
          { name: 'Mois', kind: 'text' },
          { name: 'Visites', kind: 'number' },
        ],
        rows: [['Janvier', 2]],
      });
      const { blocks } = pageOf(definition);
      const data = { from: 'table', table: 't', label: 0, value: 1, previous: null, with: [] };
      // First of the page: its grouping is not that of the page.
      blocks.unshift(Object.assign(structuredClone(blocks[0] as (typeof blocks)[number]), { id: 't', data }));
      tab.show(definition);
      await tab.expectShown(total(240));
      expect(tab.all().get('t')).toMatchObject({
        status: 'ready',
        loaded: { result: { total: 2, typed: true } },
      });
      expect(tab.all().get('b')).toMatchObject({ message: refusalTexts.refusals['protected-grouping'] });
      expect(tab.run).toHaveBeenCalledTimes(1);
      expect(tab.run.mock.calls[0]?.[5]).toMatchObject({ groupBy: { zoning: 'zone' } });
    });
    test('a refused map reads neither its zones nor its series', async () => {
      const map = (block: object) => ({
        ...block,
        ...{ type: 'chart', kind: 'schematic-map', title: null },
        options: { ...neutralOptions(), multiples: true },
      });
      const crossed = { ...zone, splitBy: { kind: 'dimension', dimension: 'type', limit: 3 } };
      tab.show(both({}, crossed, map));
      await tab.expectShown(total(240));
      expect(tab.all().get('b')).toMatchObject({ message: refusalTexts.refusals['protected-split'] });
      expect(tab.run).toHaveBeenCalledTimes(1);
      expect(tab.shapes).not.toHaveBeenCalled();
    });
    test.each([
      ['protected-period', { period: { kind: 'year', year: 2023 } }],
      ['protected-entity', { entity: NORTH }],
    ] as const)('%s: only what the page itself asks', async (reason, own) => {
      tab.show(page(REPAIRS, 2024, own));
      await tab.expectShown({ status: 'error', message: refusalTexts.refusals[reason] });
      expect(tab.run).not.toHaveBeenCalled();
      expect(tab.fingerprint).not.toHaveBeenCalled();
    });
    test('a block that joins the page changes what the others may show: they are read again', async () => {
      tab.show(page(REPAIRS, 2024));
      await tab.expectShown(total(240));
      tab.show(both({}, zone));
      await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(3));
      expect(tab.run.mock.calls.map((call) => call[5]?.groupBy?.kind)).toEqual([
        undefined,
        'dimension',
        'dimension',
      ]);
    });
    test('what is taken away brings the block back', async () => {
      tab.show(page(REPAIRS, 2024, { period: { kind: 'year', year: 2023 } }));
      await tab.expectShown({ status: 'error' });
      tab.show(page(REPAIRS, 2024));
      await tab.expectShown(total(240));
    });
    test('nothing is asked of a layer while an indicator that may protect it is read', async () => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      tab.service.mockReturnValue(promise);
      tab.settings.indicators[0] = REPAIRS;
      const definition = both(zone, month);
      const old = { ...SAFE, version: 7 };
      const [other] = pageOf(page(old, 2024)).blocks;
      pageOf(definition).blocks.unshift({ ...(other as object), id: 'c' } as never);
      tab.show(definition);
      await settle();
      expect(tab.run).not.toHaveBeenCalled();
      resolve(Response.json({ content: old, retired: false }));
      await tab.expectShown(total(240));
      expect(tab.all().get('b')).toMatchObject({ status: 'error' });
      expect(tab.run.mock.calls.map(([one]) => one.disclosureThreshold)).toEqual([5, 5]);
    });
  });
  describe('the contours of a map', () => {
    const contours = (name: string): ZoneShapes => ({
      zoning: 'zone',
      zones: [{ code: '1', name, rings: [] }],
    });
    const byZone = { groupBy: { kind: 'dimension', dimension: 'zone', limit: 50 } };
    const map = (year: number, own = {}, kind = 'schematic-map') => {
      const definition = page(REPAIRS, year, { ...byZone, ...own });
      Object.assign(pageOf(definition).blocks[0] ?? {}, { type: 'chart', kind, options: neutralOptions() });
      return definition;
    };
    test('are read for a map only, in the layer of its zoning, once for the session', async () => {
      tab.show(map(2024, {}, 'bar'));
      await tab.expectShown(total(240));
      expect(tab.shapes).not.toHaveBeenCalled();
      expect(tab.fingerprint).toHaveBeenCalledTimes(1);
      expect(tab.last()).not.toHaveProperty('loaded.shapes');
      const north = contours('north');
      tab.shapes.mockResolvedValue(north);
      const twice = map(2024);
      const [block] = pageOf(twice).blocks;
      if (block) pageOf(twice).blocks.push({ ...block, id: 'b' });
      tab.show(twice);
      await tab.expectShown({ status: 'ready', loaded: { shapes: north } });
      const shown = tab.last();
      tab.show(map(2023));
      await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(2));
      await tab.expectShown({ status: 'ready' });
      expect(tab.last()).toHaveProperty('loaded.shapes', north);
      const [zoning] = tab.settings.zonings;
      expect(tab.shapes.mock.calls.map((call) => call.toSpliced(3, 1))).toEqual([
        [zoning, null, 3035, false],
      ]);
      expect(tab.fingerprint.mock.calls[1]?.[0]).toEqual({ source: ZONES.source, date: null });
      tab.show(map(2024));
      await tab.expectShown({ status: 'ready' });
      expect((shown as { loaded?: { shapes?: unknown } }).loaded?.shapes).toBe(north);
    });
    test('a map of where the entity is asks for its neighbours too', async () => {
      const entity = { level: 'zone', code: '1' };
      tab.show(map(2024, { entity }, 'locator-map'));
      await tab.expectShown({ status: 'ready' });
      expect(tab.shapes.mock.calls[0]?.toSpliced(3, 1).slice(1)).toEqual([entity, 3035, true]);
    });
    test('the figures wait for them: a new entity never has the contours of the one before', async () => {
      const [north, south] = [contours('north'), contours('south')];
      tab.shapes.mockResolvedValue(north);
      tab.show(map(2024, { entity: NORTH }));
      await tab.expectShown({ status: 'ready', loaded: { shapes: north } });
      const { promise, resolve } = Promise.withResolvers<ZoneShapes>();
      tab.shapes.mockReturnValue(promise);
      tab.run.mockResolvedValue({ indicator: 'repairs@1', total: 7 } as DataResult);
      tab.show(map(2024, { entity: { ...NORTH, code: '2' } }));
      await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(2));
      await settle();
      expect(tab.last()).toMatchObject({
        ...{ status: 'loading', previous: { result: { total: 240 }, shapes: north } },
      });
      resolve(south);
      await tab.expectShown({ status: 'ready', loaded: { result: { total: 7 }, shapes: south } });
    });
    test('bars that become a map wait for them: nothing is said to be missing meanwhile', async () => {
      tab.show(map(2024, {}, 'bar'));
      await tab.expectShown(total(240));
      const { promise, resolve } = Promise.withResolvers<ZoneShapes>();
      tab.shapes.mockReturnValue(promise);
      tab.show(map(2024));
      await vi.waitFor(() => expect(tab.shapes).toHaveBeenCalled());
      await settle();
      expect(tab.last()).toEqual({ status: 'loading' });
      const north = contours('north');
      resolve(north);
      await tab.expectShown({ status: 'ready', loaded: { result: { total: 240 }, shapes: north } });
    });
    test('a map that becomes bars waits too: its figures are not those of the bars', async () => {
      tab.shapes.mockResolvedValue(contours('north'));
      tab.show(map(2024));
      await tab.expectShown({ status: 'ready' });
      tab.run.mockImplementation(never);
      tab.show(map(2024, {}, 'grouped-bar'));
      await vi.waitFor(() => expect(tab.last()).toEqual({ status: 'loading' }));
    });
    describe('one small map for each series', () => {
      const many = (count: number): ZoneShapes => ({
        zoning: 'zone',
        zones: Array.from({ length: count }, (_, i) => ({ code: `${i}`, name: '', rings: [[]] })),
      });
      const small = (splitBy: object = { kind: 'dimension', dimension: 'outcome', limit: 5 }) => {
        const definition = map(2024, { splitBy });
        const [block] = pageOf(definition).blocks;
        if (block?.type === 'chart') block.options.multiples = true;
        return definition;
      };
      const refused = { status: 'error', message: texts.data.tooManyMaps, isLasting: true };
      const groupings = () =>
        tab.run.mock.calls.map(([, request]) => (request as { groupBy: object }).groupBy);
      test('too many zones for two of them: refused before any figure is read', async () => {
        tab.shapes.mockResolvedValue(many(1501));
        tab.show(small());
        await tab.expectShown(refused);
        expect(tab.run).not.toHaveBeenCalled();
      });
      test('too many series: they are counted alone first, and nothing else is read', async () => {
        tab.shapes.mockResolvedValue(many(1001));
        tab.run.mockResolvedValue({ points: [{}, {}, {}] } as DataResult);
        tab.show(small({ kind: 'time', unit: 'month' }));
        await tab.expectShown(refused);
        expect(groupings()).toEqual([{ kind: 'time', unit: 'month' }]);
      });
      test('few enough: the figures follow, and a few zones need no count', async () => {
        tab.shapes.mockResolvedValue(many(1500));
        tab.show(small());
        await tab.expectShown(total(240));
        expect(groupings()).toMatchObject([{ dimension: 'outcome' }, { dimension: 'zone' }]);
        tab.close();
        tab = open();
        tab.shapes.mockResolvedValue(many(250));
        tab.show(small());
        await tab.expectShown(total(240));
        expect(groupings()).toMatchObject([{ dimension: 'zone' }]);
      });
      test('contours or a count that failed do not hold the figures', async () => {
        tab.shapes.mockRejectedValue(new DataError('denied'));
        tab.show(small());
        await tab.expectShown({ ...total(240), failed: [texts.data.noShapes(texts.data.errors.denied)] });
        tab.close();
        tab = open();
        tab.shapes.mockResolvedValue(many(1000));
        tab.run.mockRejectedValueOnce(new DataError('refused'));
        tab.show(small());
        await tab.expectShown(total(240));
      });
    });
    test('that failed are said beside the figures, and are the only ones asked again', async () => {
      const { noShapes, errors } = texts.data;
      tab.shapes.mockRejectedValue(new DataError('denied'));
      tab.show(map(2024));
      await tab.expectShown({ ...total(240), failed: [noShapes(errors.denied)] });
      expect(tab.last()).not.toHaveProperty('isLasting');
      const north = contours('north');
      tab.shapes.mockResolvedValue(north);
      await tab.retry();
      await tab.expectShown({ loaded: { shapes: north } });
      expect(tab.last()).not.toHaveProperty('failed');
      expect([tab.run.mock.calls.length, tab.shapes.mock.calls.length]).toEqual([1, 2]);
    });
    test('a layer of zones that does not answer is a failure of the contours, not of the figures', async () => {
      tab.fingerprint.mockImplementation(async ({ source }) => {
        if (source === ZONES.source) throw new DataError('denied');
        return 'f1';
      });
      tab.show(map(2024));
      await tab.expectShown({ ...total(240), failed: [texts.data.noShapes(texts.data.errors.denied)] });
    });
    test('too detailed: another try would change nothing', async () => {
      tab.shapes.mockRejectedValue(new DataError('refused', 'too-detailed'));
      tab.show(map(2024));
      const message =
        'Ce découpage est trop détaillé pour une carte schématique. Choisissez un regroupement en zones moins nombreuses.';
      await tab.expectShown({ failed: [texts.data.noShapes(message)], isLasting: true });
    });
    test.each([
      ['a zoning without contours', byZone, false, 'askContours'],
      [
        'groups that are not zones',
        { groupBy: { kind: 'dimension', dimension: 'outcome', limit: 5 } },
        true,
        'notZones',
      ],
      ['a series', { groupBy: { kind: 'time', unit: 'month' } }, true, 'notZones'],
    ] as const)('%s: nothing is asked, and the block says why', async (_, own, hasShapes, why) => {
      Object.assign(tab.settings.zonings[0] ?? {}, { hasShapes });
      tab.show(map(2024, own));
      await tab.expectShown({ ...total(240), failed: [texts.data[why]], isLasting: true });
      expect(tab.shapes).not.toHaveBeenCalled();
    });
  });
  test('a table typed on the page is shown, and nothing is asked to the service', async () => {
    const definition = page(REPAIRS, 2024);
    definition.tables.push({
      ...{ id: 't', name: 'Visites', source: 'Comptage', date: '2026-01-10' },
      columns: [
        { name: 'Atelier', kind: 'text' },
        { name: 'Visites', kind: 'number' },
      ],
      rows: [['Nord', 1234.5]],
    });
    Object.assign(pageOf(definition).blocks[0] ?? {}, {
      data: { from: 'table', table: 't', label: 0, value: 1, previous: null, with: [] },
    });
    tab.show(definition);
    await tab.expectShown(total(1234.5));
    expect([tab.fingerprint.mock.calls, tab.run.mock.calls]).toEqual([[], []]);
  });
  test('the day is that of the configured time zone, and follows midnight on return to the tab', async () => {
    tab.show(page(REPAIRS, 2024));
    await tab.expectShown(total(240));
    vi.setSystemTime(Date.parse('2026-01-15T23:01:00Z'));
    see('hidden');
    see('visible');
    await vi.waitFor(() => expect(tab.run).toHaveBeenCalledTimes(2));
    expect(tab.run.mock.calls.map(([, , { today }]) => today)).toEqual(['2026-01-15', '2026-01-16']);
  });
});
