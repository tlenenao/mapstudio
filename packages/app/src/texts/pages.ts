/** The words of the bar of pages. */
export const pagesTexts = {
  bar: 'Pages',
  tools: 'Outils des pages',
  // A page without a title is called by its number alone.
  name: (page: number, title: string) =>
    title === '' || title === `Page ${page}` ? `Page ${page}` : `Page ${page}, ${title}`,
  notLoaded: 'La barre des pages n’a pas pu être chargée. Rechargez la page.',
  place: (page: number, count: number) => `Page ${page} sur ${count}`,
  add: 'Ajouter une page',
  duplicate: 'Dupliquer',
  earlier: 'Reculer',
  later: 'Avancer',
  remove: 'Supprimer',
  full: 'Quatre pages au plus. Supprimez-en une pour en ajouter une autre.',
  oneSummary: 'Un seul sommaire par infographie.',
  tooHeavy:
    'La page n’a pas pu être dupliquée : l’infographie est trop lourde. Supprimez un bloc, puis réessayez.',
  withoutSummary: 'Le sommaire n’est pas dupliqué',
  removed: (page: number) => `Page ${page} supprimée`,
  actions: {
    add: 'ajouter une page',
    duplicate: 'dupliquer une page',
    move: 'déplacer une page',
    remove: 'supprimer une page',
  },
};
