import type { Auth } from '@mapstudio/auth';
import {
  type DataResult,
  type Definition,
  type Indicator,
  neutralRequest,
  newDefinition,
  pageOf,
} from '@mapstudio/core';
import { type DataClient, DataError, type DataScope } from '@mapstudio/data';
import { REPAIRS, SETTINGS, WAIT_TIME } from '@mapstudio/data/testing';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiFailure } from '../persistence/api.ts';
import { texts } from '../texts.ts';
import { openData } from './open.ts';
import {
  type BlockData,
  follow,
  messageOf,
  retryFailed,
  useBlockData,
  useVersions,
  type VersionState,
} from './useBlockData.ts';

const result = (total: number) => ({ indicator: 'x@1', total, period: null }) as DataResult;
const ready = (value: DataResult): BlockData => ({ status: 'ready', result: value });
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
  expect(second.get('a')).toEqual({ status: 'loading', previous: value });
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
  function open() {
    const settings = { ...SETTINGS, indicators: [REPAIRS, WAIT_TIME] };
    const fingerprint = vi.fn<DataClient['fingerprint']>(async () => 'f1');
    const run = vi.fn(
      async (indicator: Indicator, _request: unknown, _scope: DataScope) =>
        ({ indicator: `${indicator.id}@${indicator.version}`, total: 240 }) as DataResult,
    );
    const service = vi.fn(async (_path: string, _init?: RequestInit) => unknown());
    vi.stubGlobal('fetch', service);
    const session = {
      ...openData(auth, { portalUrl: 'https://portal.example/portal', clientId: 'x' }, settings),
      data: { fingerprint, run } as unknown as DataClient,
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
  const total = (value: number) => ({ status: 'ready', result: { total: value } });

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
    await tab.expectShown({ status: 'loading', previous: { total: 240 } });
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
      expect(tab.version('repairs@7')).toEqual({ status: 'ready', indicator: OLD, retired: true });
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
          ['a', { status: 'ready', result: { indicator: 'repairs@7' } }],
          ['b', { status: 'ready', result: { indicator: 'repairs@6' } }],
        ]),
      );
      expect(tab.run.mock.calls.map(([indicator]) => indicator)).toEqual([OLD, older]);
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
      expect(tab.version('repairs@1')).toEqual({ status: 'ready', indicator: REPAIRS, retired: false });
      expect(tab.service).not.toHaveBeenCalled();
    });
    test('unknown to the service, says so and is never asked again', async () => {
      tab.show(page(OLD, 2024));
      await tab.expectShown({ status: 'error', message: texts.data.unknownIndicator });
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
  test('a typed table is not asked to the service: the block says that it cannot be shown yet', async () => {
    const definition = page(REPAIRS, 2024);
    Object.assign(pageOf(definition).blocks[0] ?? {}, {
      data: { from: 'table', table: 't', label: 0, value: 1, previous: null, with: [] },
    });
    tab.show(definition);
    await tab.expectShown({ status: 'error', message: 'Ce tableau ne peut pas encore être affiché.' });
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
