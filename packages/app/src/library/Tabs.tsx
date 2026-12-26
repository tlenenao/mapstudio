import type { ReactNode } from 'react';
import { Link } from 'wouter';
import styles from '../routes/library.module.css';
import { libraryTexts as say } from '../texts/library.ts';

export type Place = { scope: 'mine' | 'shared' | 'bin'; search: string };
const NAMES = { shared: 'partagees', bin: 'corbeille' } as const;

/** What the library shows is in its address: going back finds it again. */
export function placeOf(query: string): Place {
  const params = new URLSearchParams(query);
  // The service takes no more.
  const search = (params.get('recherche') ?? '').slice(0, 200).toWellFormed();
  const tab = params.get('onglet');
  // Nothing is searched in the bin.
  if (tab === NAMES.bin) return { scope: 'bin', search: '' };
  return { scope: tab === NAMES.shared ? 'shared' : 'mine', search };
}
export function addressOf({ scope, search }: Place): string {
  const params = new URLSearchParams({
    ...(scope === 'mine' ? {} : { onglet: NAMES[scope] }),
    ...(search && scope !== 'bin' ? { recherche: search } : {}),
  });
  return params.size > 0 ? `/?${params}` : '/';
}

/** Links, and not the tabs of ARIA: each one has its address. */
export const Tabs = ({ scope, search }: Place): ReactNode => (
  <nav aria-label={say.tabs} className={styles.tabs}>
    {(['mine', 'shared', 'bin'] as const).map((tab) => (
      <Link
        key={tab}
        href={addressOf({ scope: tab, search })}
        aria-current={tab === scope ? 'page' : undefined}
      >
        {say[tab]}
      </Link>
    ))}
  </nav>
);
