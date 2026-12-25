import type { ReadDetail, ReadFailure } from '../import/cells.ts';

const many = (count: number, one: string, more: string) => (count > 1 ? `${count} ${more}` : one);

// Of the tables typed on the page. On demand, with them.
export const importTexts = {
  title: 'Ajouter un tableau',
  titleEdit: 'Modifier le tableau',
  close: 'Fermer',
  cancel: 'Annuler',
  back: 'Choisir un autre fichier',
  choose: 'Choisir un fichier',
  kinds: 'Classeur Excel (.xlsx) ou fichier CSV. Vous pouvez aussi coller des cellules copiées d’un tableur.',
  empty: 'Tableau vide',
  reading: 'Lecture du fichier…',
  known: 'Tableaux de cette page',
  size: (rows: number, columns: number) =>
    `${many(rows, `${rows} ligne`, 'lignes')}, ${many(columns, `${columns} colonne`, 'colonnes')}`,
  use: 'Utiliser',
  useOne: (name: string) => `Utiliser ${name}`,
  remove: 'Supprimer',
  removeOne: (name: string) => `Supprimer ${name}`,
  isUsed: 'Un bloc l’utilise.',
  tooMany: 'Cette page a déjà dix tableaux. Supprimez-en un pour en ajouter un autre.',
  tooLong: 'Ce tableau contient trop de texte. Retirez des colonnes ou raccourcissez les cellules.',
  used: (share: number) => `Place utilisée par les tableaux de la page : ${share}\u202f%.`,
  sheet: 'Feuille',
  hasHeader: 'La première ligne contient les noms des colonnes',
  notices: {
    header: 'MapStudio a deviné la ligne des noms. Vérifiez-la.',
    encoding: 'MapStudio a deviné l’encodage du fichier. Vérifiez les accents.',
    cut: (rows: number, columns: number) =>
      `Un tableau a 500 lignes et 20 colonnes au plus. Laissées de côté : ${importTexts.size(rows, columns)}.`,
    ambiguous: (names: string) =>
      `Vérifiez les nombres de ces colonnes, qui peuvent se lire de deux façons : ${names}.`,
    unreadable: (count: number) =>
      many(count, 'Une cellule n’a pas pu être lue.', 'cellules n’ont pas pu être lues.'),
    hidden: 'Des lignes ou des colonnes masquées dans le classeur sont dans ce tableau.',
    time: 'Des heures ont été laissées de côté : seule la date est gardée.',
    duration: 'Des durées sont en jours, comme dans le classeur.',
    shortened: (count: number) =>
      many(count, 'Une cellule a été coupée à 500 caractères.', 'cellules ont été coupées à 500 caractères.'),
    leftOut: (count: number) => `Feuilles non lues : ${count}.`,
  },
  name: 'Nom du tableau',
  untitled: 'Tableau',
  source: 'Source',
  sourceHint: 'D’où viennent ces données.',
  date: 'Date des données',
  form: 'Afficher comme',
  forms: { table: 'Tableau', bar: 'Barres', line: 'Courbe', donut: 'Anneau', kpi: 'Chiffre clé' },
  add: 'Ajouter le tableau',
  missing: (what: readonly string[]) => `Il manque : ${what.join(', ')}.`,
  missingOnes: {
    source: 'la source',
    date: 'la date des données',
    name: 'le nom du tableau',
    columns: 'une deuxième colonne',
    rows: 'au moins une ligne remplie',
  },
  required: 'Ce champ est obligatoire.',
  notAdded: 'La page serait trop lourde avec ce tableau. Retirez des lignes ou des colonnes.',
  grid: 'Cellules du tableau',
  rank: 'Ligne',
  gridHint:
    'Flèches pour se déplacer, Entrée pour écrire dans une cellule, Tab pour passer à la suivante, Suppr pour la vider. Ctrl+V colle un bloc de cellules.',
  cell: (column: string, row: number) => `${column}, ligne ${row}`,
  notNumber: 'Écrivez un nombre, par exemple 1 234,5.',
  tooLongCell: 'Une cellule a 500 caractères au plus.',
  pasted: (count: number) => many(count, 'Une cellule collée.', 'cellules collées.'),
  pastedLess: (count: number) =>
    many(
      count,
      'Une cellule n’est pas un nombre, et reste vide.',
      'cellules ne sont pas des nombres, et restent vides.',
    ),
  pastedCut: 'Ce qui dépasse 500 lignes ou 20 colonnes n’a pas été collé.',
  column: (name: string) => `Colonne « ${name} »`,
  columnName: 'Nom de la colonne',
  newColumn: (rank: number) => `Colonne ${rank}`,
  kind: 'Contenu',
  kindOf: { text: 'Texte', number: 'Nombres' },
  notNumbers: 'Certaines cellules ne sont pas des nombres : cette colonne reste du texte.',
  usedValue: 'Un bloc lit des nombres dans cette colonne.',
  addRow: 'Ajouter une ligne',
  removeRow: (row: number) => `Supprimer la ligne ${row}`,
  addColumn: 'Ajouter une colonne',
  removeColumn: 'Supprimer la colonne',
  usedColumn: (count: number) =>
    many(
      count,
      'Un bloc lit cette colonne. Par quelle autre la remplacer ?',
      'blocs lisent cette colonne. Par quelle autre la remplacer ?',
    ),
  replaceBy: 'Remplacer par',
  replace: 'Remplacer et supprimer',
  noReplacement:
    'Un bloc lit cette colonne, et aucune autre ne peut la remplacer. Changez d’abord ce bloc, ou retirez-le.',
  settings: {
    label: 'Noms',
    value: 'Valeurs',
    previous: 'Valeurs de la période précédente',
    columns: 'Colonnes affichées',
    none: 'Aucune',
    texts: 'Une colonne de texte ne peut pas être dessinée : elle ne peut pas être choisie ici.',
    typed: 'Donnée saisie : elle ne change que si vous la modifiez.',
  },
  actions: {
    cell: 'modifier une cellule',
    paste: 'coller des cellules',
    row: 'changer les lignes',
    column: 'changer les colonnes',
    about: 'modifier le tableau',
    remove: 'supprimer un tableau',
  },
  failures: {
    'too-large':
      'Ce fichier est trop grand. Gardez seulement les lignes et les colonnes utiles, puis réessayez.',
    'not-a-table': 'Ce fichier n’est pas un tableau. Choisissez un classeur .xlsx ou un fichier CSV.',
    encrypted:
      'Ce classeur est protégé par un mot de passe. Enregistrez-le sans mot de passe, puis réessayez.',
    'old-excel': 'Ce format Excel est trop ancien. Enregistrez le classeur en .xlsx, puis réessayez.',
    damaged: 'Ce fichier est abîmé. Ouvrez-le dans un tableur, enregistrez-le de nouveau, puis réessayez.',
    empty: 'Il n’y a aucune donnée ici.',
    unreadable: 'Le fichier ne peut plus être lu : il a été déplacé ou modifié. Choisissez-le de nouveau.',
    unavailable: 'La lecture des fichiers n’a pas pu être chargée. Réessayez.',
  } satisfies Record<ReadFailure, string>,
  details: {
    quote: 'Un guillemet de ce fichier n’est jamais fermé. Corrigez-le dans un tableur, puis réessayez.',
    cell: 'Une cellule de ce fichier contient trop de texte. Raccourcissez-la, puis réessayez.',
  } as Partial<Record<ReadDetail, string>>,
};
