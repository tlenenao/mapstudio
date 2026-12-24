import { texts } from '../texts.ts';

const TIME = { hour: '2-digit', minute: '2-digit' } as const;
const DAY = { day: 'numeric', month: 'long', year: 'numeric' } as const;
/** In the time zone of the reader. */
export function momentOf(at: string, now: Date): string {
  const [moment, today] = [new Date(at), now.toLocaleDateString('fr-FR', DAY)];
  const [day, time] = [moment.toLocaleDateString('fr-FR', DAY), moment.toLocaleTimeString('fr-FR', TIME)];
  return day === today ? texts.save.at(time) : texts.save.on(day, time);
}
