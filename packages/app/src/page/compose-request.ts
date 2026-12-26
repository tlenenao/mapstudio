import {
  type ComposeRequest,
  type ComposeResponse,
  type ComputedDocument,
  followed,
  frozenLayoutOf,
} from '@mapstudio/core';
import { type BlockData, isData } from '../data/bindings.ts';
import { typedOf } from '../data/typed.ts';
import { createMeasurer } from '../text/freeze.ts';
import { ranked } from '../theme.ts';
import type { About } from './auto-text.ts';
import { compose } from './compose.ts';
import { overlaps } from './map-files.ts';
import type { SeenMap } from './maps.ts';
import type { ObjectSource } from './objects.ts';

/** Those that came with the page. `again`: something came, the page is to be composed once more. */
function sourceOf(images: ComposeRequest['images'], again: () => void): ObjectSource {
  const known = new Map(images?.map((image) => [image.id, image]));
  return {
    ...{ key: {}, tries: 0, again },
    async read(asset) {
      const image = known.get(asset);
      if (!image) throw Object.assign(new Error('No such image'), { code: 'not-found' });
      if ('drawing' in image) return image.drawing;
      return new Blob([Uint8Array.fromBase64(image.base64)], { type: image.type });
    },
  };
}

// What only the print of a map judges: it was judged with the template.
const JUDGED = {
  ...{ background: [], written: '' },
  print: { rotation: 0, layers: [], basemap: { raster: false, grey: false } },
} satisfies Partial<SeenMap>;

/** Composes a page as the editor does, without anything of the editor. The renderer adds the thumbnail. */
export async function composeRequest(request: ComposeRequest): Promise<Omit<ComposeResponse, 'thumbnail'>> {
  const { definition: asked, theme, timeZone, metadata, isList = false } = request;
  const { indicators, ...about } = request.about;
  const { entity } = asked.parameters;
  const results = new Map(
    request.results.map(({ block, shapes, ...loaded }): [string, BlockData] => [
      block,
      { status: 'ready', loaded: { ...loaded, ...(shapes && { shapes }) } },
    ]),
  );
  // Those of its own tables are in the definition.
  for (const block of asked.pages.flatMap(({ blocks }) => blocks)) {
    const loaded = isData(block) ? typedOf(block, asked) : null;
    if (!loaded) continue;
    // The page of a list does not say that its lines were typed by someone.
    const { typed: _, ...result } = loaded.result;
    results.set(block.id, { status: 'ready', loaded: isList ? { ...loaded, result } : loaded });
  }
  const versions: About['versions'] = new Map(
    indicators.map(({ ref, ...indicator }) => [
      ref,
      { status: 'ready', indicator: { ...indicator, id: ref.split('@')[0] as string } },
    ]),
  );
  const host = document.body.appendChild(document.createElement('div'));
  // As that of the editor: measured there, never drawn.
  Object.assign(host.style, { position: 'absolute', visibility: 'hidden', contain: 'strict' });
  try {
    let came = Promise.withResolvers<void>();
    const objects = sourceOf(request.images, () => came.resolve());
    const input = {
      ...{ definition: asked, theme, timeZone, metadata, objects, isList },
      results: ranked(asked, results),
      about: { ...about, versions },
      ...(request.maps && {
        maps: new Map(
          request.maps.seen.map(({ block, ...seen }): [string, SeenMap] => [block, { ...seen, ...JUDGED }]),
        ),
        place: entity && { entity, status: 'ready' as const, ...request.maps.place },
      }),
    };
    const measurer = await createMeasurer(host, request.layout);
    const pictures = new Set(
      asked.pages.flatMap(({ blocks }) => blocks).flatMap(({ id, type }) => (type === 'image' ? [id] : [])),
    );
    let composition = await compose(input, measurer, null);
    // Each image is read, then drawn at its size: the page says so meanwhile.
    while (composition.problems.some(({ block, kind }) => kind === 'loading' && pictures.has(block))) {
      await came.promise;
      came = Promise.withResolvers();
      composition = await compose(input, measurer, composition);
    }
    const { definition, pages, problems } = composition;
    const composed: ComputedDocument = composition.document;
    const all = asked.pages.flatMap(({ blocks }) => blocks);
    const maps = all.flatMap((block) => {
      if (block.type !== 'map') return [];
      const extent =
        followed(block, all).extent === 'auto' ? (composition.shows?.get(block.id) ?? null) : null;
      const filters = Object.entries(composition.wheres.get(block.id) ?? {});
      return [{ block: block.id, extent, filters: filters.map(([layer, sql]) => ({ layer, sql })) }];
    });
    return {
      definition: { ...definition, pages: [...pages] },
      document: composed,
      layout: frozenLayoutOf(composed, definition),
      problems: [...problems, ...(request.maps ? overlaps(composition) : [])].map(
        ({ block, kind, detail }) => ({
          ...{ block, kind, detail },
        }),
      ),
      ...(request.maps && { maps }),
    };
  } finally {
    host.remove();
  }
}
