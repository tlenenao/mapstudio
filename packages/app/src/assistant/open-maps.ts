// What the assistant does with maps. On demand: a page without a map never asks for it.
import {
  type LayerFacts,
  type MapStyle,
  type MapsInput,
  neutralLayer,
  policyProblems,
  type Statistics,
} from '@mapstudio/core';
import { todayIn } from '../data/useBlockData.ts';
import { addressOf } from '../map/layer-styles.ts';
import { type createStyleClient, obstacleOf } from '../map/library.ts';
import { whyNotStyled } from '../texts/map-style.ts';
import type { Answer, MapTools, Question } from './map-actions.ts';
import type { OpenedMaps } from './map-pictures.ts';

export { createStyleClient } from '../map/library.ts';
export { MAP_APPLIERS } from './map-actions.ts';

type Settings = MapTools['settings'];
/** For the context of a request. The values of a field are not known yet: `LayerFacts` does not say them. */
export const mapsInput = (
  seen: OpenedMaps['seen'],
  { policies, protectedLayers, maps: { freeColors, labelFonts } }: Settings,
  styles: MapsInput['styles'],
): MapsInput => ({
  facts: new Map([...seen].map(([id, { layers }]) => [id, layers.map(({ facts }) => facts)])),
  ...{ policies, protectedLayers, freeColors, labelFonts, styles, domains: [] },
});
// The limit of the context.
const MAX_LAYERS = 10;
/**
 * The styles of the library for the layers that the assistant can name, first those that they can take. `late`: what
 * stands for a list that does not come in time.
 */
export async function stylesFor(
  { list }: Pick<ReturnType<typeof createStyleClient>, 'list'>,
  seen: OpenedMaps['seen'],
  late: Promise<[]>,
): Promise<{ block: string; layer: string; style: MapStyle }[]> {
  const known = [...seen].flatMap(([block, { layers }]) => layers.map(({ facts }) => ({ block, facts })));
  const lists = known
    .filter(({ facts }) => addressOf(facts) !== null && facts.problem === null)
    .slice(0, MAX_LAYERS)
    .map(async ({ block, facts }) => {
      const items = await Promise.race([list(facts.url as string).catch(() => []), late]);
      const isMissed = (style: MapStyle) => Number(obstacleOf(style, facts, () => undefined) !== null);
      return items
        .map(({ style }) => ({ block, layer: facts.key, style }))
        .toSorted((a, b) => isMissed(a.style) - isMissed(b.style));
    });
  return (await Promise.all(lists)).flat();
}
export const refOf = ({ id, version }: Pick<MapStyle, 'id' | 'version'>) => `${id}@${version}`;

/** The values that a style needs, with the filters of the proposal. Nothing is drawn on the page of the editor. */
async function askMap(
  { maps, seen }: Pick<OpenedMaps, 'maps' | 'seen'>,
  { policies, protectedLayers, maps: rules, timeZone }: Settings & { timeZone: string },
  { block, layer: key, needs, filters, page }: Question,
  signal: AbortSignal,
): Promise<Statistics> {
  const facts = seen.get(block)?.layers.find((one) => one.facts.key === key)?.facts;
  const wanted = maps.live.wantedOf(block);
  if (!facts || !wanted) throw Object.assign(new Error('not-found'), { code: 'not-found' });
  const [sdk, { whereOf }] = await Promise.all([maps.start(), import('@mapstudio/map/where')]);
  signal.throwIfAborted();
  const mayRead = (layer: LayerFacts) =>
    policyProblems({ setting: neutralLayer(layer.key, addressOf(layer)), facts: layer }, policies, {
      ...{ ...rules, protectedLayers },
    }).length === 0;
  const ask = (map: Parameters<typeof sdk.statisticsOf>[0]) => {
    signal.throwIfAborted();
    return sdk.statisticsOf(map, { key, mayRead }, needs, signal);
  };
  const today = todayIn(timeZone).toString();
  const where = whereOf(filters, facts.fields, {
    ...{ entity: page.entity?.code ?? null, period: page.period, today },
  });
  if (where === (wanted.where[key] ?? '')) return maps.live.withMap(block, ask);
  // The open map still has the rows of before.
  const layers = [{ ...neutralLayer(key, addressOf(facts)), filters: [...filters] }];
  return maps.live.withCopy(block, { ...wanted, layers, where: { [key]: where } }, signal, ask);
}

/** Never rejects: a failure is an answer, told in words. */
export const answerOf = (...asked: Parameters<typeof askMap>): Promise<Answer> =>
  askMap(...asked).catch((error) => ({ failed: whyNotStyled(error) }));
