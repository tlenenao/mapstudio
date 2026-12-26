const every = {
  month: 'tous les mois',
  quarter: 'tous les trimestres',
  'half-year': 'tous les semestres',
  year: 'tous les ans',
} as const;

export const refreshTexts = {
  title: 'Actualiser',
  home: 'Bibliothèque',
  intro: 'Rien n’est enregistré avant votre accord.',
  none: 'Rien à actualiser pour le moment.',
  untitled: 'Sans titre',
  /** The link of the library. Without any due: those whose period is fixed. */
  link: (due: number) => (due > 0 ? `${due} à actualiser` : 'Actualisations à régler'),
  retry: 'Réessayer',
  notListed: (cause: string) => `La liste n’a pas pu être lue : ${cause}.`,
  notRead: (cause: string) => `L’infographie n’a pas pu être ouverte : ${cause}.`,
  list: 'Infographies à actualiser',
  states: {
    waiting: 'En attente',
    computing: 'Calcul en cours…',
    ready: 'Prête à relire',
    failed: 'Une source ne répond pas',
    unread: 'N’a pas pu être ouverte',
    frozen: 'Figée',
    later: 'Reportée',
    never: 'Ne sera plus proposée',
  },
  lastFrozen: (moment: string) => `Dernière édition ${moment}`,
  neverFrozen: 'Jamais figée',
  every: 'Actualiser',
  everyOptions: { ...every, never: 'jamais' },
  everyChanged: (value: keyof typeof every | null) =>
    `Actualiser : ${value === null ? 'jamais' : every[value]}`,
  set: 'Le réglage est enregistré.',
  notSet: (cause: string) => `Le réglage n’a pas été enregistré : ${cause}.`,
  openElsewhere: 'l’infographie est ouverte ailleurs, fermez-la d’abord',
  fixed: {
    title: 'Période fixe',
    text: 'La période de ces infographies ne bouge pas : les actualiser donnerait les mêmes chiffres.',
    roll: 'Suivre la dernière période complète',
    rollOne: (name: string) => `Suivre la dernière période complète : ${name}`,
    changed: 'Période : la dernière complète',
    done: (name: string) => `« ${name} » suit maintenant la dernière période complète.`,
  },
  hidden: 'non diffusé',
  noData: 'pas de donnée',
  unseen: 'non affiché',
  changes: 'Chiffres qui changent',
  change: (name: string, from: string, to: string) => `${name} : ${from} → ${to}`,
  moreChanges: (count: number) => (count > 1 ? `${count} autres changements` : '1 autre changement'),
  noChange: 'Aucun chiffre ne change.',
  untouched: 'Données inchangées depuis cette édition. Vous pouvez quand même en figer une nouvelle.',
  first: 'Aucune édition avant celle-ci : il n’y a rien à comparer.',
  pageChanged: 'La page a été modifiée depuis cette édition : tout ce qui change ne vient pas des données.',
  notCompared: 'L’édition précédente n’a pas pu être lue : les chiffres ne sont pas comparés.',
  locked: 'Textes verrouillés à relire',
  lockedText: 'Ils citent un chiffre qui a changé, et restent tels que vous les avez écrits.',
  failed:
    'Une source ne répond pas : la page est incomplète. Réessayez, ou passez à la suivante et revenez plus tard.',
  kept: (name: string) => `Édition gardée : ${name}`,
  draft: 'Brouillon du jour',
  freeze: 'Figer et exporter',
  edit: 'Retoucher',
  later: 'Plus tard',
  name: 'Nom de l’édition',
  noName: 'Donnez un nom à l’édition, de 120 caractères au plus.',
  freezing: 'L’édition est en cours de création. Ne fermez pas cette page.',
  frozen: (name: string, hasFile: boolean) =>
    hasFile
      ? `L’édition « ${name} » est figée, et son PDF est téléchargé.`
      : `L’édition « ${name} » est figée. Son PDF est gardé avec elle, mais n’a pas été téléchargé.`,
  unsure:
    'MapStudio n’a pas confirmé l’édition : elle existe peut-être déjà. Rechargez cette page : si l’infographie n’y est plus, l’édition est faite.',
  conflict: 'L’infographie a été modifiée pendant ce temps : elle est calculée de nouveau. Relisez-la.',
  storage: 'Vous n’avez plus de place pour une nouvelle édition.',
} as const;

/** For a list to choose from. */
export const EVERY = Object.entries(refreshTexts.everyOptions).map(([value, label]) => ({
  value: value as keyof typeof refreshTexts.everyOptions,
  label,
}));
