import type { LeftOut, Step } from '../create/flow.ts';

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
  leftOut: {
    link: 'Le lien suivi n’a pas pu être lu : rien n’en est repris, ni la couche, ni le lieu, ni le filtre.',
    layer: 'La couche de votre carte n’a pas pu être reprise.',
    indicator: 'Aucun indicateur n’est publié pour cette couche.',
    place: 'Le lieu demandé par ce lien n’existe pas ici : toute l’étendue des données est prise.',
  } satisfies Record<LeftOut, string>,
  /** `name`: null while it is not known. */
  filterLeft: (entity: { name: string | null } | null) => {
    const place = entity?.name ? `« ${entity.name} »` : 'tout le lieu choisi';
    return `Le filtre de votre carte n’est pas repris : les chiffres portent sur ${entity ? place : 'toute l’étendue des données'}.`;
  },
  ofLayer: 'Ces sujets viennent de la couche de votre carte.',
  allSubjects: 'Voir tous les sujets',
  map: {
    title: 'Une carte ArcGIS',
    hint: 'Facultatif. Choisissez-la avant le sujet : les pages la montreront, sur le lieu choisi.',
    choose: 'Choisir une carte',
    other: 'Choisir une autre carte',
    remove: 'Retirer la carte',
    checking: 'Vérification de la carte…',
    // The pages come without waiting for it.
    late: 'Le Portal n’a pas encore montré votre carte. Voici les pages sans elle : choisissez-en une, attendez encore, ou réessayez.',
    take: 'Voir les pages avec cette carte',
    chosen: (title: string) => `Carte choisie : ${title || 'sans titre'}.`,
    refused: {
      protected:
        'Cette carte n’est pas reprise : elle montre une couche dont les petits nombres sont protégés. Choisissez-en une autre, ou continuez sans elle.',
      unknown:
        'Cette carte n’est pas reprise : MapStudio ne peut pas vérifier une de ses couches, qui montre peut-être des petits nombres protégés. Dans le Portal, retirez cette couche, ou choisissez une autre carte.',
      'too-large':
        'Cette carte n’est pas reprise : elle est trop grande pour être vérifiée. Dans le Portal, retirez-en des couches ou des dessins, ou choisissez une autre carte.',
      unread:
        'Cette carte n’est pas reprise : le Portal ne la donne pas. Réessayez, choisissez-en une autre, ou continuez sans elle.',
    },
  },
  notLoaded: 'Les points de départ n’ont pas pu être préparés.',
  preparing: 'Préparation en cours…',
  ready: (count: number) =>
    count > 1 ? `${count} points de départ sont prêts.` : 'Un point de départ est prêt.',
  nothing: 'Il n’y a rien à montrer pour ces choix. Essayez un autre lieu ou une autre période.',
  change: 'Changer le lieu ou la période',
  choose: 'Choisir',
  chooseOne: (name: string) => `Choisir « ${name} »`,
  missing: (cause: string) => `Non disponible : le chiffre principal n’a pas pu être lu. ${cause}`,
  missingOn: (pages: readonly number[], cause: string) =>
    `Non disponible : des données ${pages.length > 1 ? `des pages ${pages.slice(0, -1).join(', ')} et ${pages.at(-1)}` : `de la page ${pages[0]}`} n’ont pas pu être lues. ${cause}`,
  notDrawn: 'Cette page n’a pas pu être dessinée.',
  retry: 'Réessayer',
  retryOne: (name: string) => `Réessayer « ${name} »`,
  retryMap: (name: string) => `Réessayer la carte de « ${name} »`,
  creating: 'Création en cours…',
  perhapsCreated:
    'MapStudio n’a pas confirmé la création : l’infographie existe peut-être déjà. Regardez dans la bibliothèque avant de recommencer.',
};
