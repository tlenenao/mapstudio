import type { Step } from '../create/flow.ts';

/** The way to a new infographic: loaded with it. */
export const createTexts = {
  way: 'Étapes',
  library: 'Bibliothèque',
  titles: {
    subject: 'Ce que vous voulez montrer',
    place: 'Où et quand',
    format: 'Sur quel support',
    variant: 'Choisissez un point de départ',
  } satisfies Record<Step, string>,
  short: {
    subject: 'Sujet',
    place: 'Lieu et période',
    format: 'Support',
    variant: 'Point de départ',
  } satisfies Record<Step, string>,
  hints: {
    subject: 'Un sujet rassemble des chiffres qui vont ensemble.',
    place: 'Tout est déjà rempli. Changez ce que vous voulez, ou continuez.',
    format: 'La mise en page s’adapte au support. Vous pourrez en changer plus tard.',
    variant: 'Chaque page raconte les mêmes données à sa façon. Tout reste modifiable ensuite.',
  } satisfies Record<Step, string>,
  next: 'Suivant',
  noSubject:
    'Aucun sujet n’est encore proposé ici. Vous pouvez partir d’une page vide, depuis la bibliothèque.',
  toLibrary: 'Aller à la bibliothèque',
  where: 'Où',
  when: 'Quand',
  period: 'Période',
  lastMonths: 'Les 12 derniers mois',
  everywhere: 'Sans choix, toute l’étendue des données est prise.',
  unknownPlace: 'Le lieu demandé par ce lien n’existe pas ici : toute l’étendue des données est prise.',
  notLoaded: 'Les points de départ n’ont pas pu être préparés.',
  preparing: 'Préparation en cours…',
  ready: (count: number) =>
    count > 1 ? `${count} points de départ sont prêts.` : 'Un point de départ est prêt.',
  nothing: 'Il n’y a rien à montrer pour ces choix. Essayez un autre lieu ou une autre période.',
  change: 'Changer le lieu ou la période',
  choose: 'Choisir',
  chooseOne: (name: string) => `Choisir « ${name} »`,
  missing: (cause: string) => `Non disponible : le chiffre principal n’a pas pu être lu. ${cause}`,
  notDrawn: 'Cette page n’a pas pu être dessinée.',
  retry: 'Réessayer',
  retryOne: (name: string) => `Réessayer « ${name} »`,
  creating: 'Création en cours…',
  perhapsCreated:
    'MapStudio n’a pas confirmé la création : l’infographie existe peut-être déjà. Regardez dans la bibliothèque avant de recommencer.',
};
