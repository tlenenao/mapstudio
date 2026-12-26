import type { Fact } from '@mapstudio/core';
import { useEffect, useState } from 'react';
import type { Ready } from './Proposal.tsx';

export type FactsOf = (ready: Ready) => Promise<readonly Fact[]>;
/** The facts of a page, once it `isNeeded` and its data are there. Null until then: never those of the page before. */
export function useFacts(
  { definition, results, versions }: Ready,
  factsOf: FactsOf,
  isNeeded: boolean,
): readonly Fact[] | null {
  const [found, setFound] = useState<{
    of: Ready['definition'];
    results: Ready['results'];
    facts: readonly Fact[];
  } | null>(null);
  useEffect(() => {
    if (!isNeeded) return;
    let isLate = false;
    factsOf({ definition, results, versions })
      .catch(() => [])
      .then((facts) => isLate || setFound({ of: definition, results, facts }));
    return () => {
      isLate = true;
    };
  }, [isNeeded, definition, results, versions]);
  return found?.of === definition && found.results === results ? found.facts : null;
}
