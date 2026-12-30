import type { JobFailure, JobStep } from '@mapstudio/core';

// Typed here: a new reason without its text does not compile. Each one says what to do.
const failures: Record<JobFailure, string> = {
  'not-authorised': 'L’accord n’a pas été donné : le travail n’a pas été lancé. Vous pouvez recommencer.',
  'other-person':
    'Le compte ouvert dans le Portal n’est pas le vôtre : le travail n’a pas été lancé. Dans le Portal, connectez-vous avec votre compte, puis recommencez.',
  'too-short':
    'Le Portal n’accorde pas les deux heures qu’un travail peut durer. Demandez à la personne qui l’administre d’autoriser une durée de 130 minutes.',
  expired: 'L’accord n’a pas été donné dans les 10 minutes : le travail n’a pas été lancé. Recommencez.',
  session: 'Le Portal n’a pas prolongé votre accord : le travail s’est arrêté. Relancez-le.',
  source: 'Les données n’ont pas pu être lues : le travail s’est arrêté. Vérifiez la page, puis relancez-le.',
  print: 'Une carte n’a pas pu être préparée : le travail s’est arrêté. Vérifiez les cartes de la page.',
  render: 'Le fichier n’a pas pu être fait : le travail s’est arrêté. Relancez-le.',
  lost: 'MapStudio s’est interrompu plusieurs fois pendant ce travail. Relancez-le plus tard.',
  stopped: 'Le travail a dépassé deux heures et s’est arrêté. Demandez-en moins à la fois.',
  'switched-off':
    'Les travaux longs viennent d’être désactivés dans MapStudio : ce travail s’est arrêté et ne reprendra pas. Prévenez la personne qui gère MapStudio.',
  'too-many-rows': 'Une couche a trop de lignes. Créez une vue agrégée ou limitez la période.',
  protected:
    'Ces données ont un seuil de protection : un atlas ou une série permettrait de retrouver les petits nombres masqués. Le travail s’est arrêté.',
  changed:
    'L’infographie a été modifiée ou supprimée après votre demande : le travail s’est arrêté. Relancez-le.',
  page: 'Une page est incomplète : le travail s’est arrêté. Vérifiez la page modèle, puis relancez-le.',
  'not-accessible':
    'Un lecteur d’écran ne lirait pas toute une page : le travail s’est arrêté. Dans l’éditeur, choisissez l’entité de cette page, puis exportez-la en PDF accessible : MapStudio dira quoi corriger.',
  'heavy-images':
    'Les images importées de la page pèsent plus de 8 Mo ensemble : le travail s’est arrêté. Remplacez les plus lourdes par de plus légères.',
  'no-place':
    'Une carte n’a pas pu être cadrée sur une entité : ses contours manquent. Le travail s’est arrêté. Retirez cette entité du choix, ou retirez les cartes de la page.',
  'heavy-map':
    'Les cartes imprimées d’une page sont trop lourdes : plus de 8 Mo pour une carte, ou 28 Mo ensemble. Le travail s’est arrêté. Réduisez les cartes, ou choisissez un fond plus simple.',
  pages:
    'Cette infographie a plusieurs pages, et un atlas n’en répète qu’une. Gardez une seule page dans une copie, puis relancez-le.',
  'too-large': 'Un seul fichier ne peut pas contenir toutes ces pages. Choisissez moins d’entités.',
  'export-quota': 'Vous avez atteint votre nombre d’exports du jour. Relancez ce travail demain.',
  'storage-quota': 'Vos fichiers gardés prennent toute la place permise. Exportez moins de pages à la fois.',
  'image-quota':
    'Il n’y a plus de place pour vos images : celles de cette infographie n’ont pas pu être copiées. Prévenez la personne qui gère MapStudio.',
};
const steps: Record<JobStep, string> = {
  data: 'Lecture des données',
  maps: 'Préparation des cartes',
  page: 'Mise en page',
  file: 'Création du fichier',
};

export const jobTexts = {
  failures,
  steps,
  launch: {
    title: 'Lancer un travail long',
    text: 'MapStudio poursuivra ce travail en votre nom pendant 2 h au plus, même si vous fermez cette page.',
    start: 'Autoriser et lancer',
    cancel: 'Annuler',
    preparing: 'Préparation de la demande…',
    waiting: 'Donnez votre accord dans la page du Portal. Si elle ne s’est pas ouverte, utilisez ce lien :',
    open: 'Ouvrir la page d’autorisation',
    again: 'Recommencer',
    alreadyMade: 'Cette infographie est déjà faite. Fermez, puis rechargez la planche.',
    mapRefused:
      'Une carte de la page montre une couche protégée, ou que MapStudio n’a pas pu vérifier. Fermez, changez ou retirez cette carte, puis recommencez.',
    notAsked: 'Le travail n’a pas pu être demandé. Réessayez dans un instant.',
  },
  progress: {
    region: 'Travail long',
    prepared: 'En attente de votre accord',
    queued: 'Le travail va commencer',
    running: 'Travail en cours',
    done: 'Travail terminé',
    failed: 'Travail arrêté',
    cancelled: 'Travail annulé',
    count: (done: number, total: number) => `${done} sur ${total}`,
    more: 'Détails',
    less: 'Réduire',
    cancel: 'Annuler le travail',
    notCancelled: 'Le travail n’a pas pu être annulé. Réessayez.',
    close: 'Fermer',
    silent: 'MapStudio ne répond pas. Le travail peut continuer : son avancement reviendra ici.',
    untitled: 'Sans titre',
    entity: (code: string) => `Arrêté à l’entité de code ${code}.`,
    board: 'Voir la planche',
    download: 'Télécharger le fichier',
    downloading: 'Téléchargement…',
    notDownloaded: 'Le fichier n’a pas pu être téléchargé. Réessayez.',
  },
  leaving: {
    title: 'Un travail est en cours.',
    text: (title: string) =>
      `« ${title} » peut continuer en votre nom pendant 2 h au plus, même après la déconnexion.`,
    goOn: 'Laisser continuer',
    cancel: 'Annuler le travail',
    notCancelled: 'Le travail n’a pas pu être annulé : il peut continuer pendant 2 h au plus.',
    unknown:
      'MapStudio n’a pas répondu : si un travail était en cours, il peut continuer pendant 2 h au plus.',
  },
};
