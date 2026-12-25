import type { BlockOf } from '@mapstudio/core';

/** The settings of a table, and of the drawing beside a key figure: loaded on demand, with them. */
export const otherTexts = {
  show: 'Présentation',
  figures: {
    figure: 'Le chiffre seul',
    sparkline: 'Avec une petite courbe',
    gauge: 'Jauge',
    progress: 'Barre de progression',
  } satisfies Record<BlockOf<'kpi'>['kind'], string>,
  decor: 'Dans les cellules',
  decors: {
    bars: 'Barres',
    arrows: 'Flèches d’évolution',
    heat: 'Fond coloré selon la valeur',
    sparkline: 'Petites courbes',
  } satisfies Record<keyof BlockOf<'table'>['decor'], string>,
  decorNeeds: {
    arrows: 'Les flèches demandent une comparaison.',
    sparkline: 'Les petites courbes demandent un second regroupement par date.',
  },
  needsTarget: 'Donnez un objectif.',
};
