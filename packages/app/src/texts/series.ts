import type { SeriesItem, SeriesState } from '@mapstudio/core';

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

// Of one page only: the others go on. The reasons that stop the whole job are told by it.
const failures: Partial<Record<NonNullable<SeriesItem['failure']>, string>> = {
  'no-data': 'Les données ne contenaient rien sur cette entité. Relancez-la si elles ont été complétées.',
  source: 'Ses données n’ont pas pu être lues. Relancez-la.',
  render: 'Elle n’a pas pu être mise en page. Relancez-la.',
  page: 'Elle est incomplète. Vérifiez l’infographie d’origine, puis refaites une série.',
  'too-many-rows':
    'Une couche a trop de lignes pour cette entité. Limitez la période, puis refaites une série.',
};
const states: Record<SeriesState, string> = {
  waiting: 'Pas encore faite',
  stopped: 'Arrêtée avant cette page',
  // Of that moment only: the maps are not checked, and its author may have changed it since.
  ready: 'Prête à la création',
  review: 'À revoir',
  failed: 'Non faite',
};

export const seriesTexts = {
  launch: {
    title: 'Créer une série',
    help: 'Une série décline cette infographie pour chaque entité choisie, avec ses propres chiffres. Chacune devient une infographie à vous, que vous pouvez modifier.',
    working: 'Lecture de l’infographie…',
    count: (chosen: number, most: number) =>
      `${plural(chosen, 'entité choisie', 'entités choisies')} sur ${most} au plus.`,
    tooMany: (most: number) =>
      `Choisissez ${most} entités au plus. Retirez-en une pour en choisir une autre.`,
    chosen: (count: number) => `${plural(count, 'infographie sera créée', 'infographies seront créées')}.`,
    maps: 'Les vignettes de la planche ne montrent pas les cartes : ouvrez une infographie pour voir les siennes.',
    next: 'Continuer',
    close: 'Fermer',
    again: 'Réessayer',
    notSaved: 'L’infographie n’est pas enregistrée : la série en a besoin. Enregistrez-la, puis réessayez.',
    nothing: 'Choisissez au moins une entité.',
    protected:
      'Ces données ont un seuil de protection : elles ne peuvent pas être déclinées en série. En comparant ses infographies, on retrouverait les petits nombres masqués.',
    noZoning: 'Les indicateurs de cette infographie ne se répartissent dans aucun zonage.',
    noOutlines: (zoning: string) =>
      `Les cartes doivent être cadrées sur chaque entité, et le zonage « ${zoning} » n’a pas de contours. Choisissez un autre zonage, ou retirez les cartes.`,
    notOwn: 'Seule la personne à qui appartient cette infographie peut en faire une série.',
  },
  board: {
    untitled: 'Sans titre',
    home: 'Bibliothèque',
    // `at`: the date alone.
    about: (at: string, days: number) =>
      `Série demandée ${at}. Cette planche est gardée ${days} jours ; ses infographies restent dans votre bibliothèque.`,
    grid: 'Infographies de la série',
    keys: 'Au clavier : les flèches passent d’une vignette à l’autre, Espace la choisit, Entrée l’ouvre.',
    maps: 'Les vignettes et les états datent de la création : les cartes n’y sont ni montrées ni vérifiées.',
    made: (done: number, total: number) =>
      `${done} sur ${total} ${total > 1 ? 'infographies faites' : 'infographie faite'}.`,
    states,
    gone: 'Supprimée ou transférée',
    goneHelp:
      'Si elle est dans votre corbeille, restaurez-la. Sinon, relancez-la : une nouvelle infographie sera créée.',
    changed: 'Modifiée depuis sa création',
    seen: 'Déjà regardée dans ce navigateur',
    named: (name: string, state: string) => `${name}, ${state.toLowerCase()}`,
    noPicture: 'Pas de vignette',
    pictureComing: 'Vignette en cours de lecture…',
    pictureUnread: 'Vignette non lue',
    failures,
    failed: 'Elle n’a pas été faite. Relancez-la.',
    otherEntity: 'Un texte écrit à la main nomme l’entité de l’infographie d’origine.',
    lostImage: 'Une image a disparu. Ouvrez l’infographie, puis remplacez-la.',
    otherProblem: 'Un bloc est à vérifier.',
    open: 'Ouvrir',
    openOne: (name: string) => `Ouvrir ${name}`,
    retry: 'Relancer',
    retryOne: (name: string) => `Relancer ${name}`,
    // One agreement for all of them.
    retryAll: (count: number) => `Relancer les ${count} manquantes`,
    // `reason`: a sentence.
    stopped: (count: number, reason: string) =>
      `Série arrêtée avant la fin : ${plural(count, 'page n’a pas été faite', 'pages n’ont pas été faites')}. ${reason}`,
    cancelled: 'Le travail a été annulé.',
    review: (count: number) => `À revoir seulement (${count})`,
    noneToReview: 'Aucune infographie n’est à revoir.',
    all: 'Tout choisir',
    none: 'Ne rien choisir',
    export: 'Exporter la sélection',
    exportHidden: (hidden: number) =>
      `Exporter la sélection, dont ${plural(hidden, 'cachée', 'cachées')} par le filtre`,
    opening: 'Ouverture de l’export…',
    chosen: (count: number) => plural(count, 'infographie choisie', 'infographies choisies'),
    notFound: 'Cette planche n’existe pas, n’existe plus, ou appartient à une autre personne.',
    notRead: (cause: string) => `La planche n’a pas pu être lue : ${cause}.`,
    again: 'Réessayer',
    notLoaded: 'L’export n’a pas pu être ouvert. Rechargez la page, puis réessayez.',
  },
  export: {
    title: 'Exporter la sélection en PDF',
    help: 'Un fichier PDF par infographie, l’un après l’autre. Gardez cette fenêtre ouverte jusqu’à la fin. Votre navigateur peut demander d’autoriser plusieurs téléchargements.',
    reading: 'Lecture de votre nombre d’exports…',
    notRead: 'Votre nombre d’exports n’a pas pu être lu. Réessayez dans un instant.',
    left: (left: number) => `Il vous reste ${plural(left, 'export', 'exports')} aujourd’hui.`,
    onlyFirst: (left: number, chosen: number) =>
      left > 1
        ? `Vous en avez choisi ${chosen} : les ${left} premières seront exportées.`
        : `Vous en avez choisi ${chosen} : seule la première sera exportée.`,
    noneLeft:
      'Il ne vous reste aucun export aujourd’hui. Revenez demain, ou prévenez la personne qui gère MapStudio.',
    start: (count: number) => `Exporter ${plural(count, 'fichier', 'fichiers')}`,
    stop: 'Arrêter',
    close: 'Fermer',
    running: (n: number, total: number, name: string) => `Export ${n} sur ${total} : ${name}`,
    progress: 'Avancement de l’export',
    preview: 'Infographie en cours d’export',
    results: 'Résultats',
    done: 'exportée',
    // Not even tried.
    notYet: 'pas encore exportée',
    kept: 'Celles qui manquent restent choisies : relancez l’export pour elles seules.',
    gone: 'elle a été supprimée ou transférée.',
    result: (name: string, said: string) => `${name} : ${said}`,
    ended: (done: number, total: number) =>
      `Terminé : ${done} sur ${total} ${total > 1 ? 'fichiers faits' : 'fichier fait'}.`,
    stopped: 'L’export s’est arrêté avant la fin.',
    notOpened: 'l’infographie n’a pas pu être ouverte. Ouvrez-la, puis exportez-la.',
    raised: 'un seuil de protection a été relevé. Regardez cette infographie avant de l’exporter.',
    tooLong: 'elle a mis plus de 3 minutes. Ouvrez-la, puis exportez-la.',
    ofBlock: (block: string, advice: string) => `« ${block} » : ${advice}`,
  },
};
