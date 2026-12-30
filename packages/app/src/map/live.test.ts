import type { LayerFacts, MapExtent } from '@mapstudio/core';
import { neutralLayer } from '@mapstudio/core';
import type { MapState, OpenMap } from '@mapstudio/map';
import { expect, test, vi } from 'vitest';
import type { Calm } from './calm.ts';
import { createLive, type Place, type Places } from './live.ts';

const place = (webmap = 'a'.repeat(32), changes: Partial<Place> = {}): Place => ({
  ...{ webmap, rotation: 0, extent: null, wkid: null, widthMm: 100, heightMm: 60, where: {}, layers: [] },
  basemap: { source: { from: 'web-map' }, opacity: 1, grey: false },
  ...changes,
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const EXTENT: MapExtent = { x: 1, y: 2, wkid: 3857, scale: 1000 };

/** Maps that are opened by nobody. Each block has its own web map, called by its name. */
function liveWith(count: number) {
  const calls: string[] = [];
  const open = new Map<object, string>();
  let most = 0;
  let quiet: Promise<void> = Promise.resolve();
  const world = {
    calls,
    fails: new Map<string, unknown>(),
    lacking: new Map<string, LayerFacts['problem']>(),
    /** By name, the opening that waits for it. */
    gates: new Map<string, Promise<void>>(),
    moved: new Map<string, (extent: MapExtent) => void>(),
    /** By name: their browser has stopped drawing them. */
    lost: new Set<string>(),
    /** By name, the pictures of its legend that come after it. */
    symbols: new Map<string, Promise<void>>(),
    /** By name, what it credits where it is. */
    credits: new Map<string, (state: MapState) => string[]>(),
    homes: new Map<string, NonNullable<ReturnType<OpenMap['home']>>>(),
    opened: () => [...open.values()],
    most: () => most,
    /** The person starts something, until what it returns is called. */
    gesture() {
      const { promise, resolve } = Promise.withResolvers<void>();
      quiet = promise;
      return resolve;
    },
  };
  const calm: Calm = {
    whenCalm: async (signal) => {
      await quiet;
      signal.throwIfAborted();
    },
    close() {},
  };
  const openMap = async (_: unknown, state: MapState, signal: AbortSignal): Promise<OpenMap> => {
    const name = String(state.webmap)[0] as string;
    calls.push(`open ${name}`);
    const key = {};
    open.set(key, name);
    most = Math.max(most, open.size);
    try {
      const { promise: stopped, reject } = Promise.withResolvers<never>();
      signal.addEventListener('abort', () => reject(signal.reason));
      await Promise.race([world.gates.get(name), stopped]);
      signal.throwIfAborted();
      if (world.fails.has(name)) throw world.fails.get(name);
    } catch (error) {
      open.delete(key);
      throw error;
    }
    return {
      update: async (next) => {
        calls.push(`update ${name}`);
        if (world.fails.has(name)) throw world.fails.get(name);
        state = next;
      },
      extent: () => EXTENT,
      movable: (listener) => {
        if (listener) world.moved.set(name, listener);
        else world.moved.delete(name);
      },
      backdrop: () => ({ urls: [], isRaster: false, hasReference: false, tiled: [] }),
      layers: () => [{ title: 'Zones', problem: world.lacking.get(name) ?? null }] as unknown as LayerFacts[],
      background: () => [],
      hasBackground: () => true,
      isLost: () => world.lost.has(name),
      settle: () => void calls.push(`settle ${name}`),
      ...{ original: () => null, printFacts: () => ({}) as never },
      attributions: () => world.credits.get(name)?.(state) ?? [],
      home: () => world.homes.get(name) ?? null,
      written: () => '',
      symbols: async () => world.symbols.get(name),
      picture: async () => {
        calls.push(`picture ${name}`);
        return new Blob([name]);
      },
      close: () => {
        calls.push(`close ${name}`);
        open.delete(key);
      },
    };
  };
  const live = createLive({ maps: { openMap }, calm, composed: async () => {} });
  const names = ['a', 'b', 'c', 'd'].slice(0, count);
  const places = { live: { style: {} }, picture: { style: {} } } as Places;
  const show = (name: string, changes: Partial<Place> = {}, zoom = 1) =>
    live.show(name, places, place(name.repeat(32), changes), zoom);
  for (const name of names) show(name);
  return { live, places, show, ...world };
}

test('the maps of a page become pictures, one after the other, and none stays open', async () => {
  const { live, opened, most, calls } = liveWith(4);
  await settled();
  expect(calls.filter((call) => call.startsWith('open'))).toEqual(['open a', 'open b', 'open c', 'open d']);
  for (const id of ['a', 'b', 'c', 'd']) expect(live.pictureOf(id)).toMatch(/^blob:/);
  expect([most(), opened()]).toEqual([1, []]);
});
test('a map says where it is by itself, unless its page says where', async () => {
  const { live, show, homes } = liveWith(1);
  await settled();
  expect(live.homeOf('a')).toBeNull();
  homes.set('a', { x: 10, y: 20, wkid: 3857, width: 5000, height: 100, scale: null });
  show('a', { extent: null, widthMm: 100, heightMm: 50 });
  await settled();
  expect(live.homeOf('a')).toEqual({ x: 10, y: 20, wkid: 3857, scale: 50_000 });
  // Turned, it is as wide as the frame is high.
  show('a', { extent: null, widthMm: 100, heightMm: 50, rotation: 90 });
  await settled();
  expect(live.homeOf('a')?.scale).toBeCloseTo(100_000);
  show('a', { extent: EXTENT, widthMm: 100, heightMm: 50 });
  await settled();
  expect(live.homeOf('a')).toBeNull();
});
test('never more than two live maps, the oldest one becomes a picture', async () => {
  const { live, opened, most } = liveWith(4);
  for (const id of ['a', 'b', 'c']) await live.activate(id);
  expect(opened()).toEqual(['b', 'c']);
  expect(live.pictureOf('a')).not.toBeNull();
  // One that is opened for its picture counts too.
  await settled();
  expect(most()).toBe(2);
  expect(live.pictureOf('d')).not.toBeNull();
});
test('the pictures of a legend that come late change what a live map says, and are waited for', async () => {
  const { live, credits, symbols } = liveWith(1);
  const gate = Promise.withResolvers<void>();
  symbols.set('a', gate.promise);
  await live.activate('a');
  expect([live.shownOf('a').isLive, live.dataOf('a')?.isStale]).toEqual([true, true]);
  credits.set('a', () => ['whole']);
  const told = vi.fn();
  live.subscribe(told);
  gate.resolve();
  await settled();
  expect(live.seen().get('a')?.attributions).toEqual(['whole']);
  expect([told.mock.calls.length, live.dataOf('a')?.isStale]).toEqual([1, false]);
});
test('a gesture stops what is next, not what has begun', async () => {
  const { live, show, calls, gesture, gates } = liveWith(2);
  const gate = Promise.withResolvers<void>();
  gates.set('a', gate.promise);
  await settled();
  const release = gesture();
  gate.resolve();
  await settled();
  expect(live.pictureOf('a')).not.toBeNull();
  expect(calls).toEqual(['open a', 'picture a', 'close a']);
  show('a', { widthMm: 120 });
  await settled();
  expect(calls).toHaveLength(3);
  release();
  await settled();
  expect(live.pictureOf('b')).not.toBeNull();
});
test('a live map takes its new place in one update, and the same place asks for nothing', async () => {
  const { live, show, calls, gesture } = liveWith(1);
  await live.activate('a');
  calls.length = 0;
  const release = gesture();
  show('a', { widthMm: 110 });
  show('a', { widthMm: 120 });
  await settled();
  expect(calls).toEqual([]);
  release();
  await settled();
  show('a', { widthMm: 120 });
  await settled();
  expect(calls).toEqual(['update a']);
});
test('another zoom of the page is drawn again when live, and not for a picture', async () => {
  const { live, show, places, calls } = liveWith(2);
  await live.activate('a');
  await settled();
  calls.length = 0;
  const { width } = places.live.style;
  show('a', {}, 2);
  show('b', {}, 2);
  // Not during a gesture, which would make the map draw at each step.
  expect(places.live.style.width).toBe(width);
  await settled();
  expect(calls).toEqual(['update a']);
  expect(places.live.style).toMatchObject({
    width: `${2 * Number.parseFloat(width)}px`,
    transform: 'scale(0.5)',
  });
});
test('the map that is chosen does not wait for the pictures', async () => {
  const { live, calls, gates, opened } = liveWith(3);
  gates.set('a', new Promise((resolve) => setTimeout(resolve, 30)));
  await settled();
  await live.activate('b');
  expect(opened()).toEqual(['b']);
  expect(calls.filter((call) => call.startsWith('open'))[1]).toBe('open b');
  // Stopped, then drawn: that is no failure.
  await vi.waitFor(() => expect(live.pictureOf('a')).not.toBeNull());
  expect(live.shownOf('a')).toMatchObject({ problem: null });
  expect(live.pictureOf('a')).not.toBeNull();
});
test('a failure is told once, keeps the picture of the same place, and is tried again only when asked', async () => {
  const { live, show, fails, calls } = liveWith(1);
  await settled();
  const before = live.pictureOf('a');
  fails.set('a', { code: 'not-found' });
  await live.reopen('a');
  show('a');
  await settled();
  expect(live.shownOf('a')).toMatchObject({ problem: 'not-found', picture: before });
  expect(calls.filter((call) => call === 'open a')).toHaveLength(2);
  fails.clear();
  await live.reopen('a');
  expect(live.shownOf('a')).toMatchObject({ problem: null });
  expect(live.pictureOf('a')).not.toBe(before);
});
test('an error that nobody knows is a map that does not answer', async () => {
  const { live, fails } = liveWith(1);
  fails.set('a', new Error('https://portal.example/?token=secret'));
  await settled();
  expect(live.shownOf('a').problem).toBe('unreachable');
});
test('what a map lacks is known, even once it is a picture, and opening it again clears it', async () => {
  const { live, lacking } = liveWith(1);
  lacking.set('a', 'unreachable');
  await settled();
  expect(live.shownOf('a').lacks).toEqual([{ title: 'Zones', problem: 'unreachable' }]);
  await live.activate('a');
  lacking.clear();
  await live.reopen('a');
  expect(live.shownOf('a')).toMatchObject({ lacks: [], isLive: true });
});
test('a map moves until another one is chosen, and says where it is', async () => {
  const { live, moved, show, calls } = liveWith(2);
  const told = vi.fn(() => true);
  await live.move('a', told);
  await settled();
  expect(live.moving()).toBe('a');
  calls.length = 0;
  moved.get('a')?.(EXTENT);
  expect(told).toHaveBeenCalledExactlyOnceWith(EXTENT);
  // It is there already: another drawing would fight with the next move.
  show('a', { extent: EXTENT });
  await settled();
  expect(calls).toEqual([]);
  await live.activate('b');
  expect([live.moving(), moved.size]).toEqual([null, 0]);
});
test('a move that is refused is taken back', async () => {
  const { live, moved, calls } = liveWith(1);
  await live.move('a', () => false);
  calls.length = 0;
  moved.get('a')?.(EXTENT);
  await settled();
  expect(calls).toEqual(['update a']);
});
test('a map that could not be opened does not move', async () => {
  const { live, fails } = liveWith(1);
  fails.set('a', { code: 'forbidden' });
  expect(await live.move('a', () => true)).toBe(false);
  expect(live.moving()).toBeNull();
});
test('another part of the application borrows a map: the live one, or one for it alone', async () => {
  const { live, opened } = liveWith(2);
  await live.activate('a');
  const use = async (map: OpenMap) => [map.extent(), opened().length];
  expect(await live.withMap('a', use)).toEqual([EXTENT, 1]);
  expect(await live.withMap('b', use)).toEqual([EXTENT, 2]);
  expect(opened()).toEqual(['a']);
});
test('a filter put back has another version, and a work gets that of the map it is given', async () => {
  const { live, show, gates, gesture } = liveWith(1);
  const versionOf = () => live.dataOf('a')?.version;
  const first = versionOf();
  show('a', { widthMm: 120 });
  expect(versionOf()).toBe(first);
  show('a', { where: { zones: 'city = 2' } });
  show('a');
  const back = versionOf();
  expect(back).not.toBe(first);
  // The filter changes while the map opens for the work: it draws the former one.
  const gate = Promise.withResolvers<void>();
  gates.set('a', gate.promise);
  const work = live.withMap('a', async (_, version) => version);
  await settled();
  show('a', { where: { zones: 'city = 2' } });
  gate.resolve();
  expect(await work).toBe(back);
  // A live map follows the page first.
  await live.activate('a');
  const release = gesture();
  show('a');
  show('a', { where: { zones: 'city = 2' } });
  const next = live.withMap('a', async (_, version) => version);
  release();
  expect(await next).toBe(versionOf());
});
test('a map moved before it takes a new filter still takes it', async () => {
  const { live, show, calls, gesture, moved } = liveWith(1);
  const where = { zones: 'city = 2' };
  await live.move('a', (extent) => {
    show('a', { where, extent });
    return true;
  });
  calls.length = 0;
  const release = gesture();
  show('a', { where });
  moved.get('a')?.(EXTENT);
  release();
  await settled();
  expect(calls).toContain('update a');
  expect(await live.withMap('a', async (_, version) => version)).toBe(live.dataOf('a')?.version);
});
test('nothing stays open when the editor closes during an opening', async () => {
  const { live, gates, opened } = liveWith(2);
  const gate = Promise.withResolvers<void>();
  gates.set('a', gate.promise);
  await settled();
  expect(opened()).toEqual(['a']);
  live.close();
  gate.resolve();
  await settled();
  expect(opened()).toEqual([]);
  expect(live.pictureOf('a')).toBeNull();
});
test('a block that goes takes its map and its picture', async () => {
  const { live, opened } = liveWith(2);
  await live.activate('a');
  await settled();
  const revoked = vi.spyOn(URL, 'revokeObjectURL');
  live.show('a', null);
  live.show('b', null);
  await settled();
  expect(opened()).toEqual([]);
  expect(revoked).toHaveBeenCalled();
});
test('a map that never answers does not hold the next one chosen, and is tried again after it', async () => {
  const { live, gates, calls } = liveWith(2);
  gates.set('a', new Promise(() => {}));
  void live.activate('a');
  await settled();
  void live.activate('b');
  await settled();
  expect(live.shownOf('b')).toMatchObject({ isLive: true, problem: null });
  expect(live.shownOf('a').problem).toBeNull();
  expect(calls).toEqual(['open a', 'open b', 'open a']);
});
test('a map that never answers holds nothing once it is gone, or has another web map', async () => {
  const { live, show, gates } = liveWith(2);
  gates.set('a', new Promise(() => {}));
  void live.activate('a');
  await settled();
  show('a', { webmap: 'c'.repeat(32) });
  await settled();
  expect(live.shownOf('a').isLive).toBe(true);
  show('a', { webmap: 'a'.repeat(32) });
  live.show('a', null);
  await settled();
  expect(live.pictureOf('b')).not.toBeNull();
});
test('a map moves at once, whatever the pictures of the others', async () => {
  const { live, gates } = liveWith(3);
  await live.activate('a');
  for (const name of ['b', 'c']) gates.set(name, new Promise(() => {}));
  void live.reopenFailed();
  void live.reopen('b');
  await settled();
  const answer = Promise.race([live.move('a', () => true), settled().then(() => 'late')]);
  expect(await answer).toBe(true);
});
test('a map that the browser no longer draws says so, and opens again when asked', async () => {
  const { live, lost, opened } = liveWith(1);
  await live.move('a', () => true);
  lost.add('a');
  live.refresh();
  expect(live.shownOf('a')).toMatchObject({ isLive: false, problem: 'context-lost' });
  expect([live.moving(), opened()]).toEqual([null, []]);
  lost.clear();
  await live.reopen('a');
  expect(live.shownOf('a')).toMatchObject({ isLive: true, problem: null });
});
test('the picture of a map that was live is taken again at the size of the paper', async () => {
  const { live, show, calls } = liveWith(3);
  await settled();
  show('a', {}, 0.4);
  await live.activate('a');
  show('a', { widthMm: 120 }, 0.4);
  await settled();
  calls.length = 0;
  await live.activate('b');
  await live.activate('c');
  await settled();
  // The one of the screen first, so that the frame is never out of date.
  expect(calls.filter((call) => call.endsWith(' a'))).toEqual([
    'picture a',
    'close a',
    'open a',
    'picture a',
    'close a',
  ]);
});
test('a map that makes the page change is photographed once, at its last size', async () => {
  const { live, show, calls } = liveWith(0);
  // The page makes room for a legend as soon as it knows of it.
  live.subscribe(() => live.seen().has('a') && show('a', { heightMm: 40 }));
  show('a');
  await settled();
  expect(live.pictureOf('a')).not.toBeNull();
  expect(calls).toEqual(['open a', 'update a', 'picture a', 'close a']);
  const seen = live.seen();
  // Nothing new to compose with.
  await live.activate('a');
  expect(live.seen()).toBe(seen);
  // Another web map: what the first one said is forgotten.
  show('a', { webmap: 'z'.repeat(32) });
  expect(live.seen().has('a')).toBe(false);
});
test.each(['picture', 'live'])(
  'a %s never stays at a place that is no longer the one of the page',
  async (kind) => {
    const { live, show, fails, opened } = liveWith(1);
    await settled();
    if (kind === 'live') await live.activate('a');
    fails.set('a', { code: 'unreachable' });
    show('a', { extent: EXTENT });
    expect(live.pictureOf('a')).toBeNull();
    await settled();
    expect(live.shownOf('a')).toMatchObject({ picture: null, isLive: false, problem: 'unreachable' });
    expect(opened()).toEqual([]);
  },
);
test.each(['picture', 'live'])('a %s whose credit changes its own scale comes to rest', async (kind) => {
  const { live, show, credits, calls } = liveWith(0);
  // Shown in a high frame only, where its credit makes the frame lower.
  credits.set('a', (state) => ((state as Place).heightMm > 50 ? ['Base', 'Zones'] : ['Base']));
  let extent: MapExtent | null = null;
  const compose = () => {
    const cited = live.seen().get('a')?.attributions.includes('Zones');
    show('a', { heightMm: cited ? 40 : 60, extent });
  };
  live.subscribe(compose);
  compose();
  if (kind === 'live') await live.activate('a');
  await settled();
  // As an editor does when something was drawn.
  for (let i = 0; i < 3; i++) {
    live.refresh();
    await settled();
  }
  expect(live.seen().get('a')?.attributions).toEqual(['Base', 'Zones']);
  expect(calls.filter((call) => call === 'update a')).toHaveLength(1);
  // Elsewhere, it is another list.
  credits.set('a', () => ['Base']);
  extent = EXTENT;
  compose();
  await settled();
  live.refresh();
  expect(live.seen().get('a')?.attributions).toEqual(['Base']);
});
test('a style changed keeps the picture before until the next one, another place does not', async () => {
  const { live, show, gesture } = liveWith(1);
  await settled();
  const before = live.pictureOf('a');
  const release = gesture();
  const style = { ...neutralLayer('z', null), opacity: 0.5 };
  show('a', { layers: [style] });
  await settled();
  expect(live.pictureOf('a')).toBe(before);
  release();
  await settled();
  expect(live.pictureOf('a')).not.toBe(before);
  gesture();
  // Other data: under the name of another entity, it would lie.
  show('a', { layers: [style], where: { z: '1=1' } });
  expect(live.pictureOf('a')).toBeNull();
});
test('the map of a page that is left keeps what it said, for the page is still composed and exported', async () => {
  const { live, places, show } = liveWith(1);
  await settled();
  const seen = live.seen().get('a');
  expect(seen).toBeDefined();
  live.show('a', null);
  expect(live.seen().get('a')).toBe(seen);
  show('a');
  expect(live.seen().get('a')).toBe(seen);
  await settled();
  expect(live.pictureOf('a')).not.toBeNull();
  // Changed from elsewhere to another web map: what was said would lie.
  live.show('a', null);
  live.show('a', places, place('z'.repeat(32)), 1);
  expect(live.seen().has('a')).toBe(false);
});
test('with two live maps, another part of the application that borrows a third one takes the place of the oldest', async () => {
  const { live, opened, most } = liveWith(3);
  await settled();
  for (const id of ['a', 'b']) await live.activate(id);
  await live.move('b');
  expect(opened()).toEqual(['a', 'b']);
  await live.withMap('c', async (map) => map.extent());
  await settled();
  expect(most()).toBe(2);
  expect(opened()).toEqual(['b']);
  expect(live.moving()).toBe('b');
  expect(live.shownOf('a')).toMatchObject({ isLive: false, problem: null });
  expect(live.pictureOf('a')).not.toBeNull();
});
test('a map opened again gives up the opening under way: its failure is not that of the new one', async () => {
  const { live, gates } = liveWith(1);
  const silent = Promise.withResolvers<void>();
  gates.set('a', silent.promise);
  await settled();
  gates.delete('a');
  const again = live.reopen('a');
  silent.reject(new Error('no answer'));
  await again;
  expect(live.shownOf('a')).toMatchObject({ problem: null, picture: expect.any(String) });
});
