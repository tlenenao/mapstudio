export const readerTexts = {
  untitled: 'Sans titre',
  mode: (owner: string) => `Lecture seule : infographie de ${owner}.`,
  editing: (name: string, since: string) => `${name} modifie cette infographie depuis ${since}.`,
  // The tab was at work: someone took its place.
  taken: (name: string, since: string) =>
    `Cette infographie a été reprise par une autre personne : ${name}, depuis ${since}.`,
  /** Not on the device of the others. */
  kept: (count: number) =>
    count > 1
      ? `Vos ${count} dernières modifications ne sont pas enregistrées par MapStudio : cet appareil les garde.`
      : 'Votre dernière modification n’est pas enregistrée par MapStudio : cet appareil la garde.',
  line: (name: string) => `Lecture seule : ${name} la modifie`,
  read: 'Consulter',
  copy: 'Dupliquer',
  copying: 'Copie en cours…',
  notCopied: (cause: string) => `La copie n’a pas été créée : ${cause}.`,
  noRoom: 'vous n’avez plus de place pour ses images',
  perhapsCopied:
    'MapStudio n’a pas confirmé la copie : elle existe peut-être déjà. Regardez dans la bibliothèque avant de recommencer.',
  takeOver: 'Reprendre la main',
  page: 'Page',
  home: 'Bibliothèque',
  retry: 'Réessayer',
  notLoaded: 'L’infographie n’a pas pu être ouverte. Rechargez la page.',
  notRead: (cause: string) => `L’infographie n’a pas pu être ouverte : ${cause}.`,
  someRefused:
    'Une partie des données vous est fermée : l’infographie montre le reste, avec vos propres droits.',
  browser:
    'L’éditeur n’est garanti que dans Edge et Chrome récents. La bibliothèque et les exports fonctionnent partout.',
  hide: 'Ne plus afficher',
} as const;
