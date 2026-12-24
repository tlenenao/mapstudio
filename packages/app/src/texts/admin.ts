import type { Labels } from '../admin/fields.ts';

const layerUrl = {
  label: 'Adresse de la couche',
  help: 'Copiez-la depuis la page de la couche dans le Portal. Elle se termine par un numéro : …/MapServer/0 ou …/FeatureServer/0.',
  invalid:
    'Une adresse complète, qui commence par https:// ou http://, sans espace ni « ? », « # », « @ » ou « \\ ».',
};
const sourceLabel = {
  label: 'Nom de la source',
  help: 'Il est cité au bas des infographies, par exemple « Suivi des réparations ».',
};
const id = {
  label: 'Identifiant',
  help: 'Il est rempli à partir du nom. Il ne change plus après la première publication.',
  invalid:
    'Des lettres minuscules sans accent, des chiffres et des tirets, 64 caractères au plus. Le premier est une lettre ou un chiffre.',
};
const innerId = {
  ...id,
  help: 'Il est rempli à partir du nom. Ne le changez plus ensuite : les infographies s’en servent.',
};
const fieldName = 'Un nom de champ de la couche : des lettres sans accent, des chiffres et « _ ».';
const where = {
  label: 'Filtre',
  help: "Pour ne garder que certaines lignes de la couche, en SQL, par exemple : outcome = 'fixed'. Laissez vide pour tout garder. Si vous ne connaissez pas ce langage, demandez à la personne qui gère les données.",
  isLong: true,
};
const kinds = {
  count: 'Compter les lignes',
  sum: 'Additionner un champ',
  mean: 'Moyenne d’un champ',
  distinct: 'Compter les valeurs différentes d’un champ',
  percentile: 'Centile d’un champ',
};
const measured = {
  label: 'Champ à calculer',
  help: 'Pour une somme, une moyenne ou un centile, un champ de nombres.',
  invalid: fieldName,
};
const percentile = {
  label: 'Centile',
  help: 'Un nombre entre 0 et 1 : 0,5 pour la médiane, 0,9 pour le neuvième décile.',
};
const measureOf = (path: string, label: string, help: string): Labels => ({
  [path]: { label, help, inner: 'Calcul', options: kinds },
  [`${path}.field`]: measured,
  [`${path}.percentile`]: percentile,
  [`${path}.where`]: where,
});

const subject: Labels = {
  name: { label: 'Nom', help: 'Celui que l’on lit dans les listes, par exemple « Atelier de réparation ».' },
  id,
  description: {
    label: 'Description',
    help: 'Une ou deux phrases sur ce que ce sujet rassemble.',
    isLong: true,
  },
  icon: { label: 'Pictogramme' },
};
const indicator: Labels = {
  name: {
    label: 'Nom',
    help: 'Celui que l’on lit dans les listes et sur la page, par exemple « Réparations ».',
  },
  id,
  subject: {
    label: 'Sujet',
    help: 'Il range l’indicateur avec ceux qui parlent de la même chose.',
    invalid: 'L’identifiant d’un sujet : des lettres minuscules sans accent, des chiffres et des tirets.',
    isRequired: true,
  },
  definition: {
    label: 'Définition',
    help: 'Dites ce qui est compté, et ce qui ne l’est pas, pour une personne qui découvre le chiffre.',
    isLong: true,
  },
  keywords: {
    label: 'Mots-clés',
    help: 'Un par ligne : d’autres mots pour retrouver cet indicateur.',
    isLong: true,
  },
  icon: { label: 'Pictogramme' },
  source: { label: 'Données', help: 'La couche du Portal où l’indicateur est calculé.' },
  'source.layerUrl': layerUrl,
  'source.label': sourceLabel,
  measure: {
    label: 'Mesure',
    help: 'Ce que l’on calcule sur les lignes de la couche.',
    inner: 'Calcul',
    options: { ...kinds, rate: 'Diviser une mesure par une autre' },
  },
  'measure.field': measured,
  'measure.percentile': percentile,
  'measure.where': where,
  ...measureOf(
    'measure.numerator',
    'Ce que l’on divise',
    'Le haut de la fraction : les réparations ratées, par exemple.',
  ),
  ...measureOf(
    'measure.denominator',
    'Par quoi on divise',
    'Le bas de la fraction : toutes les réparations, par exemple.',
  ),
  'measure.per': {
    label: 'Multiplier le résultat par',
    help: '100 pour un pourcentage, 1000 pour un taux pour mille, 1 pour un simple rapport.',
  },
  where: { ...where, label: 'Filtre de l’indicateur', help: `S’applique à toute la mesure. ${where.help}` },
  date: {
    label: 'Date',
    help: 'Une date permet les périodes, les évolutions et les comparaisons.',
    none: 'Les données n’ont pas de date',
    some: 'Un champ de la couche donne la date',
  },
  'date.field': { label: 'Champ de la date', invalid: fieldName },
  'date.precision': {
    label: 'Ce que contient ce champ',
    options: { day: 'Une date, sans heure', instant: 'Une date et une heure' },
  },
  'date.finest': {
    label: 'Plus petite période utile',
    help: 'Les périodes plus courtes ne seront pas fiables.',
    options: { day: 'Le jour', month: 'Le mois', quarter: 'Le trimestre', year: 'L’année' },
  },
  entityFields: {
    label: 'Zonages',
    help: 'Pour chaque zonage, le champ de la couche qui contient le code de l’entité. Laissez « Aucun champ » si la couche ne le donne pas.',
    none: 'Aucun zonage n’est configuré dans MapStudio.',
    invalid: 'Trop de zonages : 100 au plus.',
  },
  'entityFields.*': { label: 'Champ du code', none: 'Aucun champ', invalid: fieldName },
  dimensions: {
    label: 'Regroupements',
    help: 'Les façons de détailler le chiffre, par exemple par type de panne.',
    item: 'Regroupement',
    add: 'Ajouter un regroupement',
    invalid: 'Deux regroupements ont le même identifiant : changez l’un des deux.',
  },
  'dimensions.*.name': { label: 'Nom du regroupement', help: 'Par exemple « Type de panne ».' },
  'dimensions.*.id': innerId,
  'dimensions.*.field': { label: 'Champ du regroupement', invalid: fieldName },
  'dimensions.*.labelField': {
    label: 'Champ des libellés',
    help: 'Si le premier champ contient des codes, celui qui contient leur nom.',
    none: 'Aucun, les valeurs se lisent telles quelles',
    invalid: fieldName,
  },
  'dimensions.*.zoning': {
    label: 'Zonage du regroupement',
    help: 'Si ses valeurs sont les entités d’un zonage.',
    none: 'Aucun',
    invalid: id.invalid,
  },
  references: {
    label: 'Valeurs de référence',
    help: 'Ce à quoi on pourra comparer le chiffre d’une entité.',
    item: 'Référence',
    add: 'Ajouter une référence',
    invalid: 'Deux références ont le même identifiant : changez l’un des deux.',
  },
  'references.*.label': { label: 'Nom de la référence', help: 'Par exemple « Ensemble des ateliers ».' },
  'references.*.id': innerId,
  'references.*.level': {
    label: 'Niveau de la référence',
    none: 'Toutes les données',
    invalid: id.invalid,
  },
  'references.*.source': {
    label: 'Données de la référence',
    none: 'La couche de l’indicateur',
    some: 'Une autre couche',
  },
  'references.*.source.layerUrl': layerUrl,
  'references.*.source.label': sourceLabel,
  unit: {
    label: 'Unité',
    help: 'Écrite après le chiffre : « % », « min ». Laissez vide pour un simple nombre.',
  },
  decimals: { label: 'Chiffres après la virgule', help: 'De 0 à 6.' },
  additivity: {
    label: 'Peut-on additionner les valeurs ?',
    help: 'Par exemple, celles de deux mois ou de deux zones.',
    options: {
      sum: 'Oui, comme un nombre de réparations',
      ratio: 'Non, c’est un taux ou une moyenne',
      none: 'Non, ni somme ni moyenne, comme un centile',
    },
  },
  direction: {
    label: 'Sens d’une hausse',
    options: {
      'up-is-good': 'Une bonne nouvelle',
      'down-is-good': 'Une mauvaise nouvelle',
      neutral: 'Ni l’une ni l’autre',
    },
  },
  sentence: {
    label: 'Phrases automatiques',
    help: 'Comment nommer l’indicateur au milieu d’une phrase.',
    none: 'Ne pas écrire de phrase',
    some: 'Écrire des phrases',
  },
  'sentence.subject': {
    label: 'Nom dans une phrase',
    help: 'Avec son article et sans majuscule : « les réparations ».',
  },
  'sentence.plural': { label: 'Ce nom est au pluriel' },
  updateEvery: {
    label: 'Mise à jour des données',
    none: 'Je ne sais pas',
    options: {
      day: 'Chaque jour',
      week: 'Chaque semaine',
      month: 'Chaque mois',
      quarter: 'Chaque trimestre',
      year: 'Chaque année',
    },
  },
  disclosureThreshold: {
    label: 'Protection des petits effectifs',
    help: 'Un très petit effectif peut permettre de reconnaître une personne. Si les lignes de la couche parlent de personnes, demandez à qui en est responsable quel seuil appliquer.',
    none: 'Aucun masquage : tous les chiffres sont montrés, même 1 ou 2',
    some: 'Masquer les effectifs inférieurs à …',
    inner: 'Seuil',
    amount: 'De 3 à 1000. Avec 5, les effectifs de 1 à 4 sont masqués ; zéro reste affiché.',
  },
};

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
};
const list = (names: readonly string[]) => names.join(', ');

/** Of the management screen only: the library does not load them. */
export const texts = {
  title: 'Gestion du catalogue',
  home: 'Revenir à la bibliothèque',
  tabs: 'Parties du catalogue',
  noAccess: {
    title: 'Vous n’avez pas accès à cet écran',
    text: 'Il sert à publier les sujets et les indicateurs. Demandez ce droit à la personne qui gère MapStudio.',
  },
  sorts,
  labels: { subject, indicator },
  // To remove once the infographics read the exact version of their indicators.
  losesFigures:
    'Attention : pour l’instant, publier une nouvelle version d’un indicateur, ou le retirer, fait perdre leurs chiffres aux infographies qui utilisent la version précédente.',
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
