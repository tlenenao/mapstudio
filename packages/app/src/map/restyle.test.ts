import {
  DEFAULT_THEME,
  type LayerFacts,
  neutralSpec,
  type PageTheme,
  SKINS,
  type Statistics,
  type StyleSpec,
  themeOf,
} from '@mapstudio/core';
import type { OpenMap } from '@mapstudio/map';
import { expect, test, vi } from 'vitest';
import { mapStyleTexts, whyNotStyled } from '../texts/map-style.ts';
import type { Shown } from './live.ts';
import { createRestyle, type LayerStyle } from './restyle.ts';

const FACTS: LayerFacts = {
  ...{ key: 'zones', url: 'https://portal.example/s/FeatureServer/0', title: 'Zones', geometry: 'polygon' },
  fields: ['repairs', 'parts'].map((name) => ({ name, alias: name, kind: 'number' })),
  ...{ nameField: null, sublayers: [], problem: null },
};
const NEVER = new AbortController().signal;
const CLASSES: Statistics = { kind: 'classes', limits: [11.23, 27.91, 60.4], min: 1, max: 99 };
const classes =
  (changes: Partial<StyleSpec> = {}) =>
  (spec: StyleSpec) =>
    void Object.assign(spec, { ...neutralSpec('classes'), field: 'repairs', ...changes });
const reversed = (spec: StyleSpec): void => {
  spec.palette = { kind: 'sequential', reversed: true };
};
const quantiles = (spec: StyleSpec) => {
  spec.method = 'quantile';
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const limitsOf = (style: LayerStyle | null) =>
  style?.renderer.type === 'classBreaks' && style.renderer.classBreakInfos.map((info) => info.classMaxValue);

/** One layer of one map, whose server answers when the test says so. */
function world(first: LayerStyle | null = null) {
  const past: (LayerStyle | null)[] = [];
  const undone = new Set<() => void>();
  const asked: { method: string; signal: AbortSignal; answer: (found: Statistics | Error) => void }[] = [];
  const set = vi.fn((_block: string, _key: string, style: LayerStyle, _why: 'choice' | 'refresh') => {
    past.push(it.style);
    it.style = style;
  });
  let quiet: Promise<void> = Promise.resolve();
  const hold = vi.fn();
  // How many questions had been asked by then.
  const forget = vi.fn(() => asked.length);
  const it = {
    ...{
      style: first,
      isRead: true,
      isLive: true,
      data: { webmap: 'first', version: 1 } as { webmap: string | null; version: number } | undefined,
      theme: DEFAULT_THEME as PageTheme,
      set,
      asked,
      hold,
      forget,
    },
    undo() {
      if (past.length > 0) it.style = past.pop() ?? null;
      for (const listener of undone) listener();
    },
    gesture() {
      const { promise, resolve } = Promise.withResolvers<void>();
      quiet = promise;
      return resolve;
    },
  };
  const restyle = createRestyle({
    live: {
      activate: async () => {},
      shownOf: () => ({ isLive: it.isLive, problem: it.isLive ? null : 'too-heavy' }) as Shown,
      dataOf: () => it.data && { ...it.data, widthMm: 100, heightMm: 100, isStale: false },
      withMap: async (_, use) => {
        await quiet;
        return use({} as OpenMap, it.data?.version ?? 0);
      },
    },
    calm: { whenCalm: () => quiet, hold },
    statisticsOf: (_, __, { method }, signal) =>
      new Promise((resolve, reject) => {
        const answer = (found: Statistics | Error) =>
          found instanceof Error ? reject(found) : resolve(found);
        asked.push({ method, signal, answer });
      }),
    forgetStatistics: forget,
    mayRead: () => it.isRead,
    theme: () => it.theme,
    styles: {
      ...{ facts: () => FACTS, get: () => it.style, set },
      onUndo: (listener) => {
        undone.add(listener);
        return () => undone.delete(listener);
      },
    },
  });
  const apply = (change: (spec: StyleSpec) => void, signal = NEVER) =>
    restyle.restyle('map', 'zones', change, signal);
  return Object.assign(it, { ...restyle, apply, listeners: undone });
}
type World = ReturnType<typeof world>;
async function drawnWith(
  it: World,
  change: (spec: StyleSpec) => void = classes(),
  found: Statistics = CLASSES,
) {
  const done = it.apply(change);
  await settled();
  it.asked.at(-1)?.answer(found);
  expect(await done).toBe(true);
  it.set.mockClear();
  it.asked.length = 0;
}

test('a palette is one step at once, with the drawing of its own choice, and asks for nothing', async () => {
  const it = world();
  await drawnWith(it);
  const before = it.style;
  const release = it.gesture();
  const done = it.apply(reversed);
  // Before anything is waited for.
  expect(it.set).toHaveBeenCalledOnce();
  // Another one may follow.
  expect(it.hold).toHaveBeenCalledOnce();
  release();
  expect(await done).toBe(true);
  expect(it.style?.spec?.palette).toEqual({ kind: 'sequential', reversed: true });
  expect(limitsOf(it.style)).toEqual(limitsOf(before));
  expect(it.style?.renderer).not.toEqual(before?.renderer);
  expect(it.asked).toEqual([]);
  // The same choice again is no step.
  expect(await it.apply(reversed)).toBe(true);
  expect(it.set).toHaveBeenCalledOnce();
});
test('the same palette again takes the colours of the new skin, with the same limits', async () => {
  const it = world();
  it.theme = themeOf('editorial@1', SKINS) as PageTheme;
  await drawnWith(it);
  const before = it.style;
  it.theme = themeOf('institutional@1', SKINS) as PageTheme;
  expect(await it.apply(classes())).toBe(true);
  expect(it.set).toHaveBeenCalledOnce();
  expect(it.style?.spec).toEqual(before?.spec);
  expect(it.style?.renderer).not.toEqual(before?.renderer);
  expect(limitsOf(it.style)).toEqual(limitsOf(before));
  expect(await it.apply(classes())).toBe(true);
  expect(it.set).toHaveBeenCalledOnce();
  expect(it.asked).toEqual([]);
});
test('a method waits for its statistics, then is one step; the choice is known meanwhile', async () => {
  const it = world();
  const told = vi.fn();
  it.subscribe(told);
  vi.useFakeTimers();
  try {
    const release = it.gesture();
    const done = it.apply(classes({ method: 'quantile' }));
    expect(it.waitingOf('map', 'zones')).toMatchObject({ spec: { method: 'quantile' }, isLong: false });
    await vi.advanceTimersByTimeAsync(200);
    expect(it.waitingOf('map', 'zones')).toMatchObject({ isLong: true });
    // Nothing is asked during a gesture.
    expect(it.asked).toEqual([]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    const letGo = it.gesture();
    it.asked[0]?.answer(CLASSES);
    await vi.advanceTimersByTimeAsync(1000);
    // Nor is the page changed.
    expect(it.set).not.toHaveBeenCalled();
    letGo();
    expect(await done).toBe(true);
  } finally {
    vi.useRealTimers();
  }
  expect(it.set).toHaveBeenCalledExactlyOnceWith('map', 'zones', it.style, 'choice');
  expect(it.waitingOf('map', 'zones')).toBeNull();
  expect(told).toHaveBeenCalledTimes(3);
  expect(it.listeners.size).toBe(0);
});
test('a second choice ends the question of the first, keeps what it chose, and is the only step', async () => {
  const it = world();
  await drawnWith(it);
  const first = it.apply(quantiles);
  await settled();
  const second = it.apply(reversed);
  expect(it.asked[0]?.signal.aborted).toBe(true);
  await settled();
  // Late, and of another choice.
  it.asked[0]?.answer({ ...CLASSES, limits: [50] });
  expect(await first).toBe(false);
  expect(it.set).not.toHaveBeenCalled();
  it.asked[1]?.answer(CLASSES);
  expect(await second).toBe(true);
  expect(it.set).toHaveBeenCalledOnce();
  expect(it.style?.spec).toMatchObject({ method: 'quantile', palette: { reversed: true } });
  expect(limitsOf(it.style)).toHaveLength(4);
});
test.each<[string, (it: World, stop: AbortController) => unknown]>([
  ['an undo', (it) => it.undo()],
  ['a closed panel', (_, stop) => stop.abort()],
  [
    'another style of this layer',
    (it) => {
      it.style = null;
    },
  ],
])('%s during the question: its answer changes nothing', async (_, act) => {
  const it = world();
  await drawnWith(it);
  const stop = new AbortController();
  const done = it.apply(quantiles, stop.signal);
  await settled();
  act(it, stop);
  const { style } = it;
  it.asked[0]?.answer(CLASSES);
  expect(await done).toBe(false);
  expect(it.set).not.toHaveBeenCalled();
  expect(it.style).toBe(style);
  expect(it.waitingOf('map', 'zones')).toBeNull();
});
test.each<[string, (it: World) => Promise<boolean>]>([
  ['a choice', (it) => it.apply(quantiles)],
  ['a refresh', (it) => it.refresh('map', 'zones', NEVER)],
])('%s whose answer waits for a calm person is for what the page then shows', async (_, start) => {
  const it = world();
  await drawnWith(it);
  const { style } = it;
  const change = async (data: World['data']) => {
    it.data = { webmap: 'first', version: 1 };
    it.asked.length = 0;
    const done = start(it);
    await settled();
    const release = it.gesture();
    it.asked[0]?.answer({ ...CLASSES, limits: [50] });
    await settled();
    it.data = data;
    release();
    await settled();
    return done;
  };
  expect(await change(undefined)).toBe(false);
  expect(await change({ webmap: 'second', version: 2 })).toBe(false);
  expect(it.set).not.toHaveBeenCalled();
  expect(it.style).toBe(style);
  // Another entity, or the same one again: the choice is kept, with its own values.
  const done = change({ webmap: 'first', version: 3 });
  await vi.waitFor(() => expect(it.asked).toHaveLength(2));
  expect(it.set).not.toHaveBeenCalled();
  it.asked[1]?.answer({ ...CLASSES, limits: [30, 70] });
  expect(await done).toBe(true);
  expect(it.set).toHaveBeenCalledOnce();
  expect(limitsOf(it.style)).toHaveLength(3);
});
test('an undo takes back the statistics of the drawing too', async () => {
  const it = world();
  await drawnWith(it);
  const first = limitsOf(it.style);
  await drawnWith(it, quantiles, { ...CLASSES, limits: [5, 10, 80] });
  it.undo();
  await it.apply(reversed);
  expect(limitsOf(it.style)).toEqual(first);
  expect(it.asked).toEqual([]);
});
test('without an answer the style stays, and the reason can be said', async () => {
  const it = world();
  await drawnWith(it);
  const { style } = it;
  const done = it.apply(quantiles).catch(whyNotStyled);
  await settled();
  it.asked[0]?.answer(Object.assign(new Error('x'), { code: 'unreachable' }));
  expect(await done).toBe(mapStyleTexts.problems.unreachable);
  it.isLive = false;
  await expect(it.apply(quantiles)).rejects.toMatchObject({ code: 'too-heavy' });
  // A drawing that the values refuse.
  it.isLive = true;
  const sizes = it.apply(classes({ type: 'size' }));
  const why = sizes.catch(whyNotStyled);
  await settled();
  it.asked[1]?.answer({ kind: 'range', min: -4, max: 9 });
  expect(await why).toBe(mapStyleTexts.refusals.negative);
  expect(it.style).toBe(style);
  expect(it.waitingOf('map', 'zones')).toBeNull();
});
test('a map that closed during the question is not a fault of the field', async () => {
  const it = world();
  await drawnWith(it);
  const why = it.apply(quantiles).catch(whyNotStyled);
  await settled();
  it.isLive = false;
  it.asked[0]?.answer(Object.assign(new Error('x'), { code: 'unsupported' }));
  expect(await why).toBe(mapStyleTexts.problems['too-heavy']);
});
test.each([
  ['unreachable', /serveur .* n’a pas répondu/],
  ['too-heavy', /trop de temps/],
  ['unsupported', /ce champ ou cette couche/],
  ['not-found', /Cette couche/],
  ['sdk-missing', /Rechargez la page/],
  ['of a later version', /n’a pas répondu/],
])('%s is said as it is', (code, text) => {
  expect(whyNotStyled({ code })).toMatch(text);
});
test('a layer that the policies refuse is neither read nor drawn', async () => {
  const it = world();
  it.isRead = false;
  await expect(it.apply(classes())).rejects.toMatchObject({ code: 'forbidden' });
  await expect(it.apply((spec) => void Object.assign(spec, { opacity: 0.5 }))).rejects.toThrow();
  expect(() => it.preview('map', 'zones', classes())).toThrow();
  expect([it.asked, it.set.mock.calls]).toEqual([[], []]);
});
test('a limit that is held is shown without a step, even the first one moved by hand', async () => {
  const it = world();
  await drawnWith(it);
  const byHand = (spec: StyleSpec) =>
    void Object.assign(spec, { method: 'manual', classes: 3, limits: [20, 40] });
  const shown = it.preview('map', 'zones', byHand);
  expect(it.set).not.toHaveBeenCalled();
  await it.apply(byHand);
  expect(it.style?.renderer).toEqual(shown);
  expect(limitsOf(it.style)).toEqual([20, 40, Number.MAX_SAFE_INTEGER]);
  expect(it.preview('map', 'zones', quantiles)).toBeNull();
  expect(it.asked).toEqual([]);
});

const styled = async (spec: Partial<StyleSpec>, found: Statistics) => {
  const it = world();
  await drawnWith(it, classes({ breaks: 'fixed', ...spec }), found);
  return it.style as LayerStyle;
};
test.each<[string, Partial<StyleSpec>, Statistics]>([
  ['classes', {}, CLASSES],
  ['classes by hand', { method: 'manual', classes: 3, limits: [20, 40] }, CLASSES],
  ['gradient', { type: 'gradient' }, { kind: 'range', min: -3, max: 12 }],
  [
    'color-size',
    { type: 'color-size', second: 'parts' },
    { kind: 'two-ranges', size: { min: 2, max: 40 }, color: { min: 1, max: 7 } },
  ],
  ['dot-density', { type: 'dot-density' }, { kind: 'dots', perDot: 25 }],
])('opened again, %s keep their limits under another palette', async (_, spec, found) => {
  const style = await styled(spec, found);
  // Nothing is known of it but what the definition holds.
  const it = world(style);
  expect(await it.apply(reversed)).toBe(true);
  expect(it.asked).toEqual([]);
  // As if the statistics were still known.
  expect(it.style).toEqual(await styled({ ...spec, palette: { kind: 'sequential', reversed: true } }, found));
});

test('a refresh asks again for what follows the data, and for nothing else', async () => {
  const fixed = world(await styled({}, CLASSES));
  expect(await fixed.refresh('map', 'zones', NEVER)).toBe(false);
  expect(fixed.asked).toEqual([]);
  expect(fixed.forget).not.toHaveBeenCalled();

  const it = world();
  await drawnWith(it);
  const refresh = () => it.refresh('map', 'zones', NEVER);
  const later = refresh();
  await settled();
  // Before it asks: the answers that are kept are those of the data before.
  expect(it.forget).toHaveReturnedWith(0);
  expect(it.asked).toHaveLength(1);
  // The person does not wait for it, and keeps what they chose meanwhile.
  await it.apply(reversed);
  expect(it.set).toHaveBeenCalledOnce();
  it.asked[0]?.answer({ ...CLASSES, limits: [30, 70] });
  expect(await later).toBe(true);
  expect(it.set).toHaveBeenLastCalledWith('map', 'zones', it.style, 'refresh');
  expect(it.style?.spec?.palette).toMatchObject({ reversed: true });
  expect(limitsOf(it.style)).toHaveLength(3);
  // The same values: no step.
  const same = refresh();
  await settled();
  it.asked[1]?.answer({ ...CLASSES, limits: [30, 70] });
  expect(await same).toBe(false);
  expect(it.set).toHaveBeenCalledTimes(2);
  // Another method came meanwhile: this answer is not for it.
  const late = refresh();
  await settled();
  const chosen = it.apply(quantiles);
  await settled();
  it.asked[2]?.answer(CLASSES);
  expect(await late).toBe(false);
  it.asked[3]?.answer(CLASSES);
  expect(await chosen).toBe(true);
  expect(it.set).toHaveBeenCalledTimes(3);
});
test('a refresh never erases what was changed by hand without having said it', async () => {
  const it = world();
  await drawnWith(it);
  const edited = { ...(it.style as LayerStyle), edited: true };
  it.style = edited;
  it.asked.length = 0;
  expect(await it.refresh('map', 'zones', NEVER)).toBe(false);
  expect(it.asked).toEqual([]);
  expect(it.style).toBe(edited);

  const told = it.refresh('map', 'zones', NEVER, true);
  await settled();
  it.asked[0]?.answer({ ...CLASSES, limits: [30, 70] });
  expect(await told).toBe(true);
  expect(it.style).toMatchObject({ edited: false });

  // Changed by hand while the server answers.
  const late = it.refresh('map', 'zones', NEVER);
  await settled();
  const now = { ...(it.style as LayerStyle), edited: true };
  it.style = now;
  it.asked[1]?.answer(CLASSES);
  expect(await late).toBe(false);
  expect(it.style).toBe(now);
});
