import type { Mark } from '../editor/marks.ts';

/** Of the list of the blocks of a page, and of its marks. */
export const layersTexts = {
  title: 'Blocs de la page',
  order: 'Du dessus vers le dessous. Un bloc couvert par un autre se sélectionne ici.',
  free: 'Détachés',
  grid: 'Grille',
  forward: 'Monter le bloc',
  backward: 'Descendre le bloc',
  row: (type: string, name: string) =>
    `${type.charAt(0).toUpperCase()}${type.slice(1)}${type === name ? '' : ` : ${name}`}`,
  marks: 'Repères',
  marksHint: 'Sur cet appareil seulement. Ils ne sont jamais exportés.',
  names: {
    rulers: 'Règles',
    grid: 'Grille de la page',
    safe: 'Zone de sécurité',
    bleed: 'Fond perdu',
  } satisfies Record<Mark, string>,
  noBleed: 'Le fond perdu est à 0 mm : rien à montrer. Il se règle dans l’onglet « Export » de la page.',
};
