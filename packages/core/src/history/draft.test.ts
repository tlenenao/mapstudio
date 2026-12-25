import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { applyPatches, enablePatches, type Patch, produceWithPatches } from 'immer';
import { expect, test } from 'vitest';
import { changesOf, type JsonPatch, pointerOf, produce } from './index.ts';

// Immer is the reference.
enablePatches();
type Tree = { [key: string]: Tree } | Tree[] | string | number | null | undefined;
type Root = Record<string, Tree>;

/** Always the same numbers, for a seed. */
const randomOf = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
};
type Random = ReturnType<typeof randomOf>;
function treeOf(random: Random, depth: number): Tree {
  const kind = depth === 0 ? 2 : random(4);
  if (kind === 0) return Array.from({ length: random(4) }, () => treeOf(random, depth - 1));
  if (kind === 1) return rootOf(random, depth - 1);
  return [random(3), null, 'a~/b'][random(3)];
}
const rootOf = (random: Random, depth: number): Root =>
  Object.fromEntries(['a', 'b', 'c~/d'].slice(random(3)).map((key) => [key, treeOf(random, depth)]));

/** One of the changes that the recipes of the application make, somewhere in the tree. */
function change(random: Random, root: Root): void {
  let target: Tree = root;
  for (let i = random(4); i > 0; i--) {
    const inside: Tree[] = Object.values(target).filter(
      (value) => typeof value === 'object' && value !== null,
    );
    const next = inside[random(inside.length || 1)];
    if (typeof next === 'object' && next !== null) target = next;
  }
  // A part of the draft, as it is or in something new: at the root, where it cannot hold itself.
  if (random(3) === 0) {
    root.moved = [root.a, root.b, { ...root }, [root.a ?? 0]][random(4)];
    return;
  }
  const value = [treeOf(random, 2), undefined][Number(random(5) === 0)];
  if (Array.isArray(target))
    [
      () => (target as Tree[]).push(value ?? 0),
      () => (target as Tree[]).splice(random(3), random(3), value ?? 1),
      () => (target as Tree[]).splice(random(3), 1),
      () => (target as Tree[]).reverse(),
      () => (target as Tree[]).unshift((target as Tree[]).pop() ?? null),
    ][random(5)]?.();
  else {
    const key = ['a', 'b', 'c~/d', 'e'][random(4)] as string;
    if (random(4) === 0) delete target[key];
    else target[key] = value;
  }
}
const written = (patches: Patch[]) =>
  patches.map(({ op, path, value }) => ({
    op: value === undefined ? 'remove' : op,
    path: pointerOf(path),
    ...(op !== 'remove' && value !== undefined && { value }),
  }));
const sorted = (patches: readonly unknown[]) => patches.map((one) => JSON.stringify(one)).sort();
const isTwice = (patches: { path: string }[]) =>
  patches.some(({ path }) => patches.some((other) => other.path.startsWith(`${path}/`)));
const pathsOf = (patches: readonly JsonPatch[]): Patch[] =>
  patches.map((patch) => ({
    ...patch,
    path: patch.path
      .split('/')
      .slice(1)
      .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~')),
  }));

test('the results and the patches are those of Immer, both ways, and the base is never changed', () => {
  let same = 0;
  for (let seed = 1; seed <= 20_000; seed++) {
    const base = rootOf(randomOf(seed), 3);
    const before = JSON.stringify(base);
    const recipe = (draft: Root) => {
      const random = randomOf(seed * 7 + 1);
      for (let i = random(4); i >= 0; i--) change(random, draft);
    };
    const [expected, patches, inverse] = produceWithPatches(base, (draft) => {
      recipe(draft as Root);
    });
    const next = produce(structuredClone(base), recipe);
    expect(next, `${seed}`).toEqual(expected);
    const own = changesOf(base, produce(base, recipe));
    expect(JSON.stringify(base)).toBe(before);
    // Immer may write a part twice, whole and inside, once it was moved.
    if (!isTwice(written(patches)) && !isTwice(written(inverse))) {
      same++;
      expect(sorted(own.patches), `${seed}`).toEqual(sorted(written(patches)));
      expect(sorted(own.inverse), `${seed}`).toEqual(sorted(written(inverse)));
    }
    // The order counts in an array.
    expect(applyPatches(base, pathsOf(own.patches))).toEqual(JSON.parse(JSON.stringify(next)));
    expect(applyPatches(next, pathsOf(own.inverse))).toEqual(JSON.parse(before));
  }
  expect(same).toBeGreaterThan(18_000);
});

test('a change keeps one former state at most, not all of them', async () => {
  setFlagsFromString('--expose-gc');
  const collect: () => void = runInNewContext('gc');
  let state = { blocks: [{ text: '' }, { text: 'still' }] };
  const former: WeakRef<object>[] = [];
  for (let i = 0; i < 200; i++) {
    former.push(new WeakRef(state), new WeakRef(state.blocks[0] as object));
    const next = produce(state, (draft) => {
      (draft.blocks[0] as { text: string }).text = `${i}`;
    });
    expect(changesOf(state, next).patches).toHaveLength(1);
    state = next;
  }
  // What a WeakRef has just been given is kept until the end of the task.
  await new Promise((done) => setTimeout(done));
  collect();
  expect(former.filter((one) => one.deref()).length).toBeLessThanOrEqual(2);
  expect(state.blocks[0]?.text).toBe('199');
});
