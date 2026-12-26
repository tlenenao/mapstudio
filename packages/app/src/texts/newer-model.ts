/** Over a page whose model has a new version. */
export const newerModelTexts = {
  newer: (name: string) => `Le modèle « ${name} » de cette page a une nouvelle version.`,
  newerHint: 'Ce que vous avez ajouté ou changé sur la page reste.',
  update: 'Mettre à jour',
  ignore: 'Ignorer',
  updating: 'Mise à jour en cours…',
  updated: 'La page suit maintenant la dernière version du modèle. « Annuler » revient en arrière.',
  notUpdated: (cause: string) => `La page n’a pas pu suivre le modèle : ${cause}.`,
  notIgnored: (cause: string) => `Ce choix n’a pas été enregistré : ${cause}.`,
  tooBig: 'La page n’a pas pu suivre le modèle : elle deviendrait trop grande.',
  step: 'Mise à jour du modèle',
};
