/** The search of a map or of layers in the Portal: apart from the maps, that a page shows without it. */
export const pickerTexts = {
  kinds: {
    'web-map': {
      search: 'Chercher une carte du Portal',
      mine: 'Seulement mes cartes',
      count: (count: number) =>
        count === 0
          ? 'Aucune carte trouvée. Essayez un autre mot.'
          : count === 30
            ? 'Voici les 30 premières cartes. Écrivez un mot pour trouver la vôtre.'
            : `${count} carte${count > 1 ? 's' : ''}`,
      untitled: 'Carte sans titre',
    },
    'feature-layer': {
      search: 'Chercher des couches du Portal',
      mine: 'Seulement mes couches',
      count: (count: number) =>
        count === 0
          ? 'Aucun service de couches trouvé. Essayez un autre mot, ou collez une adresse.'
          : count === 30
            ? 'Voici les 30 premiers services de couches. Écrivez un mot pour trouver le vôtre.'
            : `${count} service${count > 1 ? 's' : ''} de couches`,
      untitled: 'Service sans titre',
    },
  },
  searching: 'Recherche en cours…',
  failed: 'Le Portal ne répond pas. Attendez un instant, puis réessayez.',
  denied: 'Le Portal refuse cette recherche. Demandez l’accès à la personne qui le gère.',
  lost: 'Votre session est terminée. Reconnectez-vous, puis réessayez.',
  retry: 'Réessayer',
  blank: 'Carte vierge',
  blankNote: 'Le fond de carte de votre organisation, sans couche.',
  by: (owner: string) => owner && `Par ${owner}`,
  cancel: 'Annuler',
};
