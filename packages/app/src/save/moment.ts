import { useEffect, useReducer } from 'react';
import { texts } from '../texts.ts';

const TIME = { hour: '2-digit', minute: '2-digit' } as const;
const DAY = { day: 'numeric', month: 'long', year: 'numeric' } as const;
/** In the time zone of the reader. */
export function momentOf(at: string, now: Date): string {
  const isToday = new Date(at).toDateString() === now.toDateString();
  return isToday ? texts.save.at(new Date(at).toLocaleTimeString('fr-FR', TIME)) : dateOf(at);
}
/** The same with its day, also today: for a list that is read again later. */
export function dateOf(at: string): string {
  const moment = new Date(at);
  const [day, time] = [
    moment.toLocaleDateString('fr-FR', DAY).replace(/^1 /, '1er '),
    moment.toLocaleTimeString('fr-FR', TIME),
  ];
  return texts.save.on(day, time);
}

/** Now, and rendered again once midnight has passed: « à 10:42 » would then be a lie. */
export function useNow(): Date {
  const [, again] = useReducer((times: number) => times + 1, 0);
  const now = new Date();
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  useEffect(() => {
    // A second more: a timer may be early.
    const timer = setTimeout(again, midnight - Date.now() + 1000);
    return () => clearTimeout(timer);
  }, [midnight]);
  return now;
}
