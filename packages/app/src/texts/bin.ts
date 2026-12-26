const frozen = (editions: number) => (editions > 1 ? `ses ${editions} éditions figées` : 'son édition figée');

export const binTexts = {
  title: 'Corbeille',
  notLoaded: (cause: string) => `La corbeille n’a pas pu être lue : ${cause}.`,
  noScreen: 'La corbeille n’a pas pu s’ouvrir. Rechargez la page.',
  empty: 'La corbeille est vide.',
  about: (days: number) =>
    `Une infographie supprimée reste ici ${days} jours, puis elle est effacée. Celle qui a des éditions figées reste jusqu’à ce que vous la supprimiez définitivement.`,
  removed: (at: string) => `supprimée ${at}`,
  days: (days: number) => (days > 1 ? `effacée dans ${days} jours` : `effacée dans 1 jour`),
  soon: 'bientôt effacée',
  kept: (editions: number) => `gardée avec ${frozen(editions)}`,
  restore: 'Restaurer',
  restoreOne: (title: string) => `Restaurer « ${title} »`,
  gone: (title: string) => `« ${title} » n’est plus dans la corbeille.`,
  erase: 'Supprimer définitivement',
  eraseOne: (title: string) => `Supprimer définitivement « ${title} »`,
  question: (title: string) => `Supprimer définitivement « ${title} » ?`,
  means: (editions: number) =>
    editions > 0
      ? `L’infographie, ses versions et ${frozen(editions)} seront effacées. Personne ne pourra les retrouver.`
      : 'L’infographie et ses versions seront effacées. Personne ne pourra les retrouver.',
  cancel: 'Garder dans la corbeille',
  erased: (title: string) => `« ${title} » est supprimée définitivement.`,
  notErased: (title: string, cause: string) =>
    `« ${title} » n’a pas été supprimée définitivement : ${cause}.`,
  nowFrozen: (title: string) =>
    `« ${title} » a des éditions figées, faites depuis l’affichage de cette liste. Rien n’a été supprimé : relisez la ligne, puis recommencez.`,
  more: 'Afficher la suite',
} as const;
