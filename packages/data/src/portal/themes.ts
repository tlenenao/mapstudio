import { themeNameOf } from '@mapstudio/core';
import { DataError } from '../planner/plan.ts';
import { objectOf } from '../runtime/request.ts';
import { createPortalClient, isId, type PortalDeps } from './client.ts';

export type PortalApp = { id: string; title: string; modified: number | null };
/** `item`: the published application. `base`: the variables of its theme, null when they could not be read. */
export type PortalTheme = { item: unknown; base: unknown };
export type PortalThemes = {
  /** What the person wrote, or the identifier of one application. Without any word: the latest first. */
  listApps(search: string, signal: AbortSignal): Promise<PortalApp[]>;
  /** `denied` when the person may not see it: the portal does not always tell it from one that does not exist. */
  readTheme(id: string, signal: AbortSignal): Promise<PortalTheme>;
};

const TYPE = 'Web Experience';
const RESULTS = 30;
const TIMEOUT_MS = 10_000;
const MAX_CHARACTERS = 2 ** 20;

const appsOf = (items: readonly unknown[]): PortalApp[] =>
  items.map(objectOf).flatMap(({ id, type, title, modified }) => {
    if (type !== TYPE || !isId(id)) return [];
    const at = typeof modified === 'number' && Number.isFinite(modified) ? modified : null;
    return [{ id, title: typeof title === 'string' ? title.trim() : '', modified: at }];
  });
/** Only for one item: the portal says that a hidden one does not exist, with the code of a bad request. */
const hidden = (error: unknown): never => {
  throw error instanceof DataError && error.code === 'query' ? new DataError('denied') : error;
};

/** The published applications of Experience Builder, and the theme of one. Never their drafts. */
export function createPortalThemes(deps: PortalDeps): PortalThemes {
  const client = createPortalClient(deps);
  const root = `${deps.portalUrl.replace(/\/+$/, '')}/apps/experiencebuilder/`;
  // Public files of the portal: asked for without the token.
  async function read(path: string, signal: AbortSignal): Promise<string> {
    const response = await fetch(root + path, {
      ...{ redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    const text = response.ok ? await response.text() : '';
    if (!text || text.length > MAX_CHARACTERS) throw new DataError('unexpected');
    return text;
  }
  /** The folder of the themes changes with each version: the page of the applications names it. */
  async function baseOf(name: string, signal: AbortSignal): Promise<unknown> {
    try {
      const [, build] = /\bcdn\/(\d{1,9})\//.exec(await read('experience/', signal)) ?? [];
      return build ? JSON.parse(await read(`cdn/${build}/themes/${name}/variables.json`, signal)) : null;
    } catch {
      if (signal.aborted) throw new DataError('aborted');
      // The import goes on, and tells which colours are missing.
      return null;
    }
  }
  return {
    async listApps(search, signal) {
      const text = search.trim();
      if (isId(text)) return appsOf([await client.item(text, signal).catch(hidden)]);
      return appsOf(await client.search({ is: { type: TYPE }, text, num: RESULTS }, signal));
    },
    async readTheme(id, signal) {
      const item = await client.itemData(id, signal).catch(hidden);
      const name = themeNameOf(item);
      return { item, base: name ? await baseOf(name, signal) : null };
    },
  };
}
