import {
  cleanRenderer,
  type LayerFacts,
  type LayerSetting,
  type PolicyProblem,
  printableProblems,
  type Renderer,
  rendererSchema,
} from '@mapstudio/core';
import { advancedTexts } from '../texts/map-advanced.ts';
import { obstacleOf } from './library.ts';

const say = advancedTexts.expert;
/** The largest that the schema takes is far smaller. */
const LONGEST = 200_000;
const MOST = 5;
type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;

/** `uniqueValueInfos[0].symbol.size` */
const written = (path: readonly PropertyKey[]): string =>
  path.reduce<string>(
    (all, key) =>
      typeof key === 'number' ? `${all}[${key}]` : `${all}${all && '.'}${String(key).slice(0, 60)}`,
    '',
  );
const isThere = (json: unknown, path: readonly PropertyKey[]): boolean => {
  let value = json;
  for (const key of path) {
    if (!isObject(value) || !Object.hasOwn(value, key)) return false;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return true;
};

/** What an object says beside this key: neither nothing, nor what every layer has by itself. */
const besides = (json: unknown, key: string): string[] =>
  Object.entries(json as Json).flatMap(([name, value]) =>
    name === key || !value || (Array.isArray(value) && value.length === 0) ? [] : [name.slice(0, 60)],
  );
/** Where a drawing reads a field that is not in `names`, in lower case. */
const lackingIn = (json: unknown, names: ReadonlySet<string>, path: readonly PropertyKey[] = []): string[] =>
  isObject(json)
    ? Object.entries(json).flatMap(([key, value]) => {
        const at = [...path, Array.isArray(json) ? Number(key) : key];
        if (typeof value !== 'string') return lackingIn(value, names, at);
        return /field\d?$/i.test(key) && !names.has(value.toLowerCase())
          ? [say.noField(written(at), value)]
          : [];
      })
    : [];

/**
 * The drawing that a text says, with what stands beside it and is not taken, or why it is refused: where, and what.
 * `judge`: what the policies say.
 */
export function readExpert(
  text: string,
  layer: LayerFacts,
  judge: (setting: LayerSetting) => PolicyProblem['kind'] | undefined,
): { renderer: Renderer; ignored: string[] } | { refusals: string[] } {
  if (text.length > LONGEST) return { refusals: [say.tooLarge] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    // Only the place: the rest of the message is in English.
    const at = /position (\d+)/.exec(String(error))?.[1];
    return { refusals: [say.notJson(at ? text.slice(0, Number(at)).split('\n').length : null)] };
  }
  // Those of a layer hold it too, and so does what the library writes.
  const info = isObject(json) && isObject(json.drawingInfo) ? json.drawingInfo : json;
  const isInside = isObject(info) && isObject(info.renderer);
  const cleaned = cleanRenderer(isInside ? info.renderer : info);
  const ignored = isInside
    ? [...(info === json ? [] : besides(json, 'drawingInfo')), ...besides(info, 'renderer')]
    : [];
  if (!cleaned.ok) return { refusals: [say.codes[cleaned.code]] };

  const parsed = rendererSchema.safeParse(cleaned.renderer);
  if (!parsed.success) {
    const all = parsed.error.issues.flatMap(({ code, path, ...issue }) =>
      code === 'unrecognized_keys'
        ? (issue as unknown as { keys: string[] }).keys.map((key) => say.unknown(written([...path, key])))
        : [
            isThere(cleaned.renderer, path)
              ? say.wrong(written(path) || 'renderer')
              : say.missing(written(path)),
          ],
    );
    return {
      refusals: all.length > MOST ? [...all.slice(0, MOST), say.others(all.length - MOST)] : all,
    };
  }
  const renderer = parsed.data;
  const lost = printableProblems({
    rotation: 0,
    layers: [
      {
        ...{ key: layer.key, kind: 'feature', renderer: renderer.type, themes: cleaned.themes },
        ...{ blendMode: 'normal', effect: false, reduction: null, pixelFilter: false },
        ...{ tracks: false, turned: false },
      },
    ],
    basemap: { raster: false, grey: false },
  });
  if (lost.some(({ level }) => level === 'blocking')) return { refusals: [say.theme(cleaned.themes)] };
  const obstacle = obstacleOf({ spec: null, renderer, edited: false, labels: null } as never, layer, judge);
  if (!obstacle)
    return {
      renderer,
      ignored: ignored.length > MOST ? [...ignored.slice(0, MOST), say.more(ignored.length - MOST)] : ignored,
    };
  const { obstacles } = say;
  if (obstacle === 'field') {
    const names = new Set(layer.fields.map(({ name }) => name.toLowerCase()));
    const all = lackingIn(renderer, names);
    if (all.length > 0) return { refusals: all.slice(0, MOST) };
  }
  return {
    refusals: [
      Object.hasOwn(obstacles, obstacle) ? obstacles[obstacle as keyof typeof obstacles] : say.otherObstacle,
    ],
  };
}
