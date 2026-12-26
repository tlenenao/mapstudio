import type { KeptText, ModelAsk, ModelSummary } from '@mapstudio/core';

const list = (names: readonly string[]) => names.map((name) => `« ${name} »`).join(', ');
const scopes: Record<ModelSummary['scope'], string> = {
  personal: 'Pour vous seulement',
  group: 'Partagé avec un groupe',
  organisation: 'Pour toute l’organisation',
};

/** Loaded with the screens of the models. */
export const modelTexts = {
  retry: 'Réessayer',
  // The list, in the creation.
  start: 'Partir d’un modèle',
  startHint: 'Un modèle garde la mise en page, jamais les chiffres : la page montre les vôtres.',
  notListed: 'Les modèles n’ont pas pu être lus.',
  scopes,
  remove: 'Supprimer',
  removeOne: (name: string) => `Supprimer « ${name} »`,
  removed: (name: string) => `Le modèle « ${name} » est supprimé.`,
  notRemoved: (name: string, cause: string) => `Le modèle « ${name} » n’a pas été supprimé : ${cause}.`,
  restored: (name: string) => `Le modèle « ${name} » est de retour.`,
  notRestored: (name: string, cause: string) => `Le modèle « ${name} » n’est pas revenu : ${cause}.`,
  undo: 'Annuler',

  // One page from a model.
  library: 'Bibliothèque',
  ready: 'Tout est déjà rempli. Changez ce que vous voulez, ou créez la page tout de suite.',
  nothing: 'Rien à remplir : la page est prête à être créée.',
  gone: 'Ce modèle n’existe plus, ou il ne vous est pas ouvert.',
  notRead: (cause: string) => `Le modèle n’a pas pu être lu : ${cause}.`,
  otherStart: 'Choisir un sujet',
  changed: 'Ce modèle vient de changer. Voici sa dernière version : vérifiez, puis créez la page.',
  checking: 'Vérification des données…',
  where: 'Où',
  everywhere: 'Sans choix, toute l’étendue des données est prise.',
  when: 'Quand',
  period: 'Période',
  lastMonths: 'Les 12 derniers mois',
  ofModel: 'Celle du modèle',
  data: 'Données',
  missing:
    'Des données de ce modèle ne vous sont pas ouvertes, ou n’existent plus. Voici de quoi les remplacer.',
  insteadOf: (name: string) => `À la place de « ${name} »`,
  dataOf: (name: string) => `Données de « ${name} »`,
  unknown: 'donnée inconnue',
  withdraw: 'Retirer ces blocs',
  concerns: (names: readonly string[]) =>
    `${names.length > 1 ? 'Blocs concernés' : 'Bloc concerné'} : ${list(names)}.`,
  protected: (names: readonly string[]) =>
    `Avec ces choix, un seuil de protection empêche de montrer ${list(names)}. La page dira pourquoi.`,
  create: 'Créer',
  creating: 'Création en cours…',
  refusedMap: 'Une carte de ce modèle ne respecte pas les règles de protection : la page n’a pas été créée.',

  // The panel that saves one.
  title: 'Enregistrer comme modèle',
  help: 'Un modèle garde la mise en page et les réglages. Il ne garde aucun chiffre et n’ouvre aucune donnée : chaque personne voit les siennes.',
  reading: 'Lecture de la page…',
  notOpened: 'La page n’a pas pu être lue. Réessayez dans un instant.',
  notSaved: 'La page n’est pas enregistrée : le modèle en a besoin. Enregistrez-la, puis réessayez.',
  close: 'Fermer',
  save: 'Enregistrer',
  saving: 'Enregistrement en cours…',
  model: 'Modèle',
  newOne: 'Nouveau modèle',
  name: 'Nom',
  noName: 'Donnez un nom au modèle.',
  longName: (max: number) => `${max} caractères au plus.`,
  description: 'Description',
  asks: 'Ce que le modèle demandera',
  ask: {
    entity: 'Le lieu',
    period: 'La période',
    layers: 'Les données à montrer',
  } satisfies Record<ModelAsk, string>,
  askHint: 'Ce qui n’est pas demandé reste comme sur cette page.',
  kept: 'Textes gardés tels quels',
  keptHint: 'Tout le monde les lira. Pour en retirer un, changez-le d’abord sur la page.',
  nothingKept: 'Aucun texte écrit à la main n’est gardé.',
  dropped: 'Textes retirés',
  droppedHint: 'Ils contiennent un chiffre, ou parlent de vos données. Ils restent sur votre page.',
  alert: {
    figure: 'contient un chiffre',
    name: 'contient le nom du lieu',
  } satisfies Record<NonNullable<KeptText['alert']>, string>,
  noCode: 'Le code QR ne sera pas gardé : il mène à une seule adresse.',
  scope: 'Qui peut s’en servir',
  me: 'Moi seulement',
  group: (name: string) => `Le groupe « ${name || 'sans nom'} »`,
  sameGroup: 'Le même groupe',
  organisation: 'Toute l’organisation',
  forAll: 'Ce modèle est celui de toute l’organisation : la nouvelle version sera donnée à tout le monde.',
  noGroups: 'Le Portal ne donne pas vos groupes pour l’instant.',
  judging: 'Vérification de la page…',
  notJudged: 'La page n’a pas pu être vérifiée : le modèle ne peut pas être donné à toute l’organisation.',
  blocking: (names: readonly string[]) =>
    `Ce modèle ne peut pas être donné à toute l’organisation. À corriger d’abord sur la page : ${list(names)}.`,
  rules: {
    'text-outside': 'texte trop long pour sa place',
    overlap: 'bloc posé sur un autre',
    'safe-zone': 'texte hors de la page',
  } as Partial<Record<string, string>>,
  wholePage: 'la page',
  saved: (name: string, version: number) => `« ${name} » est enregistré, version ${version}.`,
  notDone: (cause: string) => `Le modèle n’a pas été enregistré : ${cause}.`,
  perhaps:
    'MapStudio n’a pas confirmé l’enregistrement : le modèle existe peut-être déjà. Regardez dans « Nouvelle infographie » avant de recommencer.',
  onlySaved: (cause: string) =>
    `Le modèle est enregistré, mais pour vous seulement : le partage n’a pas été fait (${cause}).`,
  notShared: (cause: string) => `Le partage n’a pas été changé : ${cause}. Rien n’a été enregistré.`,
  pageChanged: 'La page a changé entre-temps. Vérifiez les textes, puis enregistrez.',
  hiddenImage: (name: string) =>
    `L’image « ${name} » n’appartient pas à cette page. Remplacez-la sur la page, puis réessayez.`,

  // In the editor.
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
