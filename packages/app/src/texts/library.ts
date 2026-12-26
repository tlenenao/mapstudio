export const libraryTexts = {
  title: 'Bibliothèque',
  format: 'Format',
  create: 'Nouvelle infographie',
  // With nothing on it, in the format chosen beside.
  blank: 'Page vide',
  creating: 'Création en cours…',
  manage: {
    indicators: 'Gérer les sujets et les indicateurs',
    policies: 'Gérer les politiques des couches',
    all: 'Gérer les sujets, les indicateurs et les politiques',
  },
  tabs: 'Infographies',
  mine: 'Mes infographies',
  shared: 'Partagées avec moi',
  search: 'Rechercher un titre',
  found: (count: number, hasMore: boolean) =>
    count === 0
      ? 'Aucun titre ne correspond à cette recherche.'
      : `${count} ${count > 1 ? 'infographies trouvées' : 'infographie trouvée'}${hasMore ? ', et d’autres à afficher' : ''}.`,
  empty:
    'Aucune infographie pour l’instant. Créez la première avec « Nouvelle infographie », ou partez d’un modèle rempli avec « Voir un exemple ».',
  examples: {
    see: 'Voir un exemple',
    list: 'Exemples',
    help: 'Données imaginaires. Choisir un exemple en crée une copie à vous, que vous pouvez modifier.',
    notLoaded: 'L’exemple n’a pas pu être chargé. Rechargez la page, puis réessayez.',
  },
  emptyShared:
    'Personne n’a encore partagé d’infographie avec vous. Pour partager, l’auteur choisit « Partager » dans sa bibliothèque, puis un groupe du Portal dont vous faites partie.',
  changed: (at: string) => `modifiée ${at}`,
  by: (owner: string) => `de ${owner}`,
  isShared: 'partagée',
  readOnly: 'lecture seule',
  more: 'Afficher la suite',
  copy: 'Dupliquer',
  copyOne: (title: string) => `Dupliquer « ${title} »`,
  copying: 'Copie en cours…',
  share: 'Partager',
  shareOne: (title: string) => `Partager « ${title} »`,
  opening: 'Ouverture…',
  remove: 'Supprimer',
  removeOne: (title: string) => `Supprimer « ${title} »`,
  removed: (title: string) => `« ${title} » : déplacée dans la corbeille.`,
  undo: 'Annuler',
  restored: (title: string) => `« ${title} » est de nouveau dans votre bibliothèque.`,
  retry: 'Réessayer',
  untitled: 'Sans titre',
  notLoaded: (cause: string) => `La bibliothèque n’a pas pu être lue : ${cause}.`,
  notRemoved: (title: string, cause: string) => `« ${title} » n’a pas été supprimée : ${cause}.`,
  notRestored: (title: string, cause: string) => `« ${title} » est restée dans la corbeille : ${cause}.`,
  notCreated: (cause: string) => `L’infographie n’a pas été créée : ${cause}.`,
  notShared: 'Le partage n’a pas pu s’ouvrir. Rechargez la page, puis réessayez.',
  notCopied: (cause: string) => `La copie n’a pas été créée : ${cause}.`,
  noRoom: 'vous n’avez plus de place pour ses images',
  perhapsCreated:
    'MapStudio n’a pas confirmé la création : l’infographie existe peut-être déjà. Regardez la liste avant de recommencer.',
} as const;
