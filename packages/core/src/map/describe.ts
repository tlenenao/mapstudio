import { clean } from '../charts/draw.ts';
import type { MapExtent } from '../schema/map.ts';
import { type Legend, type LegendEntry, titlesOf } from './legend.ts';
import { writeScale } from './scale-bar.ts';

// Of a text alternative.
const LONGEST = 2000;
// Room for the sentence that says what is left out.
const RESERVE = 40;

const TURNS: Record<number, string> = { 0: 'en haut', 90: 'à droite', 180: 'en bas', 270: 'à gauche' };
function north(rotation: number): string {
  const turn = (Math.round(rotation) + 360_000) % 360;
  const side = turn < 180 ? `${turn}° vers la droite` : `${360 - turn}° vers la gauche`;
  return `Nord ${TURNS[turn] ?? `tourné de ${side}`}.`;
}
// A name may be cut, a number never.
const short = (text: string) => (/\d/.test(text) ? text : clean(text, 60));
function tell(entry: LegendEntry): string {
  if (entry.kind === 'sizes')
    return `tailles pour ${entry.sizes.map(({ label }) => short(label)).join(', ')}`;
  if (entry.kind !== 'ramp') return short(entry.label);
  const { from, to } = entry;
  return to === '' ? short(from) : `dégradé, de ${short(from)} à ${short(to)}`;
}
function sentences(title: string, { entries }: Legend): string {
  const parts: { name: string; told: string[] }[] = [{ name: clean(title, 200), told: [] }];
  for (const entry of entries) {
    if (entry.kind === 'heading') parts.push({ name: clean(entry.label, 200), told: [] });
    else parts.at(-1)?.told.push(tell(entry));
  }
  return parts
    .map(({ name, told }) => [name, told.filter(Boolean).join(' ; ')].filter(Boolean).join(' : '))
    .map((sentence) => `${sentence}.`)
    .join(' ');
}

/**
 * The map in words, for its text alternative: only what its legends write, so nothing that is hidden there.
 * No colour is named. `legends`: in the order of the layers, from the bottom to the top, as for the drawing.
 */
export function describeMap(
  legends: readonly Legend[],
  { extent, rotation }: { extent: MapExtent; rotation: number },
): string {
  const titles = titlesOf(legends);
  const layers = legends.map((legend, i) => sentences(titles[i] as string, legend)).reverse();
  const count = layers.length;
  let text = `Carte. Échelle : ${writeScale(extent)}. ${north(rotation)}`;
  if (count === 0) return `${text} Aucune légende.`;
  text += count === 1 ? ' 1 couche.' : ` ${count} couches, de la plus haute à la plus basse.`;
  for (const [i, layer] of layers.entries()) {
    if (text.length + layer.length + RESERVE > LONGEST)
      return `${text} ${count - i} ${count - i === 1 ? 'couche non décrite' : 'couches non décrites'}.`;
    text += ` ${layer}`;
  }
  return text;
}
