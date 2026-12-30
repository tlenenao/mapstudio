import type { Tab } from '../advanced/defaults.ts';

/** The panel of the advanced mode, loaded with it. */
export const advancedTexts = {
  title: 'Réglages avancés',
  tabs: {
    layout: 'Mise en page',
    data: 'Données',
    chart: 'Graphique',
    map: 'Carte',
    text: 'Mentions',
    export: 'Export',
  } satisfies Record<Tab, string>,
  reset: 'Rétablir par défaut',
  // Labels of the history.
  resetOf: (tab: string) => `rétablir « ${tab} » par défaut`,
  isReset: (tab: string) => `« ${tab} » : réglages par défaut rétablis`,
  nothing: (tab: string) => `« ${tab} » : tout est déjà par défaut`,
  map: {
    rotation: 'Rotation du terrain, en degrés',
    turned: 'Le nord est alors toujours dessiné. La grisaille du fond peut être refusée à l’impression.',
    decor: 'Dessiner sur la carte',
    scaleBar: 'L’échelle',
    north: 'Le nord',
    locator: 'Une petite carte de situation',
    locatorHint: 'Elle demande un territoire choisi pour la page.',
    link: 'Lien avec une autre carte',
    linkTo: 'Autre carte',
    links: {
      none: 'Aucun',
      same: 'Montrer le même endroit qu’elle',
      inset: 'Montrer sur elle où est celle-ci',
    },
    noOther: 'Il n’y a pas d’autre carte à lier sur cette page.',
    isLinked: 'Une autre carte est liée à celle-ci : c’est elle qui se règle.',
  },
  grid: {
    margin: 'Marge de la page, en mm',
    gutter: 'Espace entre les blocs, en mm',
    hint: 'Pour cette page seulement. Un bloc détaché ne bouge pas.',
  },
  mentions: {
    licence: 'Licence',
    usual: (name: string | undefined) =>
      name ? `Celle de l’organisation : ${name}` : 'Celle de l’organisation (aucune pour l’instant)',
    none: 'Aucune',
    gone: (id: string) => `${id} (n’est plus proposée)`,
    note: 'Note ajoutée aux sources',
    noteHint: '500 caractères au plus. La licence et la note sont écrites dans le bloc « Sources ».',
  },
  bleed: 'Fond perdu, en mm',
  bleedHint: 'De 0 à 10 mm, pour le PDF destiné à un imprimeur.',
  // Labels of the history.
  steps: {
    rotation: 'tourner le terrain de la carte',
    decor: 'changer ce qui est dessiné sur la carte',
    link: 'changer le lien de la carte',
    grid: 'changer la grille de la page',
    mentions: 'changer les mentions',
    bleed: 'changer le fond perdu',
  },
};
