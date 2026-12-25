import type { Auth } from '@mapstudio/auth';
import type { MeasureName, MeasuresRequest } from '@mapstudio/core';
import { createRequest, type SignedRequest } from './persistence/api.ts';

// Anonymous (ADR-17): names of a closed list, durations, and places in our own code. The service refuses the rest.
type Screen = MeasuresRequest['errors'][number]['screen'];

// What the service takes at once.
const MAX_MEASURES = 50;
const MAX_ERRORS = 10;
const MAX_MS = 600_000;

let measures: MeasuresRequest['measures'] = [];
// The address that opened this document, until a page is drawn or the tab is hidden: then, nobody waits.
let landed: string | null = null;

/** Kept in memory until the page goes to the background. The last ones count. */
export function note(name: MeasureName, ms: number): void {
  // One that is out of bounds would have them all refused.
  if (ms >= 0) measures = [...measures, { name, ms: Math.min(ms, MAX_MS) }].slice(-MAX_MEASURES);
}
/** At each page drawn. Only the first counts, and only if its address was asked for: nobody waited for the others since the start. */
export function noteOpen(): void {
  if (landed === location.pathname) note('open', performance.now());
  landed = null;
}

const screenOf = (): Screen => {
  const { pathname } = location;
  if (pathname === '/') return 'library';
  if (/^\/e\//i.test(pathname)) return 'editor';
  return /^\/admin\/?$/i.test(pathname) ? 'admin' : 'other';
};

/** Returns what stops it. A request that fails is forgotten: a measure is never worth a word to the person. */
export function startMeasures(request: SignedRequest, screen: () => Screen): () => void {
  landed = document.visibilityState === 'hidden' ? null : location.pathname;
  let errors: MeasuresRequest['errors'] = [];
  let worst = 0;
  const look = (entries: PerformanceEntryList) => {
    // The longest event of an interaction is its duration, and the longest interaction is that of the visit.
    for (const { interactionId, duration } of entries as PerformanceEventTiming[])
      if (interactionId) worst = Math.max(worst, duration);
  };
  const observer = new PerformanceObserver((list) => look(list.getEntries()));
  // The lowest threshold that browsers take.
  observer.observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);

  const onError = ({ filename, lineno: line, colno: column }: ErrorEvent) => {
    const url = URL.parse(filename);
    // Not an extension of the browser, nor a script typed in its console.
    const file = url?.origin === location.origin && /^\/assets\/([\w.-]{1,100}\.js)$/.exec(url.pathname)?.[1];
    // The first ones: the next are often the same, or come from them.
    if (file && errors.length < MAX_ERRORS) errors.push({ screen: screen(), file, line, column });
  };
  const onHidden = () => {
    if (document.visibilityState !== 'hidden') return;
    landed = null;
    look(observer.takeRecords());
    if (worst > 0) note('interaction', worst);
    const body: MeasuresRequest = { measures, errors };
    [measures, errors, worst] = [[], [], 0];
    // Not `sendBeacon`, which carries no header: the token would be in the address.
    if (body.measures.length + body.errors.length > 0)
      request('POST', '/api/measures', { body, keepalive: true }).catch(() => {});
  };
  addEventListener('error', onError);
  document.addEventListener('visibilitychange', onHidden);
  return () => {
    observer.disconnect();
    removeEventListener('error', onError);
    document.removeEventListener('visibilitychange', onHidden);
  };
}

/** Of a signed-in session, to its end. */
export function measureSession(auth: Auth): () => void {
  // Neither renews the session: a refusal would show the person that it is over, and a page that closes would lose
  // the new token.
  const stop = async () => {
    throw new Error('no token');
  };
  const freshToken = async () => auth.heldToken() ?? stop();
  // Made again each time: one that is kept goes on with its first token, even after the session.
  // No name for the tab: it would link this request to the others.
  const request: SignedRequest = (...asked) =>
    createRequest({ auth: { freshToken, refresh: stop }, fetch, tab: '' })(...asked);
  return startMeasures(request, screenOf);
}
