import type { Auth } from '@mapstudio/auth';
import { createRequest } from '../persistence/api.ts';
import { type Assets, createAssets } from '../persistence/assets.ts';

const all = new WeakMap<object, Assets>();
/** The images of the person who is signed in. The same ones for the page and for the settings. On demand. */
export function assetsOf(auth: Pick<Auth, 'freshToken' | 'refresh'>): Assets {
  const made = all.get(auth) ?? createAssets(createRequest({ auth, fetch, tab: crypto.randomUUID() }));
  all.set(auth, made);
  return made;
}
