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
  min: 'Plus petite valeur d’un champ',
  max: 'Plus grande valeur d’un champ',
  stddev: 'Écart type (échantillon) d’un champ',
};
const measured = {
  label: 'Champ à calculer',
  help: 'Un champ de nombres, sauf pour compter les valeurs différentes.',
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
  'dimensions.*.values': {
    label: 'Toutes les valeurs du regroupement',
    help: 'Seulement si les petits effectifs sont protégés et que ce regroupement n’est pas un zonage. Dans l’ordre : deux valeurs qui se suivent peuvent être montrées ensemble.',
    item: 'Valeur',
    add: 'Ajouter une valeur',
    invalid: 'Deux valeurs ont le même code, ou il y en a plus de 50.',
  },
  'dimensions.*.values.*.code': { label: 'Valeur dans la couche', invalid: 'De 1 à 200 caractères.' },
  'dimensions.*.values.*.label': { label: 'Nom affiché', invalid: 'De 1 à 120 caractères.' },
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
    none: 'Aucune protection : tous les chiffres sont montrés, même 1 ou 2',
    some: 'Protéger les effectifs inférieurs à …',
    inner: 'Seuil',
    amount:
      'De 3 à 1000. Avec 5, un groupe de 1 à 4 cas est montré avec ses voisins. Une page n’a alors qu’une période et un regroupement, sans second regroupement ni référence. Le seuil vaut pour tous les indicateurs de la couche, et une version suivante ne peut pas le baisser. Donnez le même seuil aux vues d’une même source, et aux autres couches qui contiennent les mêmes données : l’application ne peut pas savoir qu’elles montrent les mêmes lignes.',
  },
};

/** Of the fields of the forms, which load on demand. */
export const labels = { subject, indicator };
