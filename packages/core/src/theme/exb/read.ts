const IGNORED = ['__proto__', 'constructor', 'prototype'];

/** What the theme itself holds at a path such as `colors.primary`. */
export function own(tree: unknown, path: string): unknown {
  let value = tree;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined;
    if (IGNORED.includes(key) || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

// `var(--primary)`, `var(--light-100)`, `sys.color.dark.primary.main`, `ref.palette.primary.40`.
function pathOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  const [, name, level] = /^var\(--([a-z]+)(?:-(\d{3}))?\)$/.exec(value) ?? [];
  if (name) return level ? `colors.palette.${name}.${level}` : `colors.${name}`;
  return /^(?:sys|ref)(?:\.\w+)+$/.test(value) ? value : null;
}

/** The first value at one of the paths, in the first tree that has one. Its references are followed. */
export function find(trees: readonly unknown[], paths: readonly string[], hops = 4): unknown {
  for (const tree of trees)
    for (const path of paths) {
      const value = own(tree, path);
      if (value === undefined || value === null || value === '') continue;
      const next = pathOf(value);
      if (!next) return value;
      return hops > 0 ? find(trees, [next], hops - 1) : undefined;
    }
  return undefined;
}

/** The name in `themes/<name>/`, or null: the address of the theme is built with it. */
export function themeNameOf(item: unknown): string | null {
  const theme = own(item, 'theme');
  return typeof theme === 'string' ? (/^themes\/([a-z0-9][\w-]{0,63})\/$/i.exec(theme)?.[1] ?? null) : null;
}
