import { type Definition, type Indicator, type Missing, missingIn } from '@mapstudio/core';
import { DataError } from '@mapstudio/data';
import type { DataSession } from '../data/open.ts';
import { fingerprintQuery } from '../data/useBlockData.ts';

type Session = Pick<DataSession, 'data' | 'cache'> & {
  settings: Pick<DataSession['settings'], 'indicators'>;
};
type Known = ReadonlyMap<string, Indicator>;
const refOf = ({ id, version }: Indicator) => `${id}@${version}`;
const isClosed = (error: unknown) =>
  error instanceof DataError && (error.code === 'denied' || error.code === 'sign-in-needed');

/**
 * Among the indicators of the page, and among those that could take their place: those whose layer does not open to
 * this person. A layer that does not answer now is not one: the page would lose its data for a failure that passes.
 */
export async function refusedIn(
  { data, cache, settings }: Session,
  definition: Definition,
  known: Known,
): Promise<ReadonlySet<string>> {
  const offered = new Map(settings.indicators.map((one) => [refOf(one), one]));
  const asked = new Set<string>();
  const refused = new Set<string>();
  const probe = async (ref: string) => {
    asked.add(ref);
    const indicator = known.get(ref) ?? offered.get(ref);
    if (!indicator) return;
    try {
      // The one that the page asks for next.
      await cache.fetchQuery(fingerprintQuery(data, indicator));
    } catch (error) {
      if (isClosed(error)) refused.add(ref);
    }
  };
  let next = definition.pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) =>
      'data' in block && block.data.from === 'catalogue'
        ? [block.data.request.indicator, ...block.data.request.with]
        : [],
    ),
  );
  // Then what is offered in place of them, once it is known that something is.
  while (next.length > 0) {
    await Promise.all([...new Set(next)].map(probe));
    next = missingIn(definition, settings, { known, refused })
      .flatMap(({ candidates }) => candidates)
      .filter((ref) => !asked.has(ref));
  }
  return refused;
}

/** `isMissing`: the person cannot use this one. Otherwise, the model asks which one to show. */
export type Place = Missing & { isMissing: boolean };
/** What to choose an indicator for. `isAsked`: the model asks for all of them. */
export function placesIn(
  definition: Definition,
  settings: Session['settings'],
  { known, refused, isAsked }: { known: Known; refused: ReadonlySet<string>; isAsked: boolean },
): Place[] {
  const missing = missingIn(definition, settings, { known, refused });
  if (!isAsked) return missing.map((one) => ({ ...one, isMissing: true }));
  const lost = new Set(missing.map(({ ref }) => ref));
  // As if each were closed: what could replace it.
  const every = new Set([...known.keys(), ...settings.indicators.map(refOf)]);
  const others = [...every].flatMap((ref) =>
    lost.has(ref)
      ? []
      : missingIn(definition, settings, { known, refused: new Set([...refused, ref]) }).filter(
          (one) => one.ref === ref && one.candidates.length > 0,
        ),
  );
  return [
    ...missing.map((one) => ({ ...one, isMissing: true })),
    ...others.map((one) => ({ ...one, isMissing: false })),
  ];
}
