import {
  type AtlasPrint,
  atlasPrintSchema,
  type BlockOf,
  type Definition,
  followed,
  framedMaps,
  pageOf,
} from '@mapstudio/core';
import { createPortalContents } from '@mapstudio/data';
import type { TemplateRequest } from '@mapstudio/map';
import { whereOf } from '@mapstudio/map/where';
import type { DataSession } from '../data/open.ts';
import { nameOf } from '../editor/announce.ts';
import { mapProblems } from '../map/checks.ts';
import { placeOf } from '../map/LiveMap.tsx';
import { codeOf, toldBy } from '../map/live.ts';
import { mapsOf } from '../map/open.ts';
import type { SeenMap } from '../page/maps.ts';
import { texts } from '../texts/atlas.ts';
import { mapTexts } from '../texts/map.ts';
import { printTexts } from '../texts/print.ts';

// As much as the frame of a block: the service gives each map its own size. Millimetres.
const FRAME = { x: 0, y: 0, width: 100, height: 75 };
const PX_PER_MM = 96 / 25.4;
/** Why the maps make no atlas, in words that name the map. */
class Refused extends Error {}

const wkidOf = (template: string): number | undefined => {
  const { wkid, latestWkid } = JSON.parse(template).mapOptions.extent.spatialReference;
  return latestWkid ?? wkid;
};
/** What would be missing on the page, or shown whole although it has a filter. */
function lackOf({ layers }: BlockOf<'map'>, seen: SeenMap, { parameters }: Definition, today: string) {
  for (const { facts } of seen.layers) {
    const own = layers.find(({ key }) => key === facts.key);
    if ((own?.visible ?? facts.visible) === false) continue;
    if (facts.problem) return mapTexts.layer(facts.title, facts.problem);
    if (!own?.filters.length) continue;
    if (!(facts.isFiltered ?? facts.geometry !== null)) return mapTexts.page.notFiltered(facts.title);
    try {
      // Any code: only the fields count here.
      whereOf(own.filters, facts.fields, { entity: '0', period: parameters.period, today });
    } catch {
      return mapTexts.page.badFilter(facts.title);
    }
  }
  return null;
}

/**
 * The maps of a page, for a service that prints them without a browser: each is opened once, out of sight, and closed.
 * A text: why they make no atlas.
 */
export async function readPrints(
  definition: Definition,
  session: DataSession,
  signal: AbortSignal,
): Promise<AtlasPrint[] | string> {
  const { auth, portalUrl, settings } = session;
  const { blocks } = pageOf(definition, 0);
  const drawn = blocks.filter((block): block is BlockOf<'map'> => block.type === 'map');
  const place = document.createElement('div');
  place.ariaHidden = 'true';
  Object.assign(place.style, {
    ...{ position: 'fixed', top: '0', left: '0', visibility: 'hidden', pointerEvents: 'none' },
    ...{ width: `${FRAME.width * PX_PER_MM}px`, height: `${FRAME.height * PX_PER_MM}px` },
  });
  let doing: BlockOf<'map'> | undefined;
  try {
    const [maps, { printUrl }] = await Promise.all([
      mapsOf(session),
      createPortalContents({
        ...{ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] },
        ...settings.maps,
      }).readGallery(signal),
    ]);
    if (printUrl === null) return texts.map('', printTexts.noService);
    document.body.append(place);
    const today = Temporal.Now.plainDateISO(settings.timeZone).toString();
    const prints: AtlasPrint[] = [];
    const kept = new Set(framedMaps(blocks).kept);
    let wkid: number | undefined;
    for (const block of drawn) {
      doing = block;
      const own = followed(block, blocks);
      // The entity fills them in: until then, a filtered layer shows nothing. See `NO_ROWS`.
      const where = Object.fromEntries(
        block.layers.flatMap(({ key, filters }) => (filters.length > 0 ? [[key, '1=0']] : [])),
      );
      const map = await maps.openMap(place, placeOf(own, null, FRAME, where, settings.projection), signal);
      try {
        // For the legend.
        await map.symbols();
        signal.throwIfAborted();
        // ponytail: the credits are those of this first place. A background that credits others elsewhere needs a map
        // opened for each entity.
        const seen = toldBy(map);
        const problem = mapProblems(block, seen, settings).find(({ kind }) => kind === 'map-print')?.detail;
        const lack = lackOf(block, seen, definition, today);
        if (problem || lack) throw new Refused(problem ?? lack ?? '');
        if (!map.hasBackground()) throw new Refused(mapTexts.background);
        const request: TemplateRequest = {
          ...{ widthMm: FRAME.width, heightMm: FRAME.height, url: printUrl },
        };
        const template = await maps.templateOf(map, request, signal).catch((error) => {
          signal.throwIfAborted();
          const { layer = null } = error as { layer?: string | null };
          if (codeOf(error) !== 'unsupported') throw error;
          throw new Refused(
            texts.oneScale(seen.layers.find(({ facts }) => facts.key === layer)?.facts.title ?? ''),
          );
        });
        const { layers, attributions, home } = seen;
        const print = atlasPrintSchema.safeParse({
          ...{ block: block.id, template },
          seen: { layers, attributions, home },
        });
        if (!print.success) throw new Refused(mapTexts.problems['too-heavy']);
        prints.push(print.data);
        // The place of the entity is read once, in one projection.
        wkid ??= wkidOf(template);
        if (
          wkid !== wkidOf(template) ||
          (kept.has(block) && own.extent !== 'auto' && own.extent.wkid !== wkid)
        )
          throw new Refused(texts.projections);
      } finally {
        map.close();
      }
    }
    return prints;
  } catch (error) {
    signal.throwIfAborted();
    const why = error instanceof Refused ? error.message : mapTexts.problems[codeOf(error)];
    return texts.map(doing ? nameOf(doing) : '', why);
  } finally {
    place.remove();
  }
}
