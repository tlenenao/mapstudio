const named = (labels: readonly string[]) => labels.map((label) => `« ${label} »`).join(', ');
export const shareTexts = {
  title: (name: string) => `Partager « ${name} »`,
  meaning:
    'Chaque personne voit les données avec ses propres droits. Vos changements s’appliquent tout de suite.',
  fixed:
    'Attention : les textes que vous avez écrits ou figés et les tableaux saisis à la main montrent à ces groupes les chiffres que vous y avez mis.',
  with: 'Partagée avec',
  nobody: 'Personne d’autre que vous ne la voit.',
  rightOf: (group: string) => `Droit de « ${group} »`,
  read: 'Peut consulter',
  edit: 'Peut modifier',
  withdraw: 'Retirer',
  withdrawOne: (group: string) => `Retirer « ${group} »`,
  add: 'Ajouter un groupe',
  search: 'Rechercher parmi vos groupes',
  addOne: (group: string) => `Ajouter « ${group} »`,
  addButton: 'Ajouter',
  none: 'Aucun de vos groupes ne correspond.',
  all: 'Tous vos groupes sont déjà dans la liste.',
  more: (count: number) => `Et ${count} autres groupes : écrivez leur nom pour les trouver.`,
  noGroup:
    'Vous n’êtes dans aucun groupe du Portal. Demandez à la personne qui gère le Portal de vous ajouter à un groupe.',
  left: 'Groupe que vous avez quitté',
  unread: 'Le Portal ne donne pas vos groupes pour l’instant. Fermez cette boîte, puis réessayez.',
  untitled: 'Groupe sans nom',
  now: (group: string, canEdit: boolean) =>
    `« ${group} » peut ${canEdit ? 'modifier' : 'consulter'} l’infographie.`,
  withdrawn: (group: string) => `« ${group} » n’a plus accès à l’infographie.`,
  undo: 'Annuler',
  close: 'Fermer',
  retry: 'Réessayer',
  lacking: (labels: readonly string[]) => `Ce groupe n’a pas accès à : ${named(labels)}.`,
  unverified: (labels: readonly string[]) => `Accès non vérifié pour : ${named(labels)}.`,
  checking: 'Vérification des accès aux données…',
  full: (max: number) => `Une infographie se partage avec ${max} groupes au plus. Retirez-en un d’abord.`,
  notChanged: (cause: string) => `Le partage n’a pas changé : ${cause}.`,
  unsure: 'MapStudio n’a pas confirmé ce changement : il est peut-être fait. Lecture du partage…',
  readAgain:
    'MapStudio n’a pas confirmé ce changement. La liste montre le partage tel qu’il est enregistré : vérifiez-la.',
  notReadAgain:
    'MapStudio n’a pas confirmé ce changement : il est peut-être fait. Fermez cette boîte, puis rouvrez-la pour voir le partage tel qu’il est.',
  refused: 'vous ne faites plus partie de ce groupe',
  notRead: (cause: string) => `Le partage n’a pas pu être lu : ${cause}.`,
} as const;
