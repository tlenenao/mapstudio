import config from '@arcgis/core/config.js';
import has from '@arcgis/core/core/has.js';
import identityManager from '@arcgis/core/identity/IdentityManager.js';
import { requestConfig } from '@arcgis/core/request/config.js';
import { getPreferredUrl } from '@arcgis/core/request/preferredHosts.js';
import esriRequest from '@arcgis/core/request.js';
import { type MapError, mapError } from './errors.ts';
import {
  guard,
  type Identity,
  lastCheck,
  type MapSetup,
  register,
  signing,
  type Told,
  watchTraffic,
} from './guards.ts';

export type { MapSetup } from './guards.ts';

const identity = identityManager as unknown as Identity;
// One object for the life of the page: the guards hold it.
const current = {} as MapSetup;
let installed = false;
let wasAway = false;
const returns = new Set<() => void>();
const readers = new Set<Told>();
const listenIn =
  <T>(listeners: Set<T>) =>
  (listener: T) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
/** When the person has signed in again. Returns what stops it. */
export const onReturn = listenIn(returns);
/** At the end of each request of the SDK: a view says nothing of those that fail. Returns what stops it. */
export const onAnswer = listenIn(readers);
const traffic = watchTraffic(Date.now);
/** Whether a request is still waiting for a server that says nothing. */
export const { isSilent } = traffic;
// What was read of the layers for this person, by question, until it is forgotten.
let answers = new Map<string, unknown>();
export const answersOfNow = () => answers;
/** Every layer is read again when next asked. A computation under way starts again too. */
export function forgetStatistics(): void {
  answers = new Map();
}
let unsubscribe: (() => void) | undefined;

function install(setup: MapSetup): void {
  // The SDK does not see by itself that the policy forbids to make code from text: without this, no layer is drawn.
  has.add('esri-csp-restrictions', true, false, true);
  Object.assign(requestConfig, lastCheck(setup, getPreferredUrl));
  guard(identity, setup);
  const interceptor = signing(identity, setup, esriRequest as never, (...answer) => {
    for (const read of readers) read(...answer);
  });
  const before: typeof interceptor.before = (params) => traffic.during(() => interceptor.before(params));
  config.request.interceptors.push({ ...interceptor, before } as never);
}

/** Once for the page, before any other call. A second call with another person replaces the first. */
export async function startMaps(setup: MapSetup): Promise<void> {
  const from = (address: string) => new URL(address, location.href).href;
  const absolute = { ...setup, assetsUrl: from(setup.assetsUrl), fontsUrl: from(setup.fontsUrl) };
  delete current.onProblem;
  forgetStatistics();
  Object.assign(current, absolute);
  if (!installed) install(current);
  installed = true;
  const { auth, portalUrl, assetsUrl, fontsUrl } = current;
  const withoutSlash = (address: string) => address.replace(/\/$/, '');
  Object.assign(config, {
    portalUrl,
    assetsPath: withoutSlash(assetsUrl),
    fontsUrl: withoutSlash(fontsUrl),
  });
  unsubscribe?.();
  // The maps keep their last image. The SDK asks the token again before its next request.
  unsubscribe = auth.subscribe(() => {
    const away = auth.getState().status !== 'signed-in';
    if (away) {
      identity.destroyCredentials();
      forgetStatistics();
    }
    // What was asked in the meantime has failed, and the person may be another one.
    else if (wasAway) for (const redraw of returns) redraw();
    wasAway = away;
  });
  await renewCredentials();
}

/** A failure that stops nothing. */
export const tell = (problem: MapError) => current.onProblem?.(problem);

// Those of every map. Without one, the SDK waits for ever.
const NEEDED = ['esri/core/workers/RemoteClient.js', 'esri/core/libs/libtess/libtess-f32.wasm'];
/** Whether the server lacks a file of the SDK. One that does not answer lacks nothing. */
export async function lacksFiles(signal: AbortSignal): Promise<boolean> {
  const lacks = async (file: string) => {
    const { ok, headers } = await fetch(new URL(file, current.assetsUrl), { method: 'HEAD', signal });
    return !ok || !!headers.get('content-type')?.includes('html');
  };
  return (await Promise.all(NEEDED.map((file) => lacks(file).catch(() => false)))).includes(true);
}

/** The SDK writes the tokens of the layers in a print: to call just before it does. Returns the one of now. */
export async function renewCredentials(): Promise<string> {
  if (!installed) throw new Error('startMaps comes first');
  const session = await current.auth.freshToken().catch((error: unknown) => Promise.reject(mapError(error)));
  register(identity, current, session);
  return session.token;
}
