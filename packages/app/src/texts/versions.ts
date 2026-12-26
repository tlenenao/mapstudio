export const texts = {
  actions: 'Actions',
  saveModel: 'Enregistrer comme modèle…',
  panelNotLoaded: 'Cette fenêtre n’a pas pu être chargée. Vérifiez votre connexion, puis réessayez.',
  title: 'Versions',
  help: 'Une version garde la composition de la page et ses réglages, pour la revoir ou la rétablir. Les chiffres de vos données ne sont pas gardés : ils sont toujours recalculés avec les données du jour.',
  name: 'Nom de la version',
  create: 'Nommer cette version',
  noName: 'Donnez un nom à cette version.',
  tooLong: (max: number) => `${max} caractères au plus.`,
  list: 'Versions nommées',
  empty: 'Aucune version pour l’instant.',
  by: (author: string, at: string) => `par ${author}, ${at}`,
  compare: 'Comparer',
  compareOne: (name: string, at: string) => `Comparer la version « ${name} », ${at}`,
  restore: 'Rétablir',
  restoreOne: (name: string, at: string) => `Rétablir la version « ${name} », ${at}`,
  undo: 'Annuler',
  close: 'Fermer',
  back: 'Revenir à la liste',
  present: 'Page actuelle',
  old: (name: string, at: string) => `${name}, ${at}`,
  before: 'Avant restauration',
  working: 'En cours…',
  created: (name: string) => `La version « ${name} » est enregistrée.`,
  restored: (name: string) =>
    `La version « ${name} » est rétablie. La page d’avant est gardée sous le nom « Avant restauration ».`,
  undone: 'La restauration est annulée.',
  compared: (name: string) => `Comparaison avec la version « ${name} ».`,
  today:
    'Les deux pages sont calculées avec les données du jour. Les chiffres affichés à la date de la version ont pu être différents.',
  noMaps: 'Les cartes ne sont pas montrées dans la comparaison : seul leur cadre est à sa place.',
  goneSkin: (page: string) =>
    `« ${page} » : l’habillage de cette page n’est plus disponible. Elle est montrée avec l’habillage Éditorial.`,
  notDrawn: 'Cette page n’a pas pu être affichée.',
  locked:
    'Ouverte dans un autre onglet ou sur un autre appareil : rien n’a changé. Fermez cette fenêtre, puis choisissez « Reprendre ici » en haut de la page.',
  changed:
    'La page a été modifiée ailleurs : rien n’a changé ici. Fermez cette fenêtre et regardez la page avant de recommencer.',
  readOnly: 'Cette page est en lecture seule : rien n’a changé.',
  offline: {
    list: 'Les versions ne peuvent pas être lues hors ligne.',
    create: 'Impossible de nommer une version hors ligne. Vos modifications restent sur cet appareil.',
    restore:
      'La restauration n’a pas été confirmée : MapStudio ne répond pas. Regardez la page avant de recommencer.',
    compare: 'Impossible de comparer hors ligne.',
  },
  refused: {
    list: (cause: string) => `Les versions n’ont pas pu être lues : ${cause}.`,
    create: (cause: string) => `La version n’a pas été enregistrée : ${cause}.`,
    restore: (cause: string) => `La version n’a pas été rétablie : ${cause}.`,
    compare: (cause: string) => `La version n’a pas pu être lue : ${cause}.`,
  },
};
