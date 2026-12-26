import { useSyncExternalStore } from 'react';

// Loaded with every screen: only what tells whether the tour is offered, and where it is.
// Another number offers it again to everyone.
const KEY = 'mapstudio:tour-1:';
/** FNV-1a, for the name not to be readable on a shared device. Two people with the same one share an offer. */
function keyOf(username: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(username)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return KEY + hash.toString(36);
}

/** The step to show, or the next one that is on the screen. Null: no tour. */
let step: number | null = null;
let isAsked = false;
// Of this page, for a browser that keeps nothing.
const ended = new Set<string>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** On this device, from one visit to the next. */
export function hasMark(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}
export function setMark(key: string, isOn: boolean): void {
  try {
    if (isOn) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    // Refused by the browser: as before at the next load.
  }
}
export function isSeen(username: string): boolean {
  const key = keyOf(username);
  return ended.has(key) || hasMark(key);
}
/** It goes on from one screen to the next, until it ends. `byPerson`: the focus goes to the step. */
export function goTo(index: number, byPerson: boolean): void {
  step = index;
  isAsked = byPerson;
  tell();
}
/** Once: a step that comes with another screen leaves the focus where it is. */
export function takeAsked(): boolean {
  const was = isAsked;
  isAsked = false;
  return was;
}
/** Left or finished: not offered again. */
export function endTour(username: string): void {
  const key = keyOf(username);
  step = null;
  ended.add(key);
  setMark(key, true);
  tell();
}
export const useTour = (): number | null => useSyncExternalStore(subscribe, () => step);
