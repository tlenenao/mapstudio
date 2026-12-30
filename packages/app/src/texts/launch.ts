import { jobTexts } from './jobs.ts';

/** Of the agreement, that few screens open. */
export const launchTexts = {
  ...jobTexts.launch,
  title: 'Lancer un travail long',
  start: 'Autoriser et lancer',
  cancel: 'Annuler',
  preparing: 'Préparation de la demande…',
  waiting: 'Donnez votre accord dans la page du Portal. Si elle ne s’est pas ouverte, utilisez ce lien :',
  again: 'Recommencer',
  alreadyMade: 'Cette infographie est déjà faite. Fermez, puis rechargez la planche.',
  mapRefused:
    'Une carte de la page montre une couche protégée, ou que MapStudio n’a pas pu vérifier. Fermez, changez ou retirez cette carte, puis recommencez.',
  notAsked: 'Le travail n’a pas pu être demandé. Réessayez dans un instant.',
};
