import type { PolicyProblem } from '@mapstudio/core';

/** The library of styles, in the settings of a map: loaded on demand, with it. */
export const libraryTexts = {
  mine: 'Mes styles',
  noneOfMine: 'Vous n’avez enregistré aucun style pour cette couche.',
  shared: 'Partagés avec moi',
  noneShared: 'Personne n’a partagé de style avec vos groupes pour cette couche.',
  notLoaded: (cause: string) => `Les styles enregistrés n’ont pas pu être lus : ${cause}.`,
  retry: 'Réessayer',
  version: (version: number) => `Version ${version}`,
  by: (owner: string, note: string) => `Partagé par ${owner}. ${note}`,
  newer: (name: string, version: number) =>
    `Nouvelle version : « ${name} », version ${version}. Votre carte garde l’ancienne tant que vous ne changez rien.`,
  takeNewer: 'Appliquer la nouvelle version',
  obstacles: {
    field: 'Ne s’applique pas : la couche n’a plus un champ de ce style.',
    geometry:
      'Ne s’applique pas : ce style est fait pour une autre forme (points, lignes ou zones) que celle de la couche.',
    type: 'Ne s’applique pas : la politique de la couche ne permet pas ce type de style.',
    palette: 'Ne s’applique pas : ses couleurs ne sont pas permises pour cette couche.',
    size: 'Ne s’applique pas : la taille de ses symboles n’est pas permise pour cette couche.',
    label: 'Ne s’applique pas : ses étiquettes ne sont pas permises pour cette couche.',
    expert: 'Ne s’applique pas : un rendu écrit à la main n’est pas permis pour cette couche.',
  } satisfies Partial<Record<PolicyProblem['kind'] | 'field' | 'geometry', string>>,
  otherObstacle: 'Ne s’applique pas : une règle de MapStudio protège cette couche.',
  retire: 'Retirer',
  retireOne: (name: string) => `Retirer « ${name} »`,
  retireText: (name: string) =>
    `Retirer « ${name} » de la bibliothèque ? Personne ne pourra plus le choisir. Les cartes qui l’utilisent ne changent pas.`,
  retired: (name: string) => `Style retiré : ${name}`,
  save: {
    open: 'Enregistrer ce style',
    noStyle: 'Choisissez un style pour cette couche : vous pourrez alors l’enregistrer.',
    as: 'Enregistrer',
    asNew: 'Un nouveau style',
    asVersion: (name: string) => `Une nouvelle version de « ${name} »`,
    name: 'Nom du style',
    groups: 'Partager avec mes groupes',
    groupsHelp: 'Sans groupe, vous êtes la seule personne à voir ce style.',
    noGroups: 'Vous n’êtes membre d’aucun groupe du Portal.',
    groupsNotLoaded: 'Vos groupes n’ont pas pu être lus : le partage ne change pas.',
    untitled: 'Groupe sans nom',
    tooManyGroups: '20 groupes au plus.',
    noName: 'Écrivez un nom, de 120 caractères au plus.',
    confirm: 'Enregistrer',
    cancel: 'Annuler',
    saving: 'Enregistrement…',
    saved: (name: string) => `Style enregistré : ${name}`,
    notSaved: (cause: string) => `Le style n’a pas été enregistré : ${cause}. Vous pouvez recommencer.`,
    unfit: 'Ce style est trop grand pour être enregistré. Réduisez le nombre de classes ou de catégories.',
  },
  changed: 'Ce style a changé entre-temps. La liste est à jour : regardez-la, puis recommencez.',
  notRetired: (cause: string) => `Le style n’a pas été retiré : ${cause}.`,
  export: 'Exporter le style',
  exportHelp: 'Un fichier JSON pour un autre outil ArcGIS, sans l’adresse de la couche.',
  step: 'appliquer un style de la bibliothèque',
};
/** Why a layer cannot take a style. */
export const obstacleText = (kind: string): string =>
  Object.hasOwn(libraryTexts.obstacles, kind)
    ? libraryTexts.obstacles[kind as keyof typeof libraryTexts.obstacles]
    : libraryTexts.otherObstacle;
