import { type Entity, followed, pageOf } from '@mapstudio/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Place } from '../map/live.ts';
import { type PageMaps, usePlace } from '../map/useMaps.ts';
import type { Composition } from '../page/compose.ts';
import type { EntityPlace, SeenMap } from '../page/maps.ts';

/** The maps of the editor, which stay open under a proposal. */
export type OpenedMaps = {
  maps: PageMaps;
  seen: ReadonlyMap<string, SeenMap>;
  place: EntityPlace | null;
  /** Their part of the assistant. */
  kit: typeof import('./open-maps.ts');
};

type Picture = { key: string; url: string | null };
/**
 * Each map of the page shown of a proposal, drawn once as a picture, one at a time and only when the person is calm: never a third live
 * map. `isDone`: those of `touched` have come or failed.
 */
export function usePictures(
  opened: OpenedMaps | null,
  composition: Composition | null,
  touched: ReadonlyMap<string, unknown>,
  // From 0, the page shown: only its maps are open.
  page: number,
  /** The projection of the deployment. */
  local: number | null,
) {
  const live = opened?.maps.live;
  const [pictures, setPictures] = useState<ReadonlyMap<string, Picture>>(new Map());
  const places = useMemo(() => {
    if (!composition || !opened) return [];
    const { blocks } = pageOf(composition.definition, page);
    const found = (composition.document.pages[page]?.blocks ?? []).flatMap(({ id, rect }) => {
      const block = blocks.find((one) => one.id === id);
      if (block?.type !== 'map') return [];
      const extent = composition.extents.get(id);
      const own = followed(block, blocks);
      const isLate = own.extent === 'auto' && extent === undefined;
      const place: Place | null = isLate
        ? null
        : opened.maps.stateOf(own, extent ?? null, rect, composition.wheres.get(id) ?? {}, local);
      return [{ id, place, key: JSON.stringify(place) }];
    });
    // The person looks at these.
    return found.toSorted((a, b) => Number(touched.has(b.id)) - Number(touched.has(a.id)));
  }, [composition, opened, touched, page, local]);
  const isDrawn = ({ id, key }: { id: string; key: string }) => pictures.get(id)?.key === key;
  const next = places.find((one) => one.place && !isDrawn(one));
  const wanted = next ? JSON.stringify([next.id, next.place]) : null;
  const urls = useRef<string[]>([]);
  useEffect(() => {
    if (!live || wanted === null) return;
    const [id, place] = JSON.parse(wanted) as [string, Place];
    const stop = new AbortController();
    live
      .withCopy(id, place, stop.signal, (map) => map.picture())
      .then(
        (image) => URL.createObjectURL(image),
        () => null,
      )
      .then((url) => {
        if (stop.signal.aborted) return url && URL.revokeObjectURL(url);
        // Freed with the proposal.
        if (url) urls.current.push(url);
        setPictures((all) => new Map([...all, [id, { key: JSON.stringify(place), url }]]));
      });
    return () => stop.abort();
  }, [live, wanted]);
  useEffect(() => () => void urls.current.splice(0).forEach((url) => void URL.revokeObjectURL(url)), []);
  return {
    pictureOf: (id: string) =>
      places.some((one) => one.id === id && isDrawn(one)) ? (pictures.get(id)?.url ?? null) : null,
    isDone: places.every((one) => !touched.has(one.id) || isDrawn(one)),
  };
}

/** Where the entity of a proposal is: that of the editor, unless the proposal has another one. */
export function usePlaceOf(
  opened: OpenedMaps | null,
  session: Parameters<typeof usePlace>[1],
  entity: Entity | null,
): EntityPlace | null {
  const known = opened?.place ?? null;
  const isKnown = !entity || (known?.entity.level === entity.level && known.entity.code === entity.code);
  const { place } = usePlace(opened?.maps ?? null, session, isKnown ? null : entity);
  return isKnown ? known : place;
}
