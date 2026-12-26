const sorts = {
  subject: {
    tab: 'Sujets',
    create: 'Créer un sujet',
    empty:
      'Aucun sujet pour l’instant. Commencez par en créer un : chaque indicateur se range dans un sujet.',
    creating: 'Nouveau sujet',
  },
  indicator: {
    tab: 'Indicateurs',
    create: 'Créer un indicateur',
    empty: 'Aucun indicateur pour l’instant.',
    creating: 'Nouvel indicateur',
  },
  skin: {
    tab: 'Habillages',
    create: 'Créer un habillage',
    empty: 'Aucun habillage de l’organisation pour l’instant. Ceux de MapStudio restent proposés.',
    creating: 'Nouvel habillage',
  },
  'layer-policy': {
    tab: 'Politiques des couches',
    create: 'Créer une politique',
    empty:
      'Aucune politique pour l’instant : chaque couche accepte tous les styles, sauf celles dont un indicateur masque les petits nombres.',
    creating: 'Nouvelle politique',
  },
};
const list = (names: readonly string[]) => names.join(', ');

/** Of the management screen only: the library does not load them. */
export const texts = {
  title: 'Gestion du catalogue',
  home: 'Revenir à la bibliothèque',
  tabs: 'Parties du catalogue',
  noProjection:
    'Aucune projection n’est choisie pour les cartes schématiques : chacune garde celle de sa couche. La personne qui installe MapStudio peut en choisir une dans les réglages du déploiement.',
  noAccess: {
    title: 'Vous n’avez pas accès à cet écran',
    text: 'Il sert à publier les sujets, les indicateurs, les habillages et les politiques des couches. Demandez ce droit à la personne qui gère MapStudio.',
  },
  sorts,
  charter: { create: 'Écrire la charte de l’organisation', name: 'Charte de l’organisation' },
  operations: {
    tab: 'Exploitation',
    notLoaded: 'Cet onglet n’a pas pu être chargé. Rechargez la page si l’erreur persiste.',
  },
  // Beside the catalogue: each one is loaded when it is opened.
  screens: { transfer: 'Transfert', audit: 'Journal' },
  noScreen: 'Cet écran n’a pas pu s’ouvrir. Rechargez la page.',
  retry: 'Réessayer',
  cancel: 'Annuler',
  list: {
    notLoaded: (cause: string) => `La liste n’a pas pu être lue : ${cause}.`,
    details: (version: number, at: string) => `Version ${version}, publiée ${at}`,
    retired: 'Retiré',
    unreadable:
      'MapStudio ne peut pas lire cette version. « Réparer » ouvre un formulaire vide : le publier la remplace.',
    edit: 'Modifier',
    repair: 'Réparer',
    retire: 'Retirer',
    restore: 'Remettre',
    of: (action: string, name: string) => `${action} « ${name} »`,
    wasRetired: (name: string) =>
      `« ${name} » est retiré. Il ne sera plus proposé dans l’éditeur, une fois la page rechargée.`,
    wasRestored: (name: string) =>
      `« ${name} » est remis. Il sera de nouveau proposé dans l’éditeur, une fois la page rechargée.`,
    notRetired: (cause: string) => `Le changement n’a pas été confirmé : ${cause}.`,
    changed: (version: number) =>
      `Quelqu’un a publié la version ${version} entre-temps. La liste est à jour : regardez-la, puis recommencez.`,
    reload: 'Recharger la page',
  },
  form: {
    editing: (name: string) => `Modifier « ${name} »`,
    repairing: (id: string) => `Réparer « ${id} »`,
    optional: (label: string) => `${label} (facultatif)`,
    choose: 'Choisir…',
    nothing: 'Aucun choix pour l’instant',
    absent: (value: string) => `${value} (absent de la liste)`,
    remove: 'Enlever',
    rank: (item: string, rank: number) => `${item} ${rank}`,
    publish: (version: number) => `Publier la version ${version}`,
    publishing: 'Publication en cours…',
    close: 'Fermer sans publier',
    published: (name: string, version: number, changed: readonly string[] | null, retired: boolean) =>
      [
        `« ${name} » : version ${version} publiée.`,
        changed && `Champs changés : ${list(changed)}.`,
        retired
          ? 'Il est toujours retiré : utilisez « Remettre » pour le proposer de nouveau.'
          : 'Rechargez la page pour le retrouver dans l’éditeur.',
      ]
        .filter(Boolean)
        .join(' '),
    unchanged: (version: number) => `Rien n’a changé depuis la version ${version} : il n’y a rien à publier.`,
    notPublished: (cause: string) =>
      `La publication n’a pas été confirmée : ${cause}. Votre saisie est gardée. Vous pouvez recommencer : rien ne sera publié deux fois.`,
    refused: 'MapStudio a refusé la publication. Votre saisie est gardée.',
    incomplete: 'Rien n’est publié : corrigez les champs signalés.',
    forbidden:
      'Vous n’avez plus le droit de publier. Demandez-le à la personne qui gère MapStudio. Votre saisie est gardée.',
    restored: 'Votre saisie non publiée est reprise.',
    restoredLate: (from: number, last: number) =>
      `Votre saisie non publiée est reprise. Elle part de la version ${from}, et la version ${last} est publiée depuis.`,
    conflict: (version: number) =>
      `Quelqu’un a publié la version ${version} pendant votre saisie. Rien n’est perdu : choisissez.`,
    conflictOfOurs: (version: number) =>
      `La version ${version} est déjà publiée, sans doute par votre premier envoi, dont la réponse s’est perdue. Rien n’est perdu : choisissez.`,
    differences: (changed: readonly string[]) =>
      changed.length ? `Votre saisie en diffère par : ${list(changed)}.` : 'Votre saisie lui est identique.',
    reread: 'Voir la version publiée',
    keep: 'Garder ma saisie et remplacer',
    wasReread: (version: number) =>
      `Le formulaire contient la version ${version}. Votre saisie est mise de côté.`,
    wasKept: (version: number) => `Votre saisie est gardée. La publier remplacera la version ${version}.`,
    takeBack: 'Reprendre ma saisie',
    takenBack: 'Votre saisie est de nouveau dans le formulaire.',
    notLoaded: 'Le formulaire n’a pas pu être chargé. Rechargez la page : ce que vous avez saisi est gardé.',
    raisedThreshold:
      'Ce seuil s’appliquera aussi aux infographies existantes, dès leur prochaine ouverture. Les fichiers déjà exportés ne changent pas.',
    noSubject: 'Aucun sujet n’est proposé : publiez d’abord un sujet dans l’onglet « Sujets ».',
    subjectsNotLoaded: 'Les sujets n’ont pas pu être lus : écrivez l’identifiant du sujet, ou réessayez.',
  },
  history: {
    title: 'Versions publiées',
    version: 'Version',
    reading: 'Lecture…',
    changed: (version: number, names: readonly string[]) =>
      names.length
        ? `Changé depuis la version ${version} : ${list(names)}.`
        : `Rien n’a changé depuis la version ${version}.`,
    first: 'Aucune version précédente à comparer.',
    notCompared: 'La version précédente n’a pas pu être lue : elle n’est pas comparée.',
    notRead: 'Cette version n’a pas pu être lue.',
    revert: (version: number) => `Revenir à la version ${version}`,
    reverted: (version: number) =>
      `Le formulaire contient ce que disait la version ${version}. Rien n’est publié pour l’instant.`,
  },
  trial: {
    start: 'Essayer l’indicateur',
    again: 'Essayer de nouveau',
    why: 'Un essai calcule le total de la dernière période complète, avec vos propres droits. Il est demandé avant de publier. Vérifiez ensuite que le résultat est plausible.',
    running: 'Essai en cours…',
    notStarted: 'L’essai n’a pas été lancé : corrigez les champs signalés.',
    passed: (result: string) =>
      `Essai terminé. ${result} Les champs des zonages et des regroupements n’ont pas été essayés.`,
    failed: (problem: string) =>
      `L’essai a échoué. ${problem} Réessayez, corrigez l’indicateur, ou publiez-le quand même.`,
    publishAnyway: 'Publier quand même',
  },
  layer: {
    waiting: 'Indiquez l’adresse de la couche : ses champs seront proposés dans les listes.',
    reading: 'Lecture de la couche…',
    unnumbered:
      'Cette adresse ne se termine pas par le numéro d’une couche : ajoutez-le, ou écrivez les noms des champs.',
    ready: (count: number) =>
      `Couche lue : ${count} ${count > 1 ? 'champs proposés' : 'champ proposé'} dans les listes.`,
    failed: (problem: string) => `${problem} Écrivez les noms des champs, ou réessayez.`,
    types: { number: 'nombre', date: 'date', text: 'texte', other: 'autre' },
    field: (name: string, type: string) => `${name} (${type})`,
    touched: (count: number) =>
      count > 1
        ? `${count} autres indicateurs lisent cette couche : ils seront protégés aussi.`
        : 'Un autre indicateur lit cette couche : il sera protégé aussi.',
  },
  leave: {
    title: 'Quitter sans publier ?',
    text: 'Votre saisie n’est pas publiée. Si vous quittez ce formulaire, elle est perdue.',
    stay: 'Rester',
    leave: 'Quitter sans publier',
  },
  errors: {
    required: 'Remplissez ce champ.',
    number: 'Un nombre, par exemple 12 ou 0,5.',
    whole: 'Un nombre entier.',
    least: (limit: number) => `Indiquez ${limit} ou plus.`,
    above: (limit: number) => `Indiquez plus de ${limit}.`,
    most: (limit: number) => `Indiquez ${limit} ou moins.`,
    below: (limit: number) => `Indiquez moins de ${limit}.`,
    tooLong: (limit: number) => `${limit} caractères au plus.`,
    tooMany: (limit: number) => `Gardez-en ${limit} au plus.`,
    tooManyLines: (limit: number) => `${limit} lignes au plus.`,
    item: (value: string, problem: string) =>
      `« ${value.length > 40 ? `${value.slice(0, 40)}…` : value} » : ${problem}`,
    invalid: 'Cette réponse n’a pas la forme attendue.',
    unreadable:
      'Un texte ou un nombre ne peut pas être enregistré. Effacez ce que vous avez collé, puis recopiez-le.',
    taken: 'Cet identifiant est déjà pris. Choisissez-en un autre.',
    refused: 'MapStudio refuse cette réponse. Choisissez-en une autre.',
  },
} as const;
