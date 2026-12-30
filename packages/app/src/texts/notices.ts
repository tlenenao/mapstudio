import { libraryTexts } from './library.ts';

const named = (title: string) => `« ${title.trim() || libraryTexts.untitled} »`;
export const noticeTexts = {
  title: 'Notifications',
  button: (unread: number) =>
    unread > 0 ? `Notifications, ${unread} ${unread > 1 ? 'non lues' : 'non lue'}` : 'Notifications',
  // Told by itself when it changes.
  arrived: (unread: number) => (unread > 1 ? `${unread} notifications non lues` : '1 notification non lue'),
  isNew: 'Nouveau',
  empty: 'Aucune notification pour l’instant.',
  silent: 'Les notifications n’ont pas pu être lues. MapStudio réessaie chaque minute.',
  done: (title: string) => `${named(title)} : le travail est terminé.`,
  doneWithoutFile: (title: string) =>
    `${named(title)} : le travail est terminé. Son fichier n’est plus gardé.`,
  doneSeries: (title: string) => `${named(title)} : la série est terminée.`,
  board: 'Voir la planche',
  boardOne: (title: string) => `Voir la planche ${named(title)}`,
  doneAndGone: 'Un travail est terminé. Son résultat n’est plus gardé.',
  failed: (title: string | null, cause: string) =>
    title === null ? `Un travail s’est arrêté. ${cause}` : `${named(title)} : ${cause}`,
  unknownCause: 'Le travail s’est arrêté.',
  transferred: (count: number) =>
    count === 0
      ? 'Des contenus vous ont été transférés.'
      : count > 1
        ? `${count} infographies vous ont été transférées.`
        : 'Une infographie vous a été transférée.',
  given: (to: string) => `Vos contenus ont été transférés à « ${to} » par un administrateur.`,
  unknown: 'Une nouvelle de MapStudio, que cette page ne sait pas encore lire. Rechargez-la.',
  downloadOne: (title: string) => `Télécharger le fichier ${named(title)}`,
} as const;
