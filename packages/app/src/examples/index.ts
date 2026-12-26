/** Infographics to start from. Each call of `load` gives a new one, to read with `parseDefinition` and to create. */
export const EXAMPLES: readonly { id: string; name: string; load(): Promise<unknown> }[] = [
  {
    id: 'key-figures',
    name: 'Une année à l’atelier de réparation',
    load: () => import('./repairs.ts').then(({ keyFigures }) => keyFigures()),
  },
  {
    id: 'comparison',
    name: 'Le samedi change tout',
    load: () => import('./repairs.ts').then(({ comparison }) => comparison()),
  },
  {
    id: 'poster',
    name: 'Réparer plutôt que jeter',
    load: () => import('./repairs.ts').then(({ poster }) => poster()),
  },
  {
    id: 'guide',
    name: 'Guide de MapStudio',
    load: () => import('./guide.ts').then(({ guide }) => guide()),
  },
];
