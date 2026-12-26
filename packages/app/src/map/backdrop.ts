import { type BlockOf, type PrintFacts, printableProblems } from '@mapstudio/core';
import type { Backdrop } from '@mapstudio/map';

type Note = 'image' | 'turned' | 'untrusted' | 'no-service' | 'projection';
type Block = Pick<BlockOf<'map'>, 'basemap' | 'rotation' | 'projection'>;
const printed = (rotation: number, basemap: PrintFacts['basemap']) =>
  printableProblems({ rotation, layers: [], basemap });

/** Whether a grey background could not be printed on this map. */
export const refusesGrey = ({ rotation }: Block, backdrop: Backdrop | null): boolean =>
  printed(rotation, { raster: backdrop?.isRaster ?? false, grey: true }).some(
    ({ level }) => level === 'blocking',
  );
/** Whether the background is in tiles of another projection than the local one. */
export const refusesLocal = (local: number, backdrop: Backdrop | null): boolean =>
  !!backdrop?.tiled.some((numbers) => !numbers.includes(local));

/** What to know of the background that is chosen, before any export. */
export function notesOf(
  { basemap, rotation, projection }: Block,
  backdrop: Backdrop | null,
  {
    local,
    isTrusted,
    hasPrint,
  }: { local: number | null; isTrusted: (url: string) => boolean; hasPrint: boolean },
): Note[] {
  if (basemap.source.from === 'none' || !backdrop || backdrop.urls.length === 0) return [];
  const notes: Note[] = [];
  if (projection === 'local' && local !== null && refusesLocal(local, backdrop)) notes.push('projection');
  if (!hasPrint) return [...notes, 'no-service'];
  if (!backdrop.urls.every(isTrusted)) return [...notes, 'untrusted'];
  const problems = printed(rotation, { raster: backdrop.isRaster, grey: basemap.grey });
  if (problems.some(({ level }) => level === 'blocking')) notes.push('turned');
  else if (problems.length > 0) notes.push('image');
  return notes;
}
